import {
  decodeWikiCategory, fandomWikiApi, isWikiCategoryArticle, safeWikiMedia, wikiCategoryPages,
  wikiCategorySearch, wikiItemSearchTerm, type WikiPage,
} from './mediawiki'
import { fetchTmdbCharacters, searchTmdbCharacterCollections } from './tmdb'
import { searchTvmazeShows, tvmazeRequest, type TvmazeCastEntry, type TvmazeEpisode, type TvmazeShow } from './tvmaze'
import { ImporterUserError, type ImportedItemDraft, type ImporterCollection, type ImporterPlugin } from './types'

const limits = ['40', '80', '120']
const collectionIdPattern = /^(?:tvmaze-show:[1-9]\d{0,9}|wiki:[a-z0-9.-]+:[A-Za-z0-9_ ()'.:&,%-]+|tmdb-(?:movie|tv)-cast:[1-9]\d{0,9})$/

const shows: Array<[number, string]> = [
  [169, 'Breaking Bad'], [618, 'Better Call Saul'], [82, 'Game of Thrones'], [2993, 'Stranger Things'],
  [526, 'The Office'], [15299, 'The Boys'], [55138, 'Arcane'], [555, 'Avatar: The Last Airbender'],
  [44933, 'Severance'], [46562, 'The Last of Us'], [23470, 'Succession'], [431, 'Friends'],
]

interface WikiPreset {
  label: string
  host: string
  category: string
  fallbackCategory?: string
  aliases?: string[]
}

const wikis: WikiPreset[] = [
  { label: 'Star Wars', host: 'starwars.fandom.com', category: 'Characters', fallbackCategory: 'Individuals' },
  { label: 'Harry Potter', host: 'harrypotter.fandom.com', category: 'Harry_Potter_characters', fallbackCategory: 'Individuals', aliases: ['Wizarding World'] },
  { label: 'Marvel Cinematic Universe', host: 'marvelcinematicuniverse.fandom.com', category: 'Characters', aliases: ['MCU'] },
  { label: 'Lord of the Rings', host: 'lotr.fandom.com', category: 'Characters', aliases: ['LOTR', 'Middle-earth', 'The Hobbit'] },
  { label: 'DC', host: 'dc.fandom.com', category: 'Characters' },
  { label: 'Disney', host: 'disney.fandom.com', category: 'Characters' },
  { label: 'Pixar', host: 'pixar.fandom.com', category: 'Characters' },
]

function showCollections(keyword: string, episodes: boolean): ImporterCollection[] {
  return shows.filter(([, title]) => title.toLowerCase().includes(keyword)).map(([id, title]) => ({
    id: `tvmaze-show:${id}`, title, subtitle: episodes ? 'TVmaze episodes' : 'TVmaze cast',
  }))
}

function wikiCollections(keyword: string): ImporterCollection[] {
  return wikis.filter(({ label, host, aliases = [] }) =>
    [label, host, ...aliases].some((value) => value.toLowerCase().includes(keyword)),
  ).map(({ host, category, label }) => ({
    id: `wiki:${host}:${category}`, title: `${label} · Characters`, subtitle: host,
  }))
}

function castItems(entries: TvmazeCastEntry[], show: TvmazeShow): ImportedItemDraft[] {
  const seen = new Set<number>()
  return entries.flatMap(({ character, person, voice }) => {
    if (!character?.name || seen.has(character.id)) return []
    seen.add(character.id)
    const mediaUrl = safeWikiMedia(character.url) ?? safeWikiMedia(show.url)
    return [{
      title: character.name.slice(0, 200),
      subtitle: [show.name, person?.name ? `Played by ${person.name}` : null].filter(Boolean).join(' · ').slice(0, 300),
      tags: [show.name.slice(0, 300), 'Character', ...(voice ? ['Voice'] : [])],
      imageUrl: safeWikiMedia(character.image?.original) ?? safeWikiMedia(character.image?.medium) ??
        safeWikiMedia(person?.image?.original) ?? safeWikiMedia(person?.image?.medium),
      mediaType: mediaUrl ? 'link' : 'none',
      mediaUrl,
      sourceProvider: 'screen-characters',
      sourceExternalId: `tvmaze-char:${show.id}:${character.id}`,
    }]
  })
}

function episodeItems(episodes: TvmazeEpisode[], show: TvmazeShow): ImportedItemDraft[] {
  return episodes.map((episode) => {
    const season = String(episode.season).padStart(2, '0')
    const number = String(episode.number ?? 0).padStart(2, '0')
    const mediaUrl = safeWikiMedia(episode.url)
    return {
      title: `S${season}E${number} · ${episode.name}`.slice(0, 200),
      subtitle: [show.name, episode.airdate, episode.rating?.average != null ? `★ ${episode.rating.average}` : null]
        .filter(Boolean).join(' · ').slice(0, 300),
      tags: [show.name.slice(0, 300), `Season ${episode.season}`],
      imageUrl: safeWikiMedia(episode.image?.original) ?? safeWikiMedia(episode.image?.medium) ?? safeWikiMedia(show.image?.medium),
      mediaType: mediaUrl ? 'link' : 'none',
      mediaUrl,
      sourceProvider: 'screen-characters',
      sourceExternalId: `tvmaze-ep:${episode.id}`,
    }
  })
}

async function wikiCharacters(collectionId: string, limit: number, itemQuery?: string): Promise<ImportedItemDraft[]> {
  const [, host, rawCategory] = /^wiki:([^:]+):(.+)$/.exec(collectionId)!
  const apiUrl = fandomWikiApi(host)
  if (!apiUrl) throw new ImporterUserError('Wiki host is not supported')

  const category = decodeWikiCategory(rawCategory)
  const preset = wikis.find((entry) => entry.host === host)
  const label = preset?.label ?? host.split('.')[0].replace(/-/g, ' ')
  const fallback = category === preset?.category ? preset.fallbackCategory : undefined
  const indexTitles = [category, fallback ?? ''].map((title) => title.replace(/_/g, ' ').toLowerCase())
  const include = (page: WikiPage) => isWikiCategoryArticle(page, indexTitles)
  const searchTerm = wikiItemSearchTerm(itemQuery)
  let pages: WikiPage[]
  if (searchTerm) {
    pages = await wikiCategorySearch(apiUrl, category, searchTerm, limit, include)
  } else {
    pages = await wikiCategoryPages(apiUrl, category, limit, include)
    if (!pages.length && fallback) pages = await wikiCategoryPages(apiUrl, fallback, limit, include)
    pages.sort((a, b) => a.title.localeCompare(b.title))
  }
  return pages.slice(0, limit).map((page) => {
    const mediaUrl = safeWikiMedia(page.fullurl)
    return {
      title: page.title.slice(0, 200),
      subtitle: [label, page.description?.slice(0, 80)].filter(Boolean).join(' · ').slice(0, 300),
      tags: [label, 'Character'],
      imageUrl: safeWikiMedia(page.thumbnail?.source),
      mediaType: mediaUrl ? 'link' : 'none',
      mediaUrl,
      sourceProvider: 'screen-characters',
      sourceExternalId: `${host}:${page.pageid}`,
    }
  })
}

export const screenCharacters: ImporterPlugin = {
  id: 'screen-characters',
  name: 'Movie & TV Characters',
  badge: 'Movie & TV Characters',
  category: 'tv',
  supportsItemSearch: true,
  description: 'Pick any TV show (via TVmaze) or movie franchise wiki to import its characters with portraits—or switch to Episodes to rank TV episodes.',
  searchPlaceholder: 'Search any TV show or movie (e.g. Breaking Bad, Star Wars, Arcane, Harry Potter)',
  filters: [
    { id: 'kind', label: 'Import', options: [
      { value: 'CHARACTERS', label: 'Characters / Cast' },
      { value: 'EPISODES', label: 'Episodes (TV Shows)' },
    ] },
    { id: 'limit', label: 'Limit', options: limits.map((value) => ({ value, label: value })) },
  ],
  collectionIdPattern,
  async searchCollections(query, filters) {
    const term = query.trim()
    const keyword = term.toLowerCase()
    const episodes = filters?.kind === 'EPISODES'
    const presets = showCollections(keyword, episodes)
    const franchises = episodes ? [] : wikiCollections(keyword)
    if (!term) return [...presets, ...franchises]

    const [tvmaze, tmdb] = await Promise.allSettled([
      searchTvmazeShows(term),
      episodes ? Promise.resolve([]) : searchTmdbCharacterCollections(term),
    ])
    const liveShows = tvmaze.status === 'fulfilled' ? tvmaze.value
      .filter(({ id, name }) => name && /^[1-9]\d{0,9}$/.test(String(id)))
      .slice(0, 10).map((show) => ({
        id: `tvmaze-show:${show.id}`,
        title: show.name,
        subtitle: [show.premiered?.slice(0, 4), episodes ? 'TVmaze episodes' : 'TVmaze cast'].filter(Boolean).join(' · '),
        imageUrl: safeWikiMedia(show.image?.original) ?? safeWikiMedia(show.image?.medium),
      })) : []
    const collections = [
      ...liveShows, ...presets.filter(({ id }) => !liveShows.some((show) => show.id === id)),
      ...franchises, ...(tmdb.status === 'fulfilled' ? tmdb.value : []),
    ]
    if (!collections.length && tvmaze.status === 'rejected') throw tvmaze.reason
    return collections
  },
  async fetchItems(collectionId, filters, itemQuery) {
    if (!collectionIdPattern.test(collectionId)) throw new ImporterUserError('Invalid movie and TV character collection')
    const limit = Number(limits.find((option) => option === filters?.limit) ?? limits[0])
    const episodes = filters?.kind === 'EPISODES'
    if (!collectionId.startsWith('tvmaze-show:')) {
      if (episodes) throw new ImporterUserError('Select a TVmaze show to import episodes')
      return collectionId.startsWith('wiki:')
        ? wikiCharacters(collectionId, limit, itemQuery)
        : fetchTmdbCharacters(collectionId, limit, itemQuery)
    }

    const path = `shows/${collectionId.slice('tvmaze-show:'.length)}`
    const show = tvmazeRequest<TvmazeShow>(path)
    const items = episodes
      ? await Promise.all([tvmazeRequest<TvmazeEpisode[]>(`${path}/episodes`), show]).then(([rows, title]) => episodeItems(rows, title))
      : await Promise.all([tvmazeRequest<TvmazeCastEntry[]>(`${path}/cast`), show]).then(([rows, title]) => castItems(rows, title))
    const keyword = itemQuery?.trim().toLowerCase()
    return (keyword ? items.filter((item) => [item.title, item.subtitle, ...item.tags].some((value) =>
      value.toLowerCase().includes(keyword),
    )) : items).slice(0, limit)
  },
}
