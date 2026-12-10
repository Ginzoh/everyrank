import { cachedRequests, ImporterUserError, type ImportedItemDraft, type ImporterCollection } from './types'

export type ScreenMedia = 'ALL' | 'MOVIE' | 'TV'
type TmdbMedia = 'movie' | 'tv'

interface TmdbTitle {
  id: number
  title?: string
  name?: string
  release_date?: string
  first_air_date?: string
  poster_path?: string | null
  vote_average?: number
}

interface TmdbResults<T> {
  results: T[]
  total_pages?: number
}

interface TmdbRole {
  character: string
  credit_id?: string
}

interface TmdbActor {
  id: number
  name: string
  profile_path?: string | null
  character?: string
  credit_id?: string
  roles?: TmdbRole[]
}

const request = cachedRequests()

export function isTmdbConfigured(): boolean {
  return Boolean(process.env.TMDB_READ_ACCESS_TOKEN?.trim() || process.env.TMDB_API_KEY?.trim())
}

export function tmdbRequest<T>(path: string, params?: Record<string, string>) {
  const token = process.env.TMDB_READ_ACCESS_TOKEN?.trim()
  const key = process.env.TMDB_API_KEY?.trim()
  if (!token && !key) throw new ImporterUserError('TMDB credentials are not configured')

  const url = new URL(`https://api.themoviedb.org/3/${path}`)
  url.search = new URLSearchParams(params).toString()
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  else if (key) url.searchParams.set('api_key', key)
  return request<T>(url.toString(), { headers, redirect: 'error' })
}

export function tmdbImageUrl(path?: string | null, size = 'w500') {
  return path?.startsWith('/') ? `https://image.tmdb.org/t/p/${size}${path}` : null
}

function titleOf(entry: TmdbTitle) {
  return (entry.title || entry.name || '').trim()
}

function yearOf(entry: TmdbTitle) {
  return (entry.release_date || entry.first_air_date)?.slice(0, 4)
}

function labelOf(media: TmdbMedia) {
  return media === 'movie' ? 'Movie' : 'TV Show'
}

export async function searchTmdbScreenCollections(query: string, media: ScreenMedia): Promise<ImporterCollection[]> {
  if (!isTmdbConfigured()) return []
  const term = query.trim()
  const kinds: TmdbMedia[] = media === 'MOVIE' ? ['movie'] : media === 'TV' ? ['tv'] : ['movie', 'tv']
  if (!term) {
    return kinds.map((kind) => ({
      id: kind === 'movie' ? 'tmdb-top:movies' : 'tmdb-top:tv',
      title: kind === 'movie' ? 'Top Rated Movies' : 'Top Rated TV Shows',
      subtitle: 'TMDB',
    }))
  }

  const searches = kinds.map(async (kind): Promise<ImporterCollection[]> => {
    const data = await tmdbRequest<TmdbResults<TmdbTitle>>(`search/${kind}`, { query: term })
    if (!data.results.length) return []
    return [{
      id: `tmdb-${kind === 'movie' ? 'movies' : 'tv'}:${term}`,
      title: `TMDB ${labelOf(kind)}s: ${term}`,
      subtitle: 'TMDB title search',
      imageUrl: tmdbImageUrl(data.results[0].poster_path),
    }]
  })
  if (media !== 'TV') {
    searches.push(tmdbRequest<TmdbResults<TmdbTitle>>('search/collection', { query: term }).then(({ results }) =>
      results.filter((entry) => titleOf(entry) && /^[1-9]\d{0,9}$/.test(String(entry.id))).slice(0, 10).map((entry) => ({
        id: `tmdb-collection:${entry.id}`,
        title: titleOf(entry),
        subtitle: 'TMDB movie collection',
        imageUrl: tmdbImageUrl(entry.poster_path),
      })),
    ))
  }
  return (await Promise.allSettled(searches)).flatMap((result) => result.status === 'fulfilled' ? result.value : [])
}

export async function fetchTmdbScreenItems(collectionId: string, limit: number): Promise<ImportedItemDraft[]> {
  const [, kind, value] = /^(tmdb-(?:movies|tv|collection|top)):(.+)$/.exec(collectionId) ?? []
  const media: TmdbMedia = kind === 'tmdb-tv' || (kind === 'tmdb-top' && value === 'tv') ? 'tv' : 'movie'
  const titles = new Map<number, TmdbTitle>()
  const addTitles = (entries: TmdbTitle[]) => {
    for (const entry of entries) {
      if (titleOf(entry) && !titles.has(entry.id)) titles.set(entry.id, entry)
    }
  }

  if (kind === 'tmdb-collection' && /^[1-9]\d{0,9}$/.test(value)) {
    const data = await tmdbRequest<{ parts: TmdbTitle[] }>(`collection/${value}`)
    addTitles(data.parts)
  } else {
    const topRated = kind === 'tmdb-top' && (value === 'movies' || value === 'tv')
    if (!topRated && kind !== 'tmdb-movies' && kind !== 'tmdb-tv') {
      throw new ImporterUserError('Invalid TMDB title collection')
    }
    const path = topRated ? `${media}/top_rated` : `search/${media}`
    const params: Record<string, string> = topRated ? {} : { query: value }
    const first = await tmdbRequest<TmdbResults<TmdbTitle>>(path, params)
    addTitles(first.results)
    for (let page = 2; page <= Math.min(first.total_pages ?? 1, 5) && titles.size < limit; page++) {
      const { results } = await tmdbRequest<TmdbResults<TmdbTitle>>(path, { ...params, page: String(page) })
      addTitles(results)
    }
  }

  return Array.from(titles.values()).slice(0, limit).map((entry) => ({
    title: titleOf(entry).slice(0, 200),
    subtitle: [yearOf(entry), entry.vote_average ? `★ ${entry.vote_average}` : null].filter(Boolean).join(' · '),
    tags: [labelOf(media), 'TMDB'],
    imageUrl: tmdbImageUrl(entry.poster_path),
    mediaType: 'link',
    mediaUrl: `https://www.themoviedb.org/${media}/${entry.id}`,
    sourceProvider: 'movies-tv',
    sourceExternalId: `tmdb-${media}:${entry.id}`,
  }))
}

export async function searchTmdbCharacterCollections(query: string): Promise<ImporterCollection[]> {
  if (!isTmdbConfigured() || !query.trim()) return []
  const data = await tmdbRequest<TmdbResults<TmdbTitle & { media_type: string }>>('search/multi', { query: query.trim() })
  return data.results
    .filter((entry) => (entry.media_type === 'movie' || entry.media_type === 'tv') &&
      /^[1-9]\d{0,9}$/.test(String(entry.id)) && titleOf(entry))
    .slice(0, 10)
    .map((entry) => ({
      id: `tmdb-${entry.media_type}-cast:${entry.id}`,
      title: titleOf(entry),
      subtitle: [yearOf(entry), labelOf(entry.media_type === 'movie' ? 'movie' : 'tv'), 'TMDB cast'].filter(Boolean).join(' · '),
      imageUrl: tmdbImageUrl(entry.poster_path),
    }))
}

export async function fetchTmdbCharacters(collectionId: string, limit: number, itemQuery?: string): Promise<ImportedItemDraft[]> {
  const match = /^tmdb-(movie|tv)-cast:([1-9]\d{0,9})$/.exec(collectionId)
  if (!match) throw new ImporterUserError('Invalid TMDB cast collection')
  const [, media, id] = match
  const path = `${media}/${id}`
  const [entry, { cast }] = await Promise.all([
    tmdbRequest<TmdbTitle>(path),
    tmdbRequest<{ cast: TmdbActor[] }>(`${path}/${media === 'tv' ? 'aggregate_credits' : 'credits'}`),
  ])
  const showTitle = titleOf(entry)
  const keyword = itemQuery?.trim().toLowerCase()
  const items = new Map<string, ImportedItemDraft>()

  for (const actor of cast) {
    const roles = actor.roles ?? [{ character: actor.character ?? '', credit_id: actor.credit_id }]
    for (const role of roles) {
      const character = role.character.trim()
      if (!character || (keyword && !`${character} ${actor.name}`.toLowerCase().includes(keyword))) continue
      const sourceExternalId = `tmdb-${media}-char:${id}:${role.credit_id || `${actor.id}:${character}`}`.slice(0, 200)
      items.set(sourceExternalId, {
        title: character.slice(0, 200),
        subtitle: `${showTitle} · Played by ${actor.name}`.slice(0, 300),
        imageUrl: tmdbImageUrl(actor.profile_path),
        tags: [showTitle.slice(0, 300), 'Character'],
        mediaType: 'link',
        mediaUrl: `https://www.themoviedb.org/person/${actor.id}`,
        sourceProvider: 'screen-characters',
        sourceExternalId,
      })
      if (items.size >= limit) return [...items.values()]
    }
  }
  return [...items.values()]
}
