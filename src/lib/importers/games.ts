import { fetchIgdbGames, isIgdbConfigured, searchIgdbCollections } from './igdb'
import { isWikiArticle, safeWikiMedia, wikiCategoryPages, wikiSearch, type WikiPage } from './mediawiki'
import { cachedRequests, ImporterUserError, type ImportedItemDraft, type ImporterPlugin } from './types'

const request = cachedRequests()
const wikipediaApi = 'https://en.wikipedia.org/w/api.php'
const limits = ['25', '50', '75']
const collectionIdPattern = /^(?:steam:[^\r\n]{1,120}|preset:[a-z0-9-]+|wiki-games:[^\r\n]{1,120}|igdb-(?:search:[^\r\n]{1,120}|(?:franchise|collection):[1-9]\d{0,9}))$/

type Preset = { title: string; artworkAppId?: number } & (
  { terms: string[] } | { category: string; fallbackCategory?: string }
)
const presets: Record<string, Preset> = {
  soulsborne: { title: 'Soulsborne & FromSoftware', artworkAppId: 1245620, terms: ['Dark Souls', 'Elden Ring', 'Sekiro: Shadows Die Twice', 'Armored Core VI'] },
  'final-fantasy': { title: 'Final Fantasy Series', artworkAppId: 1462040, terms: ['Final Fantasy', 'Final Fantasy VII', 'Final Fantasy VIII', 'Final Fantasy IX', 'Final Fantasy X', 'Final Fantasy XII', 'Final Fantasy XIII', 'Final Fantasy XIV', 'Final Fantasy XV', 'Final Fantasy XVI'] },
  'resident-evil': { title: 'Resident Evil Series', artworkAppId: 2050650, terms: ['Resident Evil', 'Resident Evil 2', 'Resident Evil 3', 'Resident Evil 4', 'Resident Evil 5', 'Resident Evil 6', 'Resident Evil 7', 'Resident Evil Village', 'Resident Evil Revelations'] },
  persona: { title: 'Persona & Shin Megami Tensei', artworkAppId: 1687950, terms: ['Persona', 'Persona 3', 'Persona 4', 'Persona 5', 'Shin Megami Tensei'] },
  zelda: { title: 'The Legend of Zelda Series', category: 'The_Legend_of_Zelda_video_games' },
  mario: { title: 'Super Mario Series', category: 'Super_Mario_video_games', fallbackCategory: 'Super_Mario' },
  'fire-emblem': { title: 'Fire Emblem Series', category: 'Fire_Emblem_video_games' },
  metroid: { title: 'Metroid Series', category: 'Metroid_video_games', fallbackCategory: 'Metroid_games' },
  'indie-darlings': {
    title: 'Acclaimed Indie Games',
    artworkAppId: 1145360,
    terms: ['Hades', 'Hollow Knight', 'Celeste', 'Stardew Valley', 'Undertale', 'Dead Cells', 'Cuphead', 'Disco Elysium', 'Outer Wilds', 'Balatro', 'Slay the Spire', 'Return of the Obra Dinn', 'Terraria', 'Inscryption', 'Spelunky 2', 'Tunic'],
  },
}

interface SteamApp {
  id: number
  name: string
  metascore?: string | number
  platforms?: { windows?: boolean; mac?: boolean; linux?: boolean }
  tiny_image?: string
}

function steamArtwork(id: number) {
  return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/header.jpg`
}

async function steamSearch(term: string) {
  const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=US`
  return (await request<{ items?: SteamApp[] }>(url)).items ?? []
}

async function steamItems(terms: string[], limit: number, exactTitles = false): Promise<ImportedItemDraft[]> {
  const apps = new Map<number, SteamApp>()
  const searches = await Promise.allSettled(terms.map(steamSearch))
  const failure = searches[0]
  if (failure?.status === 'rejected' && searches.every((result) => result.status === 'rejected')) throw failure.reason

  for (const [index, result] of searches.entries()) {
    if (result.status !== 'fulfilled') continue
    for (const app of result.value) {
      if (!Number.isSafeInteger(app.id) || app.id < 1 || !app.name) continue
      if (exactTitles && app.name.toLowerCase() !== terms[index].toLowerCase()) continue
      if (!apps.has(app.id)) apps.set(app.id, app)
    }
  }
  return [...apps.values()].slice(0, limit).map((app) => {
    const platforms = [
      app.platforms?.windows && 'Windows',
      app.platforms?.mac && 'Mac',
      app.platforms?.linux && 'Linux',
    ].filter((platform): platform is string => Boolean(platform))
    return {
      title: app.name,
      subtitle: [app.metascore && `Metascore ${app.metascore}`, platforms.join(', ')].filter(Boolean).join(' · ') || 'Steam Game',
      tags: [...platforms, 'Steam'],
      imageUrl: safeWikiMedia(steamArtwork(app.id)) ?? safeWikiMedia(app.tiny_image),
      mediaType: 'link',
      mediaUrl: `https://store.steampowered.com/app/${app.id}`,
      sourceProvider: 'games',
      sourceExternalId: `steam:${app.id}`,
    }
  })
}

function isGameArticle(page: WikiPage) {
  return isWikiArticle(page) &&
    !/\b(?:disambiguation|video game (?:franchise|series|character|developer|publisher)|list of)\b/i.test(page.description ?? '') &&
    !/\((?:disambiguation|series|franchise)\)$/i.test(page.title)
}

function describesVideoGame(page: WikiPage) {
  return /\b(?:(?:video|arcade|computer|mobile|platform) games?|\d{4} game|video gaming)\b/i.test(
    `${page.title} ${page.description ?? ''}`,
  )
}

function wikipediaItems(pages: WikiPage[], limit: number): ImportedItemDraft[] {
  return pages.slice(0, limit).map((page) => {
    const mediaUrl = safeWikiMedia(page.fullurl)
    return {
      title: page.title.slice(0, 200),
      subtitle: page.description?.slice(0, 300) || 'Video Game',
      tags: ['Video Game', 'Wikipedia'],
      imageUrl: safeWikiMedia(page.thumbnail?.source),
      mediaType: mediaUrl ? 'link' : 'none',
      mediaUrl,
      sourceProvider: 'games',
      sourceExternalId: `wikipedia:${page.pageid}`,
    }
  })
}

export const games: ImporterPlugin = {
  id: 'games',
  name: 'Video Games',
  badge: 'Games',
  category: 'games',
  description: 'Search video games, franchises, or curated series to rank games themselves (uses Steam & Wikipedia out of the box, and auto-upgrades with IGDB when configured).',
  searchPlaceholder: 'Search a game or franchise (e.g. Final Fantasy, Zelda, Souls)',
  filters: [{ id: 'limit', label: 'Limit', options: limits.map((value) => ({ value, label: value })) }],
  collectionIdPattern,
  async searchCollections(query) {
    const term = query.trim()
    const keyword = term.toLowerCase()
    const matchingPresets = Object.entries(presets)
      .filter(([id, preset]) => [
        id, preset.title, ...('terms' in preset ? preset.terms : []),
      ].some((value) => value.toLowerCase().includes(keyword)))
      .map(([id, preset]) => ({
        id: `preset:${id}`,
        title: preset.title,
        subtitle: 'category' in preset ? 'Wikipedia series' : 'Steam collection',
        imageUrl: preset.artworkAppId ? steamArtwork(preset.artworkAppId) : null,
      }))
    if (!term) return matchingPresets

    return [
      ...(isIgdbConfigured() ? await searchIgdbCollections(term) : []),
      ...matchingPresets,
      { id: `steam:${term}`, title: `Steam Games: '${term}'`, subtitle: 'Search Steam Store catalog' },
      { id: `wiki-games:${term}`, title: `All Platforms (Wikipedia): '${term}'`, subtitle: 'Includes Nintendo, PlayStation & retro titles' },
    ]
  },
  async fetchItems(collectionId, filters) {
    if (!collectionIdPattern.test(collectionId)) throw new ImporterUserError('Invalid video game collection')
    const separator = collectionId.indexOf(':')
    const kind = collectionId.slice(0, separator)
    const value = collectionId.slice(separator + 1)
    const limit = Number(limits.find((option) => option === filters?.limit) ?? limits[0])

    if (kind.startsWith('igdb-')) return fetchIgdbGames(collectionId, limit)
    if (kind === 'steam') {
      const preset = Object.values(presets).find((entry) =>
        'terms' in entry && entry.terms[0].toLowerCase() === value.toLowerCase(),
      )
      return steamItems(preset && 'terms' in preset ? [value, ...preset.terms.slice(1)] : [value], limit)
    }
    if (kind === 'wiki-games') {
      const data = await wikiSearch(wikipediaApi, `${value} video game`, Math.min(limit, 35))
      const pages = Object.values(data.query?.pages ?? {})
        .filter((page) => isGameArticle(page) && describesVideoGame(page))
        .sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity))
      return wikipediaItems(pages, limit)
    }

    if (!Object.hasOwn(presets, value)) throw new ImporterUserError('Unknown video game preset', 404)
    const preset = presets[value]
    if ('terms' in preset) return steamItems(preset.terms, limit, value === 'indie-darlings')
    let pages = await wikiCategoryPages(wikipediaApi, preset.category, limit, isGameArticle)
    if (!pages.length && preset.fallbackCategory) {
      pages = await wikiCategoryPages(wikipediaApi, preset.fallbackCategory, limit, (page) =>
        isGameArticle(page) && describesVideoGame(page),
      )
    }
    return wikipediaItems(pages.sort((a, b) => a.title.localeCompare(b.title)), limit)
  },
}
