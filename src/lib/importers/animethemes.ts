import { isSafeMediaUrl } from '../media/parser'
import type { ImportedItemDraft } from './types'

export type ThemeTypeFilter = 'ALL' | 'OP' | 'ED'

export interface AnimeRef {
  anilistId: number
  idMal?: number | null
  title: string
  imageUrl?: string | null
}

export interface BatchThemesResult {
  items: ImportedItemDraft[]
  matchedAnimeCount: number
  missingAnimeCount: number
  source: 'anisongdb' | 'jikan' | 'mixed'
  note?: string
}

interface AnisongDbRecord {
  annId?: number | null
  annSongId?: number | null
  amqSongId?: number | null
  animeENName?: string | null
  animeJPName?: string | null
  linked_ids?: {
    myanimelist?: number | null
    anilist?: number | null
  } | null
  songType?: string | null
  songName?: string | null
  songArtist?: string | null
  isDub?: boolean | null
  isRebroadcast?: boolean | null
  audio?: string | null
}

interface JikanThemesResponse {
  data?: {
    openings?: string[]
    endings?: string[]
  }
}

const CACHE_TTL_MS = 5 * 60 * 1000
const ANISONG_CHUNK_SIZE = 50
const MAX_JIKAN_FALLBACK_ANIME = 20
const ANISONG_AUDIO_BASE = 'https://naedist.animemusicquiz.com/'

const responseCache = new Map<string, { expiresAt: number; promise: Promise<unknown> }>()

async function cachedJson<T>(url: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  const key = JSON.stringify([url, init?.method, init?.body])
  const now = Date.now()
  const existing = responseCache.get(key)
  if (existing && existing.expiresAt > now) return existing.promise as Promise<T>

  for (const [k, v] of responseCache) {
    if (v.expiresAt <= now) responseCache.delete(k)
  }
  if (responseCache.size >= 256) {
    const oldest = responseCache.keys().next()
    if (!oldest.done) responseCache.delete(oldest.value)
  }

  const promise = (async () => {
    const res = await fetch(url, {
      ...init,
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'EveryRank/1.0',
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) throw new Error(`Upstream returned HTTP ${res.status}`)
    return res.json() as Promise<T>
  })()

  responseCache.set(key, { expiresAt: now + CACHE_TTL_MS, promise })
  try {
    return await promise
  } catch (error) {
    if (responseCache.get(key)?.promise === promise) responseCache.delete(key)
    throw error
  }
}

export function clearAnimeThemesCache(): void {
  responseCache.clear()
}

function resolveAudioUrl(audio?: string | null): string | null {
  const raw = audio?.trim()
  if (!raw) return null
  const candidate = /^https?:\/\//i.test(raw) ? raw : `${ANISONG_AUDIO_BASE}${raw.replace(/^\/+/, '')}`
  return isSafeMediaUrl(candidate) ? candidate : null
}

function parseSongType(songType?: string | null): {
  kind: 'OP' | 'ED' | 'OTHER'
  sequence: number
  slug: string
  label: string
} {
  const text = (songType ?? '').trim()
  const opMatch = /^Opening(?:\s+(\d+))?/i.exec(text)
  if (opMatch) {
    const seq = opMatch[1] ? Number(opMatch[1]) : 1
    return { kind: 'OP', sequence: seq, slug: `OP${seq}`, label: 'Opening' }
  }
  const edMatch = /^Ending(?:\s+(\d+))?/i.exec(text)
  if (edMatch) {
    const seq = edMatch[1] ? Number(edMatch[1]) : 1
    return { kind: 'ED', sequence: seq, slug: `ED${seq}`, label: 'Ending' }
  }
  return { kind: 'OTHER', sequence: 999, slug: text || 'Theme', label: 'Theme' }
}

function parseJikanThemeLine(raw: string): { songTitle: string; artists: string } {
  const cleaned = raw
    .replace(/^\d+:\s*/, '')
    .replace(/\s*\(eps?[^)]*\)\s*$/i, '')
    .trim()
  const quoted = /^"([^"]+)"(?:\s+by\s+(.+))?$/i.exec(cleaned)
  if (quoted) {
    return {
      songTitle: quoted[1].trim(),
      artists: (quoted[2] ?? '').trim(),
    }
  }
  const bySplit = /^(.+?)\s+by\s+(.+)$/i.exec(cleaned)
  if (bySplit) {
    return {
      songTitle: bySplit[1].replace(/^"|"$/g, '').trim(),
      artists: bySplit[2].trim(),
    }
  }
  return { songTitle: cleaned || raw.trim(), artists: '' }
}

async function resolveMalIdsFromAniList(anilistIds: number[]): Promise<Map<number, number>> {
  const map = new Map<number, number>()
  for (let i = 0; i < anilistIds.length; i += 50) {
    const chunk = anilistIds.slice(i, i + 50)
    try {
      const res = await cachedJson<{ data?: { Page?: { media?: Array<{ id: number; idMal: number | null }> } } }>(
        'https://graphql.anilist.co',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: `query MalIds($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { id idMal } } }`,
            variables: { ids: chunk },
          }),
        },
        10_000,
      )
      for (const m of res.data?.Page?.media ?? []) {
        if (m.idMal) map.set(m.id, m.idMal)
      }
    } catch {
      // Best-effort MAL ID resolution
    }
  }
  return map
}

async function fetchAnisongDbChunk(
  malIds: number[],
  themeType: ThemeTypeFilter,
): Promise<AnisongDbRecord[]> {
  const records = await cachedJson<AnisongDbRecord[]>(
    'https://anisongdb.com/api/mal_ids_request',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mal_ids: malIds,
        opening_filter: themeType !== 'ED',
        ending_filter: themeType !== 'OP',
        insert_filter: false,
      }),
    },
    12_000,
  )
  return Array.isArray(records) ? records : []
}

async function fetchJikanFallback(
  anime: AnimeRef,
  idMal: number,
  themeType: ThemeTypeFilter,
): Promise<ImportedItemDraft[]> {
  try {
    const data = await cachedJson<JikanThemesResponse>(
      `https://api.jikan.moe/v4/anime/${idMal}/themes`,
      undefined,
      8_000,
    )
    const items: ImportedItemDraft[] = []
    const openings = themeType === 'ED' ? [] : (data.data?.openings ?? [])
    const endings = themeType === 'OP' ? [] : (data.data?.endings ?? [])

    openings.forEach((raw, idx) => {
      const { songTitle, artists } = parseJikanThemeLine(raw)
      const slug = `OP${idx + 1}`
      items.push({
        title: songTitle || `${anime.title} ${slug}`,
        subtitle: [anime.title, slug, artists].filter(Boolean).join(' · '),
        tags: ['Opening', slug, anime.title],
        imageUrl: anime.imageUrl ?? null,
        mediaType: 'none',
        mediaUrl: null,
        sourceProvider: 'anilist-themes',
        sourceExternalId: `mal:${anime.anilistId}:op:${idx + 1}`,
      })
    })

    endings.forEach((raw, idx) => {
      const { songTitle, artists } = parseJikanThemeLine(raw)
      const slug = `ED${idx + 1}`
      items.push({
        title: songTitle || `${anime.title} ${slug}`,
        subtitle: [anime.title, slug, artists].filter(Boolean).join(' · '),
        tags: ['Ending', slug, anime.title],
        imageUrl: anime.imageUrl ?? null,
        mediaType: 'none',
        mediaUrl: null,
        sourceProvider: 'anilist-themes',
        sourceExternalId: `mal:${anime.anilistId}:ed:${idx + 1}`,
      })
    })
    return items
  } catch {
    return []
  }
}

export async function fetchThemesForAnimes(
  animes: AnimeRef[],
  themeType: ThemeTypeFilter = 'ALL',
): Promise<BatchThemesResult> {
  const uniqueAnimes: AnimeRef[] = []
  const seenIds = new Set<number>()
  for (const anime of animes) {
    if (!Number.isInteger(anime.anilistId) || anime.anilistId <= 0 || seenIds.has(anime.anilistId)) continue
    seenIds.add(anime.anilistId)
    uniqueAnimes.push(anime)
  }
  if (uniqueAnimes.length === 0) {
    return { items: [], matchedAnimeCount: 0, missingAnimeCount: 0, source: 'anisongdb' }
  }

  // Resolve any missing MAL IDs in a single AniList batch GraphQL call
  const missingMalIds = uniqueAnimes.filter((a) => !a.idMal).map((a) => a.anilistId)
  const resolvedMalMap = missingMalIds.length > 0 ? await resolveMalIdsFromAniList(missingMalIds) : new Map<number, number>()

  const animeWithMal = uniqueAnimes.map((a) => ({
    ...a,
    resolvedMalId: a.idMal ?? resolvedMalMap.get(a.anilistId) ?? null,
  }))

  const byMalId = new Map<number, AnimeRef & { resolvedMalId: number | null }>()
  const byAniListId = new Map<number, AnimeRef & { resolvedMalId: number | null }>()
  const malIdsToQuery: number[] = []
  for (const anime of animeWithMal) {
    byAniListId.set(anime.anilistId, anime)
    if (anime.resolvedMalId && !byMalId.has(anime.resolvedMalId)) {
      byMalId.set(anime.resolvedMalId, anime)
      malIdsToQuery.push(anime.resolvedMalId)
    }
  }

  // Group AnisongDB records by anilistId
  const recordsByAniListId = new Map<number, AnisongDbRecord[]>()
  let anisongFailed = false

  if (malIdsToQuery.length > 0) {
    const chunks: number[][] = []
    for (let i = 0; i < malIdsToQuery.length; i += ANISONG_CHUNK_SIZE) {
      chunks.push(malIdsToQuery.slice(i, i + ANISONG_CHUNK_SIZE))
    }

    for (let i = 0; i < chunks.length; i += 2) {
      const batch = chunks.slice(i, i + 2)
      const settled = await Promise.allSettled(batch.map((chunk) => fetchAnisongDbChunk(chunk, themeType)))
      for (const outcome of settled) {
        if (outcome.status === 'fulfilled') {
          for (const rec of outcome.value) {
            if (rec.isDub || rec.isRebroadcast) continue
            const linkedAniList = rec.linked_ids?.anilist ?? null
            const linkedMal = rec.linked_ids?.myanimelist ?? null
            const matchedAnime =
              (linkedAniList && byAniListId.get(linkedAniList)) ||
              (linkedMal && byMalId.get(linkedMal))
            if (!matchedAnime) continue
            const bucket = recordsByAniListId.get(matchedAnime.anilistId) ?? []
            bucket.push(rec)
            recordsByAniListId.set(matchedAnime.anilistId, bucket)
          }
        } else {
          anisongFailed = true
        }
      }
      if (anisongFailed && recordsByAniListId.size === 0) break
    }
  }

  // Jikan fallback if AnisongDB failed or missed a single-anime lookup
  const jikanResults = new Map<number, ImportedItemDraft[]>()
  const fallbackCandidates = animeWithMal.filter((anime) => {
    const hasAnisong = (recordsByAniListId.get(anime.anilistId)?.length ?? 0) > 0
    return !hasAnisong && anime.resolvedMalId && (anisongFailed || animeWithMal.length === 1)
  })
  if (fallbackCandidates.length > 0) {
    const toFetch = fallbackCandidates.slice(0, MAX_JIKAN_FALLBACK_ANIME)
    for (let idx = 0; idx < toFetch.length; idx++) {
      const anime = toFetch[idx]
      if (!anime.resolvedMalId) continue
      if (idx > 0 && process.env.NODE_ENV !== 'test') {
        await new Promise((r) => setTimeout(r, 360))
      }
      const fallback = await fetchJikanFallback(anime, anime.resolvedMalId, themeType)
      if (fallback.length > 0) jikanResults.set(anime.anilistId, fallback)
    }
  }

  const items: ImportedItemDraft[] = []
  const seenKeys = new Set<string>()
  let matchedAnimeCount = 0
  let usedAnisong = false
  let usedJikan = false

  for (const anime of animeWithMal) {
    const rawRecords = (recordsByAniListId.get(anime.anilistId) ?? [])
      .map((rec) => ({ rec, parsed: parseSongType(rec.songType) }))
      .filter(({ parsed }) => {
        if (themeType === 'OP') return parsed.kind === 'OP'
        if (themeType === 'ED') return parsed.kind === 'ED'
        return parsed.kind === 'OP' || parsed.kind === 'ED'
      })
      .sort((a, b) => {
        const typeOrder = (k: string) => (k === 'OP' ? 0 : k === 'ED' ? 1 : 2)
        return (
          typeOrder(a.parsed.kind) - typeOrder(b.parsed.kind) ||
          a.parsed.sequence - b.parsed.sequence ||
          (a.rec.annSongId ?? a.rec.amqSongId ?? 0) - (b.rec.annSongId ?? b.rec.amqSongId ?? 0)
        )
      })

    if (rawRecords.length === 0) {
      const fallback = jikanResults.get(anime.anilistId)
      if (fallback && fallback.length > 0) {
        usedJikan = true
        matchedAnimeCount++
        items.push(...fallback)
      }
      continue
    }

    let addedForAnime = 0
    for (const { rec, parsed } of rawRecords) {
      const songTitle = rec.songName?.trim() || `${anime.title} ${parsed.slug}`
      const artist = rec.songArtist?.trim() || ''
      const dedupeKey = `${anime.anilistId}:${parsed.slug}:${songTitle.toLowerCase()}`
      if (seenKeys.has(dedupeKey)) continue
      seenKeys.add(dedupeKey)

      const songId = rec.annSongId ?? rec.amqSongId ?? `${parsed.slug}-${addedForAnime + 1}`
      const audioUrl = resolveAudioUrl(rec.audio)

      items.push({
        title: songTitle,
        subtitle: [anime.title, parsed.slug, artist].filter(Boolean).join(' · '),
        tags: [parsed.label, parsed.slug, anime.title],
        imageUrl: anime.imageUrl ?? null,
        mediaType: audioUrl ? 'audio' : 'none',
        mediaUrl: audioUrl,
        sourceProvider: 'anilist-themes',
        sourceExternalId: `asdb:${anime.anilistId}:${songId}`,
      })
      addedForAnime++
    }

    if (addedForAnime > 0) {
      usedAnisong = true
      matchedAnimeCount++
    }
  }

  const source: BatchThemesResult['source'] =
    usedAnisong && usedJikan ? 'mixed' : usedJikan ? 'jikan' : 'anisongdb'

  let note: string | undefined
  if (anisongFailed && usedJikan) {
    note = 'AnisongDB was temporarily unavailable, so themes were loaded from Jikan/MyAnimeList without audio previews.'
  }

  return {
    items,
    matchedAnimeCount,
    missingAnimeCount: uniqueAnimes.length - matchedAnimeCount,
    source,
    note,
  }
}
