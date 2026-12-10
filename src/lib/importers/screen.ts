import { isWikiArticle, safeWikiMedia, wikiCategoryPages, wikiSearch, type WikiPage } from './mediawiki'
import { fetchTmdbScreenItems, searchTmdbScreenCollections, type ScreenMedia } from './tmdb'
import { searchTvmazeShows, tvmazeRequest, type TvmazeShow } from './tvmaze'
import { cachedRequests, ImporterUserError, type ImportedItemDraft, type ImporterPlugin } from './types'

const request = cachedRequests()
const wikipediaApi = 'https://en.wikipedia.org/w/api.php'
const limits = ['25', '50', '75']
const collectionIdPattern = /^(?:tvmaze-shows:[^\r\n]{1,120}|itunes-movies:[^\r\n]{1,120}|wiki-screen:[^\r\n]{1,120}|preset:[a-z0-9-]+|tmdb-(?:movies:[^\r\n]{1,120}|tv:[^\r\n]{1,120}|collection:[1-9]\d{0,9}|top:(?:movies|tv)))$/

type Preset = { title: string } & (
  { media: 'TV' } | { media: 'MOVIE'; category: string; fallbackCategory?: string; aliases?: string[] }
)

const presets: Record<string, Preset> = {
  'studio-ghibli': { title: 'Studio Ghibli Films', media: 'MOVIE', category: 'Studio_Ghibli_films' },
  pixar: { title: 'Pixar Feature Films', media: 'MOVIE', category: 'Pixar_animated_films' },
  mcu: { title: 'Marvel Cinematic Universe Films', media: 'MOVIE', category: 'Marvel_Cinematic_Universe_films' },
  'star-wars': { title: 'Star Wars Films', media: 'MOVIE', category: 'Star_Wars_films' },
  'harry-potter': {
    title: 'Harry Potter & Wizarding World Films', media: 'MOVIE',
    category: 'Wizarding_World_films', fallbackCategory: 'Harry_Potter_films',
  },
  lotr: { title: 'Lord of the Rings & Middle-earth Films', media: 'MOVIE', category: 'Middle-earth_films', aliases: ['The Hobbit'] },
  nolan: { title: 'Christopher Nolan Films', media: 'MOVIE', category: 'Films_directed_by_Christopher_Nolan' },
  'top-tv': { title: 'Top Rated TV Shows', media: 'TV' },
}

interface ItunesMovie {
  trackId: number
  trackName: string
  artistName?: string
  releaseDate?: string
  primaryGenreName?: string
  artworkUrl100?: string
  artworkUrl60?: string
  trackViewUrl?: string
}

function mediaFilter(filters?: Record<string, string>): ScreenMedia {
  return filters?.media === 'MOVIE' || filters?.media === 'TV' ? filters.media : 'ALL'
}

function tvmazeItem(show: TvmazeShow): ImportedItemDraft {
  const mediaUrl = safeWikiMedia(show.url)
  return {
    title: show.name.slice(0, 200),
    subtitle: [
      show.premiered?.slice(0, 4), show.network?.name || show.webChannel?.name,
      show.rating?.average != null ? `★ ${show.rating.average}` : null,
    ].filter(Boolean).join(' · ').slice(0, 300),
    tags: ['TV Show', ...(show.genres ?? []).slice(0, 3)],
    imageUrl: safeWikiMedia(show.image?.original) ?? safeWikiMedia(show.image?.medium),
    mediaType: mediaUrl ? 'link' : 'none',
    mediaUrl,
    sourceProvider: 'movies-tv',
    sourceExternalId: `tvmaze-show:${show.id}`,
  }
}

function itunesMovieItem(movie: ItunesMovie): ImportedItemDraft {
  const mediaUrl = safeWikiMedia(movie.trackViewUrl)
  const poster = (movie.artworkUrl100 || movie.artworkUrl60)?.replace(/\d+x\d+(?:bb|-\d+)?(?=\.[a-z]+(?:[?#]|$))/i, '600x600bb')
  return {
    title: movie.trackName.slice(0, 200),
    subtitle: [movie.artistName, movie.releaseDate?.slice(0, 4), movie.primaryGenreName].filter(Boolean).join(' · ').slice(0, 300),
    tags: movie.primaryGenreName ? ['Movie', movie.primaryGenreName] : ['Movie'],
    imageUrl: safeWikiMedia(poster),
    mediaType: mediaUrl ? 'link' : 'none',
    mediaUrl,
    sourceProvider: 'movies-tv',
    sourceExternalId: `itunes-movie:${movie.trackId}`,
  }
}

function isScreenArticle(page: WikiPage) {
  return isWikiArticle(page) &&
    !/\b(?:disambiguation|film (?:franchise|series)|media franchise|list of)\b/i.test(page.description ?? '') &&
    !/\((?:disambiguation|film series|franchise)\)$/i.test(page.title)
}

function wikiMedia(page: WikiPage) {
  const text = `${page.title} ${page.description ?? ''}`
  if (/\b(?:television|tv|web|miniseries)\b/i.test(text) &&
      /\b(?:series|shows?|programmes?|programs?|sitcom|miniseries)\b/i.test(text)) return 'TV'
  if (/\bfilms?\b/i.test(text)) return 'MOVIE'
  return null
}

function wikiItem(page: WikiPage, media: 'TV' | 'MOVIE'): ImportedItemDraft {
  const mediaUrl = safeWikiMedia(page.fullurl)
  const label = media === 'TV' ? 'TV Show' : 'Movie'
  return {
    title: page.title.slice(0, 200),
    subtitle: page.description?.slice(0, 300) || label,
    tags: [label, 'Wikipedia'],
    imageUrl: safeWikiMedia(page.thumbnail?.source),
    mediaType: mediaUrl ? 'link' : 'none',
    mediaUrl,
    sourceProvider: 'movies-tv',
    sourceExternalId: `wikipedia:${page.pageid}`,
  }
}

export const moviesTv: ImporterPlugin = {
  id: 'movies-tv',
  name: 'Movies & TV Shows',
  badge: 'Movies & TV',
  category: 'movies',
  description: 'Rank movies, TV shows, or film franchises using TVmaze, iTunes, and Wikipedia (auto-upgrades with TMDB when configured).',
  searchPlaceholder: 'Search a movie, TV show, or franchise (e.g. Star Wars, Breaking Bad, Ghibli)',
  filters: [
    { id: 'media', label: 'Media', options: [
      { value: 'ALL', label: 'Movies & TV' },
      { value: 'MOVIE', label: 'Movies only' },
      { value: 'TV', label: 'TV Shows only' },
    ] },
    { id: 'limit', label: 'Limit', options: limits.map((value) => ({ value, label: value })) },
  ],
  collectionIdPattern,
  async searchCollections(query, filters) {
    const term = query.trim()
    const media = mediaFilter(filters)
    const keyword = term.toLowerCase()
    const matchingPresets = Object.entries(presets)
      .filter(([id, preset]) => (media === 'ALL' || media === preset.media) &&
        [id, preset.title, ...(preset.media === 'MOVIE' ? preset.aliases ?? [] : [])]
          .some((value) => value.toLowerCase().includes(keyword)))
      .map(([id, preset]) => ({
        id: `preset:${id}`, title: preset.title, subtitle: preset.media === 'TV' ? 'TVmaze' : 'Wikipedia film collection',
      }))
    const tmdb = await searchTmdbScreenCollections(term, media)
    if (!term) return [...matchingPresets, ...tmdb]

    return [
      ...tmdb,
      ...(media !== 'MOVIE' ? [{ id: `tvmaze-shows:${term}`, title: `TVmaze TV Shows: ${term}` }] : []),
      ...(media !== 'TV' ? [{ id: `itunes-movies:${term}`, title: `iTunes Movies: ${term}` }] : []),
      { id: `wiki-screen:${term}`, title: `Wikipedia: ${term}` },
      ...matchingPresets,
    ]
  },
  async fetchItems(collectionId, filters) {
    if (!collectionIdPattern.test(collectionId)) throw new ImporterUserError('Invalid movies and TV collection')
    const separator = collectionId.indexOf(':')
    const kind = collectionId.slice(0, separator)
    const value = collectionId.slice(separator + 1)
    const limit = Number(limits.find((option) => option === filters?.limit) ?? limits[0])

    if (kind.startsWith('tmdb-')) return fetchTmdbScreenItems(collectionId, limit)
    if (kind === 'tvmaze-shows') return (await searchTvmazeShows(value)).slice(0, limit).map(tvmazeItem)
    if (kind === 'itunes-movies') {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(value)}&media=movie&entity=movie&limit=${Math.min(limit, 50)}`
      const { results } = await request<{ results: ItunesMovie[] }>(url, { redirect: 'error' })
      return results.filter((movie) => movie.trackName && Number.isSafeInteger(movie.trackId)).slice(0, Math.min(limit, 50)).map(itunesMovieItem)
    }
    if (kind === 'wiki-screen') {
      const media = mediaFilter(filters)
      const hint = media === 'TV' ? '"television series"' : media === 'MOVIE' ? 'film' : '(film OR "television series")'
      const data = await wikiSearch(wikipediaApi, `${value} ${hint}`, Math.min(limit, 50))
      return Object.values(data.query?.pages ?? {})
        .filter(isScreenArticle)
        .sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity))
        .flatMap((page) => {
          const type = wikiMedia(page)
          return type && (media === 'ALL' || media === type) ? [wikiItem(page, type)] : []
        }).slice(0, limit)
    }

    if (!Object.hasOwn(presets, value)) throw new ImporterUserError('Unknown movies and TV preset', 404)
    const preset = presets[value]
    if (preset.media === 'TV') {
      const shows = await tvmazeRequest<TvmazeShow[]>('shows?page=0')
      return shows.flatMap((show) => show.rating?.average == null ? [] : [{ show, rating: show.rating.average }])
        .sort((a, b) => b.rating - a.rating).slice(0, limit).map(({ show }) => tvmazeItem(show))
    }
    const pages = await wikiCategoryPages(wikipediaApi, preset.category, limit, isScreenArticle)
    const films = !pages.length && preset.fallbackCategory
      ? await wikiCategoryPages(wikipediaApi, preset.fallbackCategory, limit, isScreenArticle)
      : pages
    return films.sort((a, b) => a.title.localeCompare(b.title)).slice(0, limit).map((page) => wikiItem(page, 'MOVIE'))
  },
}
