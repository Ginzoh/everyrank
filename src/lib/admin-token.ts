import { createHash, timingSafeEqual } from 'node:crypto'

export function isAdminToken(token: string | null | undefined): boolean {
  const expected = process.env.ADMIN_TOKEN?.trim()
  if (!expected || expected.length < 16 || !token) return false

  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(token), digest(expected))
}
