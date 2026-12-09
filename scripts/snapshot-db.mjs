import { link, lstat, mkdtemp, realpath, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { createClient } from '@libsql/client'

async function snapshot(output, force) {
  const url = process.env.DATABASE_URL || 'file:./data/everyrank.db'
  if (!url.startsWith('file:')) throw new Error('DATABASE_URL must point to a local SQLite file')

  const target = resolve(output)
  const outputPath = join(await realpath(dirname(target)), basename(target))
  const existing = await lstat(outputPath).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing && (!force || !existing.isFile())) {
    throw new Error(`Output already exists: ${target}. Use --force to replace a regular file.`)
  }

  const staging = await mkdtemp(join(dirname(outputPath), '.everyrank-snapshot-'))
  const snapshotPath = join(staging, 'snapshot.db')
  try {
    const client = createClient({ url })
    try {
      const { rows } = await client.execute('PRAGMA database_list')
      const source = rows.find((row) => row.name === 'main')?.file
      if (typeof source !== 'string' || !source) throw new Error('DATABASE_URL must point to a persistent SQLite file')
      const sourcePath = await realpath(source)
      if (['', '-wal', '-shm', '-journal'].some((suffix) => outputPath === sourcePath + suffix)) {
        throw new Error('The output path is reserved by the live database')
      }
      if (existing) {
        const sourceStats = await stat(source, { bigint: true })
        const targetStats = await stat(outputPath, { bigint: true })
        if (sourceStats.ino !== 0n && sourceStats.dev === targetStats.dev && sourceStats.ino === targetStats.ino) {
          throw new Error('The output path is the live database')
        }
      }
      await client.execute('PRAGMA busy_timeout = 5000')
      await client.execute({ sql: 'VACUUM INTO ?', args: [snapshotPath] })
    } finally {
      client.close()
    }

    const { size } = await stat(snapshotPath)
    if (force) await rename(snapshotPath, outputPath)
    else await link(snapshotPath, outputPath)
    console.log(`Snapshot written to ${outputPath} (${size} bytes)`)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

const [output, flag, ...rest] = process.argv.slice(2)
if (!output?.trim() || output.startsWith('-') || (flag !== undefined && flag !== '--force') || rest.length) {
  console.error('Usage: node scripts/snapshot-db.mjs OUTPUT_FILE [--force]')
  process.exitCode = 1
} else {
  try {
    await snapshot(output, flag === '--force')
  } catch (error) {
    console.error(`Snapshot failed: ${error.message}`)
    process.exitCode = 1
  }
}
