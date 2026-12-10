import { tmpdir } from 'node:os'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { rankingItems, rankingLists } from '@/db/schema'
import type { PublicListsPage } from '@/lib/list-data'
import { checkRateLimit, enforceRateLimit, isSharedRateLimitConfigured, resetRateLimits } from '@/lib/rate-limit'

vi.mock('@/db/seed', () => ({ seedStarterLists: vi.fn() }))

describe('Explore pagination', () => {
  let db: typeof import('@/db')['db']
  let browsePublicLists: typeof import('@/lib/list-data')['browsePublicLists']
  let GET: typeof import('@/app/api/lists/route')['GET']

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'file::memory:')
    vi.stubEnv('UPLOADS_DIR', tmpdir())
    const database = await import('@/db')
    db = database.db
    await database.ensureDbReady()
    ;({ browsePublicLists } = await import('@/lib/list-data'))
    ;({ GET } = await import('@/app/api/lists/route'))

    const fixtures = [
      { id: 'hot', title: 'Festival 100%', category: 'music', playsCount: 30, createdAt: new Date(1000) },
      { id: 'alpha', title: 'Alpha', description: 'A MUSIC Festival', category: 'music', playsCount: 5, createdAt: new Date(3000) },
      { id: 'zeta', title: 'Zeta', category: 'music', playsCount: 5, createdAt: new Date(3000) },
      { id: 'other', title: 'Festival Games', category: 'games', playsCount: 10, createdAt: new Date(2000) },
      { id: 'hidden', title: 'Private Festival', category: 'music', isPublic: false, playsCount: 50, createdAt: new Date(4000) },
    ] satisfies Array<Partial<typeof rankingLists.$inferInsert>>
    await db.insert(rankingLists).values(fixtures.map((list) => ({
      ...list,
      slug: list.id,
      editTokenHash: 'secret',
      updatedAt: list.createdAt,
    })))
    await db.insert(rankingItems).values(fixtures.flatMap(({ id: listId }) =>
      [4, 1, 3, 0, 2].map((position) => ({
        id: `${listId}-${position}`,
        listId,
        position,
        title: `${listId} item ${position}`,
        imageUrl: `https://images.example/${listId}-${position}.png`,
      })),
    ))
  })

  afterAll(() => {
    db?.$client.close()
    vi.unstubAllEnvs()
  })

  async function getPage(query = ''): Promise<PublicListsPage> {
    const response = await GET(new Request(`http://localhost/api/lists${query}`))
    expect(response.status).toBe(200)
    return response.json()
  }

  it('returns the total and walks two pages in stable popularity order', async () => {
    const page1 = await getPage('?page=1&limit=2&sort=popular')
    const page2 = await getPage('?page=2&limit=2&sort=popular')
    expect(page1).toMatchObject({ page: 1, pageSize: 2, total: 4, hasMore: true })
    expect(page2).toMatchObject({ page: 2, pageSize: 2, total: 4, hasMore: false })
    expect(page1.lists.map(({ id }) => id)).toEqual(['hot', 'other'])
    expect(page2.lists.map(({ id }) => id)).toEqual(['alpha', 'zeta'])
  })

  it('sorts by newest with slug as a tie-breaker', async () => {
    const { lists } = await getPage('?sort=recent')
    expect(lists.map(({ id }) => id)).toEqual(['alpha', 'zeta', 'other', 'hot'])
  })

  it('matches either title or description case-insensitively within the selected category', async () => {
    const result = await getPage('?q=%20fEsTiVaL%20&category=music&limit=1')
    expect(result).toMatchObject({ total: 2, hasMore: true, lists: [{ id: 'hot' }] })
    const last = await getPage('?q=fEsTiVaL&category=music&limit=1&page=2')
    expect(last).toMatchObject({ total: 2, hasMore: false, lists: [{ id: 'alpha' }] })
    expect((await getPage('?q=%25')).lists.map(({ id }) => id)).toEqual(['hot'])
  })

  it('fetches only positions 0 through 3 for the list IDs on the requested page', async () => {
    const execute = vi.spyOn(db.$client, 'execute')
    try {
      const result = await browsePublicLists({ page: 2, limit: 2 })
      expect(execute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        args: ['alpha', 'zeta', 4],
      }))
      const thumbnails = await execute.mock.results[0].value
      expect(thumbnails.rows).toHaveLength(8)
      expect(result.lists[0]).toMatchObject({
        id: 'alpha',
        itemCount: 5,
        created: 3000,
        thumbnails: [0, 1, 2, 3].map((position) => ({
          title: `alpha item ${position}`,
          imageUrl: `https://images.example/alpha-${position}.png`,
        })),
      })
      expect(result.lists[0]).not.toHaveProperty('editTokenHash')
    } finally {
      execute.mockRestore()
    }
  })

  it('returns an empty page without fetching thumbnails for out-of-range and unmatched queries', async () => {
    const execute = vi.spyOn(db.$client, 'execute')
    try {
      await expect(browsePublicLists({ page: 3, limit: 2 })).resolves.toEqual({
        lists: [], total: 4, page: 3, pageSize: 2, hasMore: false,
      })
      await expect(getPage('?q=no%20such%20ranker')).resolves.toEqual({
        lists: [], total: 0, page: 1, pageSize: 24, hasMore: false,
      })
      expect(execute).not.toHaveBeenCalled()
    } finally {
      execute.mockRestore()
    }
  })

  it.each(['0', '1001', '1.5', 'oops'])('rejects invalid page number %s', async (page) => {
    const response = await GET(new Request(`http://localhost/api/lists?page=${page}`))
    expect(response.status).toBe(400)
  })
})

describe('shared rate limiting', () => {
  const request = new Request('http://localhost', {
    headers: { 'x-forwarded-for': '203.0.113.1, 203.0.113.2' },
  })
  const options = { bucket: 'upload', limit: 2, windowMs: 5000 }
  const baseUrl = 'https://redis.example'
  const token = 'test-token'
  const fetchMock = vi.fn<typeof fetch>()

  function configureUpstash() {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', baseUrl + '/')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', token)
  }

  beforeEach(() => {
    resetRateLimits()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('UPSTASH_REDIS_REST_URL', undefined)
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', undefined)
    vi.stubEnv('DISABLE_RATE_LIMIT', '0')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('delegates to the in-memory counters with no Upstash credentials', async () => {
    expect(isSharedRateLimitConfigured()).toBe(false)
    expect(checkRateLimit(request, options)).toBeNull()
    await expect(enforceRateLimit(request, options)).resolves.toBeNull()
    expect((await enforceRateLimit(request, options))?.status).toBe(429)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['ftp://redis.example', token, false],
    [baseUrl, '  ', false],
    [undefined, token, false],
    ['http://localhost:8079', token, true],
  ])('checks configuration for URL %s and token %s', (url, configuredToken, expected) => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', url)
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', configuredToken)
    expect(isSharedRateLimitConfigured()).toBe(expected)
  })

  it('skips all rate limiting when disabled, even with Upstash configured', async () => {
    configureUpstash()
    vi.stubEnv('DISABLE_RATE_LIMIT', '1')
    await expect(enforceRateLimit(request, { ...options, limit: 0 })).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('pipelines INCR and conditional expiry, enforces the limit, and rotates the key at the window boundary', async () => {
    configureUpstash()
    const time = vi.spyOn(Date, 'now').mockReturnValue(12_200)
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    fetchMock
      .mockResolvedValueOnce(Response.json([{ result: 1 }, { result: 1 }]))
      .mockResolvedValueOnce(Response.json([{ result: 2 }, { result: 0 }]))
      .mockResolvedValueOnce(Response.json([{ result: 3 }, { result: 0 }]))
      .mockResolvedValueOnce(Response.json([{ result: 1 }, { result: 1 }]))

    await expect(enforceRateLimit(request, options)).resolves.toBeNull()
    await expect(enforceRateLimit(request, options)).resolves.toBeNull()
    const rejected = await enforceRateLimit(request, options)
    expect(rejected?.status).toBe(429)
    expect(rejected?.headers.get('Retry-After')).toBe('3')

    const key = 'everyrank:rl:upload:203.0.113.1:2'
    expect(timeout).toHaveBeenCalledWith(2000)
    const commands = (counterKey: string) => [['INCR', counterKey], ['PEXPIRE', counterKey, 5000, 'NX']]
    for (const [url, init] of fetchMock.mock.calls) {
      expect(url).toBe(baseUrl + '/pipeline')
      expect(init).toMatchObject({
        method: 'POST',
        headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(commands(key)),
        signal: expect.any(AbortSignal),
      })
    }

    time.mockReturnValue(15_000)
    await expect(enforceRateLimit(request, options)).resolves.toBeNull()
    expect(fetchMock.mock.lastCall?.[1]?.body).toBe(JSON.stringify(commands('everyrank:rl:upload:203.0.113.1:3')))
  })

  it.each([
    ['network failure', () => Promise.reject(new TypeError('fetch failed'))],
    ['timeout', () => Promise.reject(new DOMException('request timed out', 'TimeoutError'))],
    ['HTTP error', async () => new Response(null, { status: 503 })],
    ['command error', async () => Response.json([{ result: 1 }, { error: 'PEXPIRE failed' }])],
    ['unexpected payload', async () => Response.json([{ result: '1' }, { result: 1 }])],
  ])('falls back to the in-memory limit on %s', async (_reason, failure) => {
    configureUpstash()
    fetchMock.mockImplementation(failure)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(enforceRateLimit(request, { ...options, limit: 1 })).resolves.toBeNull()
    expect((await enforceRateLimit(request, { ...options, limit: 1 }))?.status).toBe(429)
    expect(warning).toHaveBeenCalledTimes(2)
  })
})
