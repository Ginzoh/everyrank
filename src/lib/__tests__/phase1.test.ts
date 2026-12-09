import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { rankingItems, rankingLists } from '@/db/schema'

const execFileAsync = promisify(execFile)
const nowMs = Math.floor(Date.now() / 1000) * 1000
const hour = 3_600_000
const adminToken = 'everyrank-test-admin-token'
const uploadUrl = (name: string) => `/api/uploads/${name}`
const fileUrl = (path: string) => `file:${path.replaceAll('\\', '/')}`

let tempDir: string
let uploadsDirectory: string
let database: typeof import('@/db')
let cleanup: typeof import('@/lib/uploads-cleanup')
let adminRoute: typeof import('@/app/api/admin/cleanup-uploads/route')
let listRoute: typeof import('@/app/api/lists/[slug]/route')

vi.mock('@/db', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/db')>(),
  uploadsDirectory,
}))
vi.mock('@/lib/revalidate-list', () => ({ revalidateList: vi.fn() }))

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'everyrank-phase1-'))
  uploadsDirectory = join(tempDir, 'uploads')
  vi.stubEnv('DATABASE_URL', 'file::memory:?cache=shared')
  database = await import('@/db')
  await database.ensureDbReady()
  vi.unstubAllEnvs()
  cleanup = await import('@/lib/uploads-cleanup')
  adminRoute = await import('@/app/api/admin/cleanup-uploads/route')
  listRoute = await import('@/app/api/lists/[slug]/route')
})

beforeEach(async () => {
  await mkdir(uploadsDirectory, { recursive: true })
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await database.db.delete(rankingLists)
  await rm(uploadsDirectory, { force: true, recursive: true })
})

afterAll(async () => {
  database?.db.$client.close()
  if (tempDir) await rm(tempDir, { force: true, recursive: true })
})

async function createUpload(filename: string, ageHours: number) {
  const path = join(uploadsDirectory, filename)
  await writeFile(path, 'test image')
  const time = new Date(nowMs - ageHours * hour)
  await utimes(path, time, time)
}

const editToken = 'list-edit-token'
async function addList(id: string, cover?: string, image?: string, media?: string) {
  await database.db.insert(rankingLists).values({
    id, slug: id, title: 'Test list', editTokenHash: createHash('sha256').update(editToken).digest('hex'),
    coverImage: cover ? uploadUrl(cover) : null, createdAt: new Date(), updatedAt: new Date(),
  })
  await database.db.insert(rankingItems).values({
    id: `${id}-item`, listId: id, title: 'Test item', position: 0,
    imageUrl: image ? uploadUrl(image) : null, mediaUrl: media ? uploadUrl(media) : null,
  })
}

it('snapshots committed WAL rows with VACUUM INTO while the original database stays open', async () => {
  const source = join(tempDir, 'live.db')
  const output = join(tempDir, "backup's data.db")
  const script = resolve('scripts/snapshot-db.mjs')
  const runSnapshot = (path: string, ...args: string[]) => execFileAsync(process.execPath,
    [script, path, ...args], { env: { ...process.env, DATABASE_URL: fileUrl(source) } })

  // Process exit releases native SQLite file handles on Windows before teardown.
  const { stdout: snapshotLog } = await execFileAsync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { execFileSync } from 'node:child_process'
    import { statSync } from 'node:fs'
    import { createClient } from '@libsql/client'
    const [source, sourceUrl, script, output] = process.argv.slice(1)
    const client = createClient({ url: sourceUrl })
    try {
      assert.equal((await client.execute('PRAGMA journal_mode = WAL')).rows[0].journal_mode, 'wal')
      await client.execute('PRAGMA wal_autocheckpoint = 0')
      await client.execute('CREATE TABLE entries (id INTEGER PRIMARY KEY, title TEXT NOT NULL)')
      await client.execute("INSERT INTO entries VALUES (1, 'first'), (2, 'second')")
      assert.ok(statSync(source + '-wal').size > 0)
      await client.execute('BEGIN IMMEDIATE')
      try {
        await client.execute("INSERT INTO entries VALUES (3, 'uncommitted')")
        process.stdout.write(execFileSync(process.execPath, [script, output], {
          env: { ...process.env, DATABASE_URL: sourceUrl },
        }))
      } finally {
        await client.execute('ROLLBACK')
      }
    } finally {
      client.close()
    }
  `, source, fileUrl(source), script, output])
  expect(snapshotLog).toContain(`${(await stat(output)).size} bytes`)

  const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', `
    import { createClient } from '@libsql/client'
    const backup = createClient({ url: process.argv[1] })
    try {
      const integrity = await backup.execute('PRAGMA integrity_check')
      const entries = await backup.execute('SELECT title FROM entries ORDER BY id')
      console.log(JSON.stringify({ integrity: integrity.rows[0].integrity_check, titles: entries.rows.map(row => row.title) }))
    } finally {
      backup.close()
    }
  `, fileUrl(output)])
  expect(JSON.parse(stdout)).toEqual({ integrity: 'ok', titles: ['first', 'second'] })

  await expect(runSnapshot(output)).rejects.toMatchObject({ stderr: expect.stringContaining('already exists') })
  await expect(runSnapshot(source, '--force')).rejects.toMatchObject({ stderr: expect.stringContaining('live database') })
  await expect(runSnapshot(`${source}-wal`, '--force')).rejects.toMatchObject({ stderr: expect.stringContaining('live database') })
  await expect(runSnapshot(output, '--force')).resolves.toMatchObject({ stdout: expect.stringContaining('Snapshot written') })
  expect((await readdir(tempDir)).filter((name) => name.startsWith('.everyrank-snapshot-'))).toEqual([])
})

describe('upload cleanup', () => {
  it('only accepts validated local upload filenames', () => {
    expect(cleanup.extractUploadFilename('/api/uploads/A_b-1.webp')).toBe('A_b-1.webp')
    expect(cleanup.extractUploadFilename('/api/uploads/export-abc.png')).toBe('export-abc.png')
    for (const url of [null, undefined, 'https://example.com/api/uploads/x.png', '//example.com/api/uploads/x.png',
      '/api/uploads/../x.png', '/api/uploads/%2e%2e%2fx.png', '/api/uploads/..\\x.png', '/api/uploads/x.png?q=1',
      '/api/uploads/x.png\n', '/api/uploads/x.svg', '/api/uploads/']) {
      expect(cleanup.extractUploadFilename(url)).toBeNull()
    }
  })

  it('keeps referenced files and applies the regular and export age thresholds in preview and live sweeps', async () => {
    await addList('uses-uploads', 'cover.png', 'image.webp', 'export-used.png')
    await Promise.all([
      createUpload('cover.png', 1000), createUpload('image.webp', 1000), createUpload('export-used.png', 1000),
      createUpload('new.png', 23), createUpload('old.png', 24),
      createUpload('export-new.png', 719), createUpload('export-old.png', 720), createUpload('invalid.svg', 1000),
      mkdir(join(uploadsDirectory, 'directory.png')),
    ])
    expect(await cleanup.collectReferencedUploads()).toEqual(new Set(['cover.png', 'image.webp', 'export-used.png']))
    const dryRun = await cleanup.pruneOrphanedUploads({ nowMs, dryRun: true })
    expect(dryRun).toMatchObject({ scanned: 7, deletedCount: 2, freedBytes: 20, dryRun: true })
    expect(dryRun.deletedFiles.toSorted()).toEqual(['export-old.png', 'old.png'])
    expect(await readdir(uploadsDirectory)).toHaveLength(9)

    const live = await cleanup.pruneOrphanedUploads({ nowMs })
    expect(live).toEqual({ ...dryRun, dryRun: false })
    expect((await readdir(uploadsDirectory)).toSorted()).toEqual([
      'cover.png', 'directory.png', 'export-new.png', 'export-used.png', 'image.webp', 'invalid.svg', 'new.png',
    ])

    const early = await cleanup.pruneOrphanedUploads({ nowMs, maxAgeHours: 23, exportMaxAgeDays: 29 })
    expect(early.deletedFiles.toSorted()).toEqual(['export-new.png', 'new.png'])
  })

  it('removes candidates after PATCH and DELETE while preserving shared files', async () => {
    await addList('edited-list', 'cover.png', 'shared.png', 'media.png')
    await addList('other-list', 'shared.png')
    await Promise.all(['cover.png', 'shared.png', 'media.png', 'kept.png', 'new-item.png'].map((name) => createUpload(name, 0)))
    const params = Promise.resolve({ slug: 'edited-list' })
    const patch = new Request('http://localhost/api/lists/edited-list', {
      method: 'PATCH', headers: { 'x-edit-token': editToken },
      body: JSON.stringify({ coverImage: uploadUrl('kept.png'), items: [{ title: 'One', imageUrl: uploadUrl('new-item.png') }, { title: 'Two' }] }),
    })
    expect((await listRoute.PATCH(patch, { params })).status).toBe(200)
    expect((await readdir(uploadsDirectory)).toSorted()).toEqual(['kept.png', 'new-item.png', 'shared.png'])

    const deletion = new Request('http://localhost/api/lists/edited-list', {
      method: 'DELETE', headers: { 'x-edit-token': editToken },
    })
    expect((await listRoute.DELETE(deletion, { params })).status).toBe(200)
    expect(await readdir(uploadsDirectory)).toEqual(['shared.png'])
    expect(await cleanup.deleteUnreferencedUploads([uploadUrl('missing.png'), uploadUrl('shared.png')])).toEqual([])
  })
})

describe('POST /api/admin/cleanup-uploads', () => {
  function request(query = '', token?: string, body?: string) {
    return new Request(`http://localhost/api/admin/cleanup-uploads${query}`, {
      method: 'POST', headers: token === undefined ? {} : { 'x-admin-token': token }, body,
    })
  }

  it('requires the admin header and a configured valid token', async () => {
    vi.stubEnv('ADMIN_TOKEN', adminToken)
    expect((await adminRoute.POST(request())).status).toBe(401)
    expect((await adminRoute.POST(request('', ''))).status).toBe(403)
    expect((await adminRoute.POST(request('', 'incorrect'))).status).toBe(403)
    vi.stubEnv('ADMIN_TOKEN', undefined)
    expect((await adminRoute.POST(request('', adminToken))).status).toBe(403)
  })

  it('runs a preview from query options and a live sweep from a JSON body', async () => {
    vi.stubEnv('ADMIN_TOKEN', adminToken)
    await createUpload('abandoned.png', 100)
    const preview = await adminRoute.POST(request('?dryRun=1&maxAgeHours=0', adminToken))
    expect(preview.status).toBe(200)
    expect(await preview.json()).toMatchObject({ dryRun: true, deletedCount: 1, deletedFiles: ['abandoned.png'] })
    expect(await readdir(uploadsDirectory)).toEqual(['abandoned.png'])

    const live = await adminRoute.POST(request('', adminToken, JSON.stringify({ dryRun: false, maxAgeHours: 0 })))
    expect(live.status).toBe(200)
    expect(await live.json()).toMatchObject({ dryRun: false, deletedCount: 1, freedBytes: 10 })
    expect(await readdir(uploadsDirectory)).toEqual([])
  })

  it.each([
    ['?dryRun=yes'], ['?maxAgeHours=8761'], ['?exportMaxAgeDays=-1'], ['?maxAgeHours='],
    ['', '{'], ['', '{"dryRun":"false"}'], ['', '{"exportMaxAgeDays":3651}'],
  ])('rejects invalid options (%s %s)', async (query, body?: string) => {
    vi.stubEnv('ADMIN_TOKEN', adminToken)
    expect((await adminRoute.POST(request(query, adminToken, body))).status).toBe(400)
  })
})
