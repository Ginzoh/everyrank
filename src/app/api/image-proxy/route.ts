import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { enforceRateLimit } from '@/lib/rate-limit'
import { apiError } from '@/lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BYTES = 5 * 1024 * 1024
const MAX_REDIRECTS = 2
const ALLOWED_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
])

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
  if (a === 169 && b === 254) return true // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true // RFC1918
  if (a === 192 && b === 168) return true // RFC1918
  if (a === 192 && b === 0) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a >= 224) return true // Multicast / reserved
  return false
}

function isPrivateIp(ip: string): boolean {
  const normalized = ip.toLowerCase()
  const version = isIP(normalized)
  if (version === 4) return isPrivateIpv4(normalized)
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length)
      if (isIP(mapped) === 4) return isPrivateIpv4(mapped)
    }
    const firstHextet = Number.parseInt(normalized.split(':')[0] || '0', 16)
    if (Number.isNaN(firstHextet)) return true
    if ((firstHextet & 0xfe00) === 0xfc00) return true // fc00::/7 ULA
    if ((firstHextet & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
    if ((firstHextet & 0xff00) === 0xff00) return true // ff00::/8 multicast
    return false
  }
  return true
}

async function validatePublicImageUrl(raw: string): Promise<URL | null> {
  if (!raw || raw.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(raw)) return null
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  if (parsed.username || parsed.password) return null
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null

  const host = parsed.hostname.toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return null
  }
  if (isIP(host)) {
    return isPrivateIp(host) ? null : parsed
  }
  try {
    const records = await lookup(host, { all: true })
    if (!records.length || records.some((r) => isPrivateIp(r.address))) return null
    return parsed
  } catch {
    return null
  }
}

async function readBoundedBytes(body: ReadableStream<Uint8Array>): Promise<Uint8Array | null> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

export async function GET(request: Request) {
  const limited = await enforceRateLimit(request, { bucket: 'image-proxy', limit: 120, windowMs: 60 * 1000 })
  if (limited) return limited

  const rawUrl = new URL(request.url).searchParams.get('url')?.trim() ?? ''
  let currentUrl = await validatePublicImageUrl(rawUrl)
  if (!currentUrl) return apiError(400, 'Invalid or disallowed image URL')

  try {
    let upstream: Response | null = null
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetch(currentUrl.toString(), {
        redirect: 'manual',
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5',
          'User-Agent': 'EveryRank/1.0',
        },
        signal: AbortSignal.timeout(8_000),
      })

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        if (!location || hop === MAX_REDIRECTS) return apiError(502, 'Too many redirects')
        const resolved = new URL(location, currentUrl).toString()
        const validated = await validatePublicImageUrl(resolved)
        if (!validated) return apiError(400, 'Disallowed redirect target')
        currentUrl = validated
        continue
      }

      upstream = res
      break
    }

    if (!upstream || !upstream.ok || !upstream.body) {
      return apiError(502, 'Could not fetch upstream image')
    }

    const rawContentType = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!ALLOWED_MIMES.has(rawContentType)) {
      return apiError(415, 'Upstream response is not a supported image')
    }

    const contentLength = Number(upstream.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_BYTES) {
      return apiError(413, 'Image is too large')
    }

    const bytes = await readBoundedBytes(upstream.body)
    if (!bytes || bytes.byteLength === 0) {
      return apiError(413, 'Image is empty or exceeds size limit')
    }

    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': rawContentType === 'image/jpg' ? 'image/jpeg' : rawContentType,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return apiError(502, 'Failed to proxy image')
  }
}
