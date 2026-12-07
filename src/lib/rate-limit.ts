type RateLimitOptions = { bucket: string; limit: number; windowMs: number }
type RateLimitEntry = { count: number; expiresAt: number }

const maxKeys = 10_000
const entries = new Map<string, RateLimitEntry>()
let nextPruneAt = 0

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

  const forwardedIp = request.headers.get('x-forwarded-for')?.split(',', 1)[0].trim()
  const ip = (forwardedIp || request.headers.get('x-real-ip')?.trim() || 'local').slice(0, 64)
  const key = JSON.stringify([bucket, ip])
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

export function resetRateLimits(): void {
  entries.clear()
  nextPruneAt = 0
}
