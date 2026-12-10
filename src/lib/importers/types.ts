import type { MediaType } from '../media/parser'

export class ImporterUserError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'ImporterUserError'
    this.status = status
  }
}

export interface ImporterFilterOption {
  id: string
  label: string
  options: Array<{ value: string; label: string }>
}

export interface ImporterCollection {
  id: string
  title: string
  subtitle?: string
  imageUrl?: string | null
  itemCountHint?: number
  meta?: Record<string, string>
}

export interface ImportedItemDraft {
  title: string
  subtitle: string
  tags: string[]
  imageUrl: string | null
  mediaType: MediaType
  mediaUrl: string | null
  sourceProvider: string
  sourceExternalId: string
}

export interface ImporterPlugin {
  id: string
  name: string
  description: string
  category: 'anime' | 'music' | 'games' | 'movies' | 'tv' | 'custom'
  badge: string
  searchPlaceholder: string
  supportsItemSearch?: boolean
  filters?: ImporterFilterOption[]
  collectionIdPattern?: RegExp
  searchCollections(query: string, filterValues?: Record<string, string>): Promise<ImporterCollection[]>
  fetchItems(
    collectionId: string,
    filterValues?: Record<string, string>,
    itemQuery?: string,
  ): Promise<ImportedItemDraft[]>
}

export function cachedRequests(timeoutMs = 10_000) {
  const ttl = 5 * 60 * 1000
  const cache = new Map<string, { expiresAt: number; response: Promise<unknown> }>()

  return async function request<T>(url: string, init?: RequestInit): Promise<T> {
    const key = JSON.stringify([url, init?.method, init?.body])
    const now = Date.now()
    const existing = cache.get(key)
    if (existing && existing.expiresAt > now) return existing.response as Promise<T>

    for (const [cachedKey, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(cachedKey)
    }
    if (cache.size >= 256) {
      const oldest = cache.keys().next()
      if (!oldest.done) cache.delete(oldest.value)
    }

    const response = (async () => {
      const result = await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })
      if (!result.ok) throw new Error(`Importer upstream returned HTTP ${result.status}`)
      return result.json() as Promise<T>
    })()
    cache.set(key, { response, expiresAt: now + ttl })
    try {
      return await response
    } catch (error) {
      if (cache.get(key)?.response === response) cache.delete(key)
      throw error
    }
  }
}
