import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { headers } from 'next/headers'
import { isAdminToken } from '@/lib/admin-token'
import { checkRateLimit, resetRateLimits } from '@/lib/rate-limit'
import { socialMetadata } from '@/lib/social-metadata'

vi.mock('next/headers', () => ({ headers: vi.fn() }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('rate limiting', () => {
  const options = { bucket: 'upload', limit: 2, windowMs: 1500 }
  const request = new Request('http://localhost', {
    headers: { 'x-forwarded-for': '203.0.113.1, 203.0.113.2' },
  })

  beforeEach(() => {
    resetRateLimits()
    vi.stubEnv('DISABLE_RATE_LIMIT', '0')
    vi.useFakeTimers()
  })

  it('limits the first forwarded IP per bucket and returns a Retry-After header', async () => {
    expect(checkRateLimit(request, options)).toBeNull()
    expect(checkRateLimit(request, options)).toBeNull()
    const sameIp = new Request('http://localhost', {
      headers: { 'x-forwarded-for': '203.0.113.1, 203.0.113.3' },
    })
    const rejected = checkRateLimit(sameIp, options)
    expect(rejected?.status).toBe(429)
    expect(rejected?.headers.get('Retry-After')).toBe('2')
    await expect(rejected?.json()).resolves.toEqual({ error: 'Too many requests. Please slow down.' })

    const otherIp = new Request('http://localhost', { headers: { 'x-real-ip': '203.0.113.2' } })
    expect(checkRateLimit(otherIp, options)).toBeNull()
    expect(checkRateLimit(sameIp, { ...options, bucket: 'lists' })).toBeNull()
  })

  it('resets the counter when the window expires', () => {
    const singleRequest = { ...options, limit: 1 }
    expect(checkRateLimit(request, singleRequest)).toBeNull()
    vi.advanceTimersByTime(1499)
    expect(checkRateLimit(request, singleRequest)?.headers.get('Retry-After')).toBe('1')
    vi.advanceTimersByTime(1)
    expect(checkRateLimit(request, singleRequest)).toBeNull()
  })

  it('bounds tracked clients without evicting active counters and prunes expired keys', () => {
    const singleRequest = { ...options, limit: 1 }
    expect(checkRateLimit(request, singleRequest)).toBeNull()
    const otherIp = new Request('http://localhost', { headers: { 'x-real-ip': '203.0.113.2' } })
    for (let index = 1; index < 10_000; index++) {
      checkRateLimit(otherIp, { ...singleRequest, bucket: String(index) })
    }

    expect(checkRateLimit(otherIp, singleRequest)?.status).toBe(429)
    expect(checkRateLimit(request, singleRequest)?.status).toBe(429)
    vi.advanceTimersByTime(1500)
    expect(checkRateLimit(otherIp, singleRequest)).toBeNull()
  })

  it('bypasses rate limiting when disabled', () => {
    vi.stubEnv('DISABLE_RATE_LIMIT', '1')
    const singleRequest = { ...options, limit: 1 }
    expect(checkRateLimit(request, singleRequest)).toBeNull()
    expect(checkRateLimit(request, singleRequest)).toBeNull()
  })
})

describe('social metadata', () => {
  beforeEach(() => {
    vi.mocked(headers).mockResolvedValue(new Headers({
      host: 'proxy.example',
      'x-forwarded-proto': 'http',
    }))
  })

  it('uses the configured site URL and the generated list cover when the cover is missing', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://everyrank.example')
    const metadata = await socialMetadata('Movies', 'Rank movies', null, 'movies')
    expect(metadata.metadataBase?.origin).toBe('https://everyrank.example')
    expect(metadata.openGraph?.images).toEqual(['/r/movies/cover'])
    expect(metadata.twitter?.images).toEqual(['/r/movies/cover'])
  })

  it.each([undefined, 'not a URL', 'ftp://everyrank.example'])(
    'uses the forwarded scheme and host when the site URL is %s',
    async (siteUrl) => {
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', siteUrl)
      const metadata = await socialMetadata('Movies', 'Rank movies', 'data:image/svg+xml,%3Csvg%3E', 'movies')
      expect(metadata.metadataBase?.origin).toBe('http://proxy.example')
      expect(metadata.openGraph?.images).toEqual(['/r/movies/cover'])
    },
  )

  it('preserves a regular cover URL', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://everyrank.example')
    const cover = 'https://images.example/movies.png'
    const metadata = await socialMetadata('Movies', 'Rank movies', cover, 'movies')
    expect(metadata.openGraph?.images).toEqual([cover])
  })
})

describe('admin moderation token', () => {
  it('accepts a matching token when the configured token is long enough after trimming', () => {
    vi.stubEnv('ADMIN_TOKEN', '  moderation-token-123  ')
    expect(isAdminToken('moderation-token-123')).toBe(true)
  })

  it('rejects invalid, short, and missing tokens', () => {
    vi.stubEnv('ADMIN_TOKEN', 'moderation-token-123')
    expect(isAdminToken('moderation-token-124')).toBe(false)
    expect(isAdminToken('short')).toBe(false)
    expect(isAdminToken(null)).toBe(false)
  })

  it('disables admin deletion for absent and short configurations', () => {
    vi.stubEnv('ADMIN_TOKEN', '  short  ')
    expect(isAdminToken('short')).toBe(false)
    vi.stubEnv('ADMIN_TOKEN', undefined)
    expect(isAdminToken('moderation-token-123')).toBe(false)
  })
})
