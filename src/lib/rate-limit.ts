type RateLimitOptions = { bucket: string; limit: number; windowMs: number }
type RateLimitEntry = { count: number; expiresAt: number }

const maxKeys = 10_000
const entries = new Map<string, RateLimitEntry>()
let nextPruneAt = 0

function clientIp(request: Request): string {
  const forwardedIp = request.headers.get('x-forwarded-for')?.split(',', 1)[0].trim()
  return (forwardedIp || request.headers.get('x-real-ip')?.trim() || 'local').slice(0, 64)
}

function tooManyRequests(retryAfterMs: number): Response {
  const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000))
  return Response.json({ error: 'Too many requests. Please slow down.' }, {
    status: 429,
    headers: { 'Retry-After': String(retryAfterSec) },
  })
}

export function checkRateLimit(request: Request, { bucket, limit, windowMs }: RateLimitOptions): Response | null {
  if (process.env.DISABLE_RATE_LIMIT === '1') return null

  const now = Date.now()
  if (now >= nextPruneAt) {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= now) entries.delete(key)
    }
    nextPruneAt = now + 1000
  }

  const key = JSON.stringify([bucket, clientIp(request)])
  const entry = entries.get(key)
  if (entry && entry.expiresAt > now) {
    if (entry.count >= limit) return tooManyRequests(entry.expiresAt - now)
    entry.count++
    return null
  }

  // Keep active counters when full so new keys cannot reset another client's limit.
  if (!entry && entries.size >= maxKeys) return tooManyRequests(nextPruneAt - now)
  entries.set(key, { count: 1, expiresAt: now + windowMs })
  return null
}

export function isSharedRateLimitConfigured(): boolean {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim() ?? ''
  return /^https?:\/\//.test(url) && Boolean(process.env.UPSTASH_REDIS_REST_TOKEN?.trim())
}

export async function enforceRateLimit(request: Request, options: RateLimitOptions): Promise<Response | null> {
  if (process.env.DISABLE_RATE_LIMIT === '1') return null
  if (!isSharedRateLimitConfigured()) return checkRateLimit(request, options)

  const { bucket, limit, windowMs } = options
  const windowIndex = Math.floor(Date.now() / windowMs)
  const key = `everyrank:rl:${bucket}:${clientIp(request)}:${windowIndex}`
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '')
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim()

  try {
    const response = await fetch(`${baseUrl}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['INCR', key], ['PEXPIRE', key, windowMs, 'NX']]),
      signal: AbortSignal.timeout(2000),
    })
    if (!response.ok) throw new Error('Upstash request failed')

    const commands: Array<{ result?: unknown; error?: unknown } | null> = await response.json()
    if (!Array.isArray(commands) || commands.length !== 2) throw new Error('Invalid Upstash response')

    const [increment, expiry] = commands
    const count = increment?.result
    if (increment?.error || expiry?.error ||
        typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 ||
        (expiry?.result !== 0 && expiry?.result !== 1)) {
      throw new Error('Invalid Upstash pipeline result')
    }

    return count > limit ? tooManyRequests((windowIndex + 1) * windowMs - Date.now()) : null
  } catch {
    console.warn('EveryRank: Upstash rate limiter unavailable. Using in-memory rate limiting.')
    return checkRateLimit(request, options)
  }
}

export function resetRateLimits(): void {
  entries.clear()
  nextPruneAt = 0
}
