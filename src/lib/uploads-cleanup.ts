import { lstat, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { db, uploadsDirectory, writeTransaction } from '@/db'
import { rankingItems, rankingLists } from '@/db/schema'
import { isUploadFilename } from './media/parser'

const uploadPrefix = '/api/uploads/'
type UploadUrl = string | null | undefined

export function extractUploadFilename(url: UploadUrl): string | null {
  if (!url?.startsWith(uploadPrefix)) return null
  const filename = url.slice(uploadPrefix.length)
  return isUploadFilename(filename) ? filename : null
}

export async function collectReferencedUploads(database: Pick<typeof db, 'select'> = db): Promise<Set<string>> {
  const rows = await database.select({ url: rankingLists.coverImage }).from(rankingLists)
    .union(database.select({ url: rankingItems.imageUrl }).from(rankingItems))
    .union(database.select({ url: rankingItems.mediaUrl }).from(rankingItems))
  const filenames = new Set<string>()
  for (const { url } of rows) {
    const filename = extractUploadFilename(url)
    if (filename) filenames.add(filename)
  }
  return filenames
}

async function ignoreMissing<T>(operation: Promise<T>): Promise<T | undefined> {
  try {
    return await operation
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export async function deleteUnreferencedUploads(candidateUrls: Iterable<UploadUrl>, dir = uploadsDirectory): Promise<string[]> {
  const candidates = new Set<string>()
  for (const url of candidateUrls) {
    const filename = extractUploadFilename(url)
    if (filename) candidates.add(filename)
  }
  if (!candidates.size) return []

  // Hold the SQLite write lock from the reference check through the unlink.
  return writeTransaction(async (tx) => {
    const referenced = await collectReferencedUploads(tx)
    const deleted: string[] = []
    for (const filename of candidates) {
      if (referenced.has(filename)) continue
      const path = join(dir, filename)
      if (await ignoreMissing(unlink(path).then(() => true))) deleted.push(filename)
    }
    return deleted
  })
}

export async function pruneOrphanedUploads({
  maxAgeHours = 24,
  exportMaxAgeDays = 30,
  dryRun = false,
  dir = uploadsDirectory,
  nowMs = Date.now(),
}: { maxAgeHours?: number; exportMaxAgeDays?: number; dryRun?: boolean; dir?: string; nowMs?: number } = {}) {
  const entries = await ignoreMissing(readdir(dir, { withFileTypes: true })) ?? []
  const files = entries.filter((entry) => entry.isFile() && isUploadFilename(entry.name))
  const eligible: { name: string; path: string; size: number }[] = []
  for (const { name } of files) {
    const path = join(dir, name)
    const stats = await ignoreMissing(lstat(path))
    const minAge = name.startsWith('export-') ? exportMaxAgeDays * 86_400_000 : maxAgeHours * 3_600_000
    if (stats?.isFile() && nowMs - stats.mtimeMs >= minAge) eligible.push({ name, path, size: stats.size })
  }

  async function sweep(referenced: Set<string>) {
    let freedBytes = 0
    const deletedFiles: string[] = []
    for (const { name, path, size } of eligible) {
      if (referenced.has(name)) continue
      if (!dryRun && !await ignoreMissing(unlink(path).then(() => true))) continue
      deletedFiles.push(name)
      freedBytes += size
    }
    return { scanned: files.length, deletedCount: deletedFiles.length, freedBytes, deletedFiles, dryRun }
  }

  if (dryRun || !eligible.length) return sweep(await collectReferencedUploads())
  return writeTransaction(async (tx) => sweep(await collectReferencedUploads(tx)))
}
