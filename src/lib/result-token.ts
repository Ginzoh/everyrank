import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

let cachedSecret: string | null = null

function getResultSecret(): string {
  if (cachedSecret) return cachedSecret
  const fromEnv = process.env.RESULT_TOKEN_SECRET?.trim()
  if (fromEnv) {
    cachedSecret = fromEnv
    return cachedSecret
  }
  const dataDir = join(process.cwd(), 'data')
  const secretPath = join(dataDir, '.result-secret')
  try {
    mkdirSync(dataDir, { recursive: true })
    if (existsSync(secretPath)) {
      const existing = readFileSync(secretPath, 'utf8').trim()
      if (existing.length >= 32) {
        cachedSecret = existing
        return cachedSecret
      }
    }
    const generated = randomBytes(32).toString('hex')
    writeFileSync(secretPath, generated, { mode: 0o600 })
    cachedSecret = generated
    return cachedSecret
  } catch {
    cachedSecret = randomBytes(32).toString('hex')
    return cachedSecret
  }
}

export function signResultToken(resultId: string): string {
  return createHmac('sha256', getResultSecret()).update(resultId).digest('hex')
}

export function verifyResultToken(resultId: string, token: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(token)) return false
  const expected = Buffer.from(signResultToken(resultId), 'hex')
  const provided = Buffer.from(token.toLowerCase(), 'hex')
  if (expected.length !== provided.length) return false
  return timingSafeEqual(expected, provided)
}
