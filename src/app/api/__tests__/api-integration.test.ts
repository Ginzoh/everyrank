import { createHmac } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CommunitySummary } from '@/lib/community-ranking'
import type { Item, ListInfo } from '@/lib/ui-model'

type ListSummary = ListInfo & { itemCount: number }
type ListDetail = { list: ListSummary; items: Item[]; canEdit?: boolean }
type SavedResult = {
  id: string
  result: { id: string; authorName: string; listId: string }
  updateToken: string
}

const adminToken = 'integration-moderation-token'
const resultSecret = 'integration-result-token-secret'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=',
  'base64',
)
const initialItems = [{ title: 'Alpha' }, { title: 'Bravo' }, { title: 'Charlie' }]

let directory: string
let uploads: string
let database: typeof import('@/db')
let lists: typeof import('../lists/route')
let list: typeof import('../lists/[slug]/route')
let results: typeof import('../results/route')
let result: typeof import('../results/[id]/route')
let community: typeof import('../lists/[slug]/community/route')
let upload: typeof import('../upload/route')
let uploaded: typeof import('../uploads/[filename]/route')

beforeAll(async () => {
  vi.resetModules()
  directory = await mkdtemp(join(tmpdir(), 'everyrank-api-'))
  uploads = join(directory, 'uploads')
  vi.stubEnv('DATABASE_URL', pathToFileURL(join(directory, 'test.db')).href)
  vi.stubEnv('UPLOADS_DIR', uploads)
  vi.stubEnv('DISABLE_RATE_LIMIT', '1')
  vi.stubEnv('ADMIN_TOKEN', adminToken)
  vi.stubEnv('RESULT_TOKEN_SECRET', resultSecret)

  database = await import('@/db')
  ;[lists, list, results, result, community, upload, uploaded] = await Promise.all([
    import('../lists/route'),
    import('../lists/[slug]/route'),
    import('../results/route'),
    import('../results/[id]/route'),
    import('../lists/[slug]/community/route'),
    import('../upload/route'),
    import('../uploads/[filename]/route'),
  ])
})

afterAll(async () => {
  try {
    database?.db.$client.close()
    if (process.platform === 'win32') {
      // libSQL releases completed transaction connections during garbage collection.
      // Windows holds the database file open until their native handles are released.
      setFlagsFromString('--expose-gc')
      try {
        runInNewContext('gc()')
      } finally {
        setFlagsFromString('--no-expose-gc')
      }
    }
    if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  } finally {
    vi.unstubAllEnvs()
  }
})

function request(path: string, init?: RequestInit) {
  return new Request(new URL(path, 'http://localhost'), init)
}

function jsonRequest(path: string, method: 'POST' | 'PATCH', body: unknown, headers?: Record<string, string>) {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

function context<T>(params: T) {
  return { params: Promise.resolve(params) }
}

async function json<T>(response: Response | undefined, status: number): Promise<T> {
  if (!response) throw new Error('Route handler did not return a response')
  const body = await response.json()
  expect(response.status, JSON.stringify(body)).toBe(status)
  return body
}

async function createList(title: string, overrides: Record<string, unknown> = {}) {
  return json<{ list: ListSummary; editToken: string }>(
    await lists.POST(jsonRequest('/api/lists', 'POST', { title, items: initialItems, ...overrides })),
    201,
  )
}

async function readList(slug: string, verifyToken?: string) {
  const query = verifyToken === undefined ? '' : '?' + new URLSearchParams({ verifyToken })
  return json<ListDetail>(await list.GET(request('/api/lists/' + slug + query), context({ slug })), 200)
}

function submitResult(slug: string, itemIds: string[]) {
  return results.POST(jsonRequest('/api/results', 'POST', {
    listSlug: slug,
    algorithm: 'ford_johnson',
    comparisonsCount: itemIds.length,
    rankedItems: itemIds.map((id, index) => ({ rank: index + 1, itemIds: [id] })),
  }))
}

function uploadPng(bytes: Uint8Array<ArrayBuffer>, kind?: string) {
  const body = new FormData()
  body.set('file', new Blob([bytes], { type: 'image/png' }), 'pixel.png')
  if (kind) body.set('kind', kind)
  return upload.POST(request('/api/upload', { method: 'POST', body }))
}

async function savePng(kind?: string) {
  return json<{ url: string }>(await uploadPng(Uint8Array.from(png), kind), 201)
}

function readUpload(url: string) {
  return uploaded.GET(request(url), context({ filename: url.split('/').at(-1)! }))
}

function deleteList(slug: string, headers: Record<string, string>) {
  return list.DELETE(request('/api/lists/' + slug, { method: 'DELETE', headers }), context({ slug }))
}

describe('list routes', () => {
  it('creates a list with an edit token and keeps the token hash private', async () => {
    const created = await createList('List creation')
    expect(created.editToken).toMatch(/^[\w-]{24}$/)
    expect(created.list).toMatchObject({ title: 'List creation', itemCount: 3, playsCount: 0 })
    expect(created.list).not.toHaveProperty('editTokenHash')
  })

  it('rejects a list with fewer than two items', async () => {
    const response = await lists.POST(jsonRequest('/api/lists', 'POST', {
      title: 'Too few items',
      items: initialItems.slice(0, 1),
    }))
    expect(await json(response, 400)).toMatchObject({ issues: [{ path: ['items'] }] })
  })

  it('browses public lists with item counts and filters by search and category', async () => {
    const music = await createList('Integration Atlas Songs', { category: 'music' })
    const games = await createList('Integration Game Picks', {
      category: 'games',
      description: 'Includes Atlas',
    })
    const hidden = await createList('Integration Atlas Unlisted', { isPublic: false })
    const browse = async (query = '') =>
      (await json<{ lists: ListSummary[] }>(
        await lists.GET(request('/api/lists' + query)), 200,
      )).lists
    const publicLists = await browse()
    expect(publicLists).toEqual(expect.arrayContaining([
      expect.objectContaining({ slug: music.list.slug, itemCount: 3 }),
      expect.objectContaining({ slug: games.list.slug, itemCount: 3 }),
    ]))
    expect(publicLists.some(({ slug }) => slug === hidden.list.slug)).toBe(false)
    expect(publicLists.every((entry) => !('editTokenHash' in entry))).toBe(true)
    expect((await browse('?q=ATLAS')).map(({ slug }) => slug).sort())
      .toEqual([music.list.slug, games.list.slug].sort())
    expect((await browse('?q=atlas&category=music')).map(({ slug }) => slug))
      .toEqual([music.list.slug])
  })

  it('returns items in input order and verifies edit tokens', async () => {
    const { list: { slug }, editToken } = await createList('List detail')
    const detail = await readList(slug)
    expect(detail.items.map(({ title, position }) => [title, position]))
      .toEqual([['Alpha', 0], ['Bravo', 1], ['Charlie', 2]])
    expect(detail.list).not.toHaveProperty('editTokenHash')
    expect(detail).not.toHaveProperty('canEdit')
    expect((await readList(slug, editToken)).canEdit).toBe(true)
    expect((await readList(slug, 'wrong-edit-token')).canEdit).toBe(false)
  })

  it('requires a valid edit token to patch a list', async () => {
    const { list: { slug } } = await createList('Protected edit')
    const patch = (headers?: Record<string, string>) => list.PATCH(
      jsonRequest('/api/lists/' + slug, 'PATCH', { title: 'Attempted edit' }, headers),
      context({ slug }),
    )
    expect((await patch()).status).toBe(401)
    expect((await patch({ 'x-edit-token': 'wrong-edit-token' })).status).toBe(403)
    expect((await readList(slug)).list.title).toBe('Protected edit')
  })

  it('updates metadata and reorders retained items while adding and removing items', async () => {
    const { list: { slug }, editToken } = await createList('Editable list')
    const { items: [alpha, bravo, charlie] } = await readList(slug)
    const changes = {
      title: 'Edited list',
      description: 'Updated description',
      isPublic: false,
      category: 'music',
      items: [
        { id: charlie.id, title: 'Renamed Charlie' },
        { title: 'Delta' },
        { id: alpha.id, title: alpha.title },
      ],
    }
    const patched = await json<ListDetail>(await list.PATCH(
      jsonRequest('/api/lists/' + slug, 'PATCH', changes, { 'x-edit-token': editToken }),
      context({ slug }),
    ), 200)
    expect(patched.list).toMatchObject({
      slug, title: changes.title, description: changes.description,
      isPublic: false, category: 'music', itemCount: 3,
    })
    expect(patched.items.map(({ id, title, position }) => [id, title, position])).toEqual([
      [charlie.id, 'Renamed Charlie', 0],
      [expect.any(String), 'Delta', 1],
      [alpha.id, 'Alpha', 2],
    ])
    expect([alpha.id, bravo.id, charlie.id]).not.toContain(patched.items[1].id)
    expect((await readList(slug)).items).toEqual(patched.items)
  })
})

describe('result and community routes', () => {
  it('stores a result, signs its update token, and increments the play count', async () => {
    const { list: { slug, id } } = await createList('Result submission')
    const { items } = await readList(slug)
    const saved = await json<SavedResult>(await submitResult(slug, items.map((item) => item.id)), 201)
    expect(saved.result).toMatchObject({ id: saved.id, listId: id, authorName: 'Anonymous' })
    expect(saved.updateToken).toBe(createHmac('sha256', resultSecret).update(saved.id).digest('hex'))
    expect((await readList(slug)).list.playsCount).toBe(1)
  })

  it('rejects an item from another list without incrementing plays', async () => {
    const target = await createList('Result target')
    const other = await createList('Other list')
    const { items: [item] } = await readList(other.list.slug)
    expect(await json(await submitResult(target.list.slug, [item.id]), 400))
      .toEqual({ error: 'Every result item must belong to this list' })
    expect((await readList(target.list.slug)).list.playsCount).toBe(0)
  })

  it('reads the full result with its public list and items map', async () => {
    const { list: { slug } } = await createList('Result detail')
    const { items } = await readList(slug)
    const saved = await json<SavedResult>(await submitResult(slug, items.map((item) => item.id)), 201)
    const detail = await json<{ result: SavedResult['result']; list: ListInfo; itemsMap: Record<string, Item> }>(
      await result.GET(request('/api/results/' + saved.id), context({ id: saved.id })), 200,
    )
    expect(detail.result).toEqual(saved.result)
    expect(detail.list).toMatchObject({ slug, playsCount: 1 })
    expect(detail.list).not.toHaveProperty('editTokenHash')
    expect(detail.itemsMap).toEqual(Object.fromEntries(items.map((item) => [item.id, item])))
  })

  it('requires the signed token for that result to rename the author', async () => {
    const { list: { slug } } = await createList('Result rename')
    const { items } = await readList(slug)
    const ids = items.map((item) => item.id)
    const saved = await json<SavedResult>(await submitResult(slug, ids), 201)
    const other = await json<SavedResult>(await submitResult(slug, ids), 201)
    const patch = (updateToken: string) => result.PATCH(
      jsonRequest('/api/results/' + saved.id, 'PATCH', { authorName: '  Test Author  ', updateToken }),
      context({ id: saved.id }),
    )
    expect((await patch(other.updateToken)).status).toBe(403)
    expect((await patch('invalid-token')).status).toBe(403)
    expect(await json(await patch(saved.updateToken), 200))
      .toMatchObject({ result: { id: saved.id, authorName: 'Test Author' } })
    expect(await json(await result.GET(request('/api/results/' + saved.id), context({ id: saved.id })), 200))
      .toMatchObject({ result: { authorName: 'Test Author' } })
  })

  it('aggregates multiple submitted results into community consensus', async () => {
    const { list: { slug } } = await createList('Community consensus')
    const { items: [a, b, c] } = await readList(slug)
    await json(await submitResult(slug, [a.id, b.id, c.id]), 201)
    await json(await submitResult(slug, [b.id, c.id, a.id]), 201)
    const detail = await json<{ list: ListInfo; community: CommunitySummary; itemsMap: Record<string, Item> }>(
      await community.GET(request('/api/lists/' + slug + '/community'), context({ slug })), 200,
    )
    expect(detail.list).toMatchObject({ slug, playsCount: 2 })
    expect(detail.itemsMap).toEqual({ [a.id]: a, [b.id]: b, [c.id]: c })
    expect(detail.community).toEqual({
      totalResults: 2,
      entries: [
        { itemId: b.id, rank: 1, tied: false, score: 75, avgRank: 1.5, firstPlaceCount: 1, top3Count: 2, appearances: 2 },
        { itemId: a.id, rank: 2, tied: false, score: 50, avgRank: 2, firstPlaceCount: 1, top3Count: 2, appearances: 2 },
        { itemId: c.id, rank: 3, tied: false, score: 25, avgRank: 2.5, firstPlaceCount: 0, top3Count: 2, appearances: 2 },
      ],
    })
  })
})

describe('upload and deletion routes', () => {
  it('rejects an upload with spoofed PNG magic bytes without writing a file', async () => {
    const before = await readdir(uploads)
    expect((await uploadPng(new TextEncoder().encode('not a PNG'))).status).toBe(400)
    expect(await readdir(uploads)).toEqual(before)
  })

  it.each([
    [undefined, /^\/api\/uploads\/[\w-]+\.png$/],
    ['export', /^\/api\/uploads\/export-[\w-]+\.png$/],
  ] as const)('stores and streams PNG bytes for kind %s', async (kind, pathPattern) => {
    const { url } = await savePng(kind)
    expect(url).toMatch(pathPattern)
    if (!kind) expect(url).not.toContain('/export-')
    const response = await readUpload(url)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png)
  })

  it('rejects a traversal filename before accessing the filesystem', async () => {
    const response = await uploaded.GET(
      request('/api/uploads/..%2Ftest.db'), context({ filename: '../test.db' }),
    )
    expect(response.status).toBe(400)
  })

  it.each(['edit', 'admin'] as const)('deletes with the %s token, cascading results and cleaning only orphaned uploads', async (credential) => {
    const shared = await savePng()
    const orphan = await savePng()
    const { list: { slug }, editToken } = await createList('List to delete', {
      coverImage: shared.url,
      items: [{ ...initialItems[0], imageUrl: orphan.url }, initialItems[1]],
    })
    await createList('List keeping shared image', { items: [
      { ...initialItems[0], imageUrl: shared.url }, initialItems[1],
    ] })
    const { items } = await readList(slug)
    const saved = await json<SavedResult>(await submitResult(slug, items.map((item) => item.id)), 201)

    const header = credential === 'edit' ? 'x-edit-token' : 'x-admin-token'
    expect((await deleteList(slug, { [header]: 'wrong-token' })).status).toBe(403)
    expect(await json(await deleteList(slug, { [header]: credential === 'edit' ? editToken : adminToken }), 200))
      .toEqual({ deleted: true })
    expect((await list.GET(request('/api/lists/' + slug), context({ slug }))).status).toBe(404)
    // GET joins through the list. A direct query verifies that the dependent rows were deleted.
    expect(await database.db.query.rankingResults.findFirst({
      where: (rows, { eq }) => eq(rows.id, saved.id),
    })).toBeUndefined()
    expect(await database.db.query.rankingItems.findFirst({
      where: (rows, { eq }) => eq(rows.id, items[0].id),
    })).toBeUndefined()
    expect((await readUpload(orphan.url)).status).toBe(404)
    const retained = await readUpload(shared.url)
    expect(retained.status).toBe(200)
    expect(Buffer.from(await retained.arrayBuffer())).toEqual(png)
  })
})
