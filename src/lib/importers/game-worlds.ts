import { fetchIgdbCharactersForGame, isIgdbConfigured, searchIgdbGamesForCharacters } from './igdb'
import { isWikiArticle, queryWiki, safeWikiMedia, wikiCategoryPages, wikiSearch, type WikiPage } from './mediawiki'
import { ImporterUserError, type ImporterCollection, type ImporterPlugin } from './types'

const standaloneWikis = new Map([
  ['bg3.wiki', { path: '/w/api.php', label: "Baldur's Gate 3" }],
  ['hollowknight.wiki', { path: '/w/api.php', label: 'Hollow Knight' }],
  ['stardewvalleywiki.com', { path: '/mediawiki/api.php', label: 'Stardew Valley' }],
  ['minecraft.wiki', { path: '/api.php', label: 'Minecraft' }],
  ['www.ssbwiki.com', { path: '/api.php', label: 'SmashWiki' }],
  ['en.uesp.net', { path: '/w/api.php', label: 'The Elder Scrolls' }],
])

interface WikiPreset {
  label: string
  host: string
  categories: string[]
  aliases?: string[]
  categoryTitles?: Record<string, string>
}

const presets: WikiPreset[] = [
  { label: 'Elden Ring', host: 'eldenring.fandom.com', categories: ['Bosses', 'Characters', 'Demigods'] },
  {
    label: 'Dark Souls', host: 'darksouls.fandom.com', categories: ['Dark_Souls_Bosses', 'Dark_Souls_Characters'], aliases: ['Soulsborne'],
    categoryTitles: { Dark_Souls_Bosses: 'Dark_Souls:_Bosses', Dark_Souls_Characters: 'Dark_Souls:_Characters' },
  },
  { label: 'Genshin Impact', host: 'genshin-impact.fandom.com', categories: ['Playable_Characters', 'Weekly_Bosses', 'Factions'] },
  {
    label: 'Wuthering Waves', host: 'wutheringwaves.fandom.com', categories: ['Playable_Resonators', 'Bosses', 'Characters'], aliases: ['WuWa'],
  },
  {
    label: 'Honkai: Star Rail', host: 'honkai-star-rail.fandom.com', categories: ['Playable_Characters', 'Factions', 'Bosses'], aliases: ['HSR', 'Honkai Star Rail'],
    categoryTitles: { Bosses: 'Echo_of_War_Enemies' },
  },
  { label: "Baldur's Gate 3", host: 'bg3.wiki', categories: ['Companions', 'Characters'], aliases: ['BG3', 'Baldurs Gate 3'] },
  {
    label: 'League of Legends', host: 'leagueoflegends.fandom.com', categories: ['Champions', 'Regions'], aliases: ['LoL'],
    categoryTitles: { Champions: 'Characters_in_League_of_Legends', Regions: 'Geopolitical_factions' },
  },
  { label: 'Valorant', host: 'valorant.fandom.com', categories: ['Agents', 'Maps'] },
  {
    label: 'Terraria', host: 'terraria.wiki.gg', categories: ['Boss_NPCs', 'Town_NPCs'],
    categoryTitles: { Town_NPCs: 'Valid_house_NPCs' },
  },
  {
    label: 'Hollow Knight', host: 'hollowknight.wiki', categories: ['Bosses_(Hollow_Knight)', 'Characters_(Hollow_Knight)'], aliases: ['HK'],
    categoryTitles: { 'Characters_(Hollow_Knight)': 'NPCs_(Hollow_Knight)' },
  },
  { label: 'Persona 5', host: 'megamitensei.fandom.com', categories: ['Persona_5_Characters'], aliases: ['P5', 'Persona 5 Royal'] },
  {
    label: 'Final Fantasy VII', host: 'finalfantasy.fandom.com', categories: ['Final_Fantasy_VII_characters'], aliases: ['FF7', 'FFVII', 'Final Fantasy 7'],
    categoryTitles: { Final_Fantasy_VII_characters: 'Characters_in_Final_Fantasy_VII' },
  },
  { label: 'The Legend of Zelda', host: 'zelda.fandom.com', categories: ['Characters', 'Bosses'], aliases: ['TLoZ'] },
  {
    label: 'Fire Emblem: Three Houses', host: 'fireemblem.fandom.com', categories: ['Fire_Emblem:_Three_Houses_characters'], aliases: ['FE3H', 'Fire Emblem Three Houses'],
    categoryTitles: { 'Fire_Emblem:_Three_Houses_characters': 'Fire_Emblem:_Three_Houses_Characters' },
  },
  { label: 'Hades', host: 'hades.fandom.com', categories: ['Characters', 'Bosses'] },
  {
    label: 'Resident Evil', host: 'residentevil.fandom.com', categories: ['Characters', 'Bosses'],
    categoryTitles: { Characters: 'Playable_characters' },
  },
  {
    label: 'Undertale', host: 'undertale.fandom.com', categories: ['Characters', 'Bosses'],
    categoryTitles: { Characters: 'Main_characters', Bosses: 'Boss' },
  },
  { label: 'Stardew Valley', host: 'stardewvalleywiki.com', categories: ['Villagers'] },
  { label: 'Overwatch', host: 'overwatch.fandom.com', categories: ['Heroes'] },
  { label: 'Super Smash Bros. Ultimate', host: 'www.ssbwiki.com', categories: ['Characters_(SSBU)'], aliases: ['SSBU', 'Smash Ultimate', 'Fighters'] },
  { label: 'Cyberpunk 2077', host: 'cyberpunk.fandom.com', categories: ['Cyberpunk_2077_Characters', 'Cyberpunk_2077_Gangs'] },
  { label: 'Minecraft', host: 'minecraft.wiki', categories: ['Hostile_mobs', 'Passive_mobs', 'Neutral_mobs'] },
]

const limits = ['40', '80', '120']
const collectionIdPattern = /^(?:wiki:[a-z0-9.-]+:[A-Za-z0-9_ ()'.:&,%-]+|igdb-chars:[1-9]\d{0,9})$/
const categoryIdCharacters = /^[A-Za-z0-9_ ()'.:&,%-]+$/
const quickCategories = ['Playable_Characters', 'Playable_Resonators', 'Characters', 'Bosses', 'Factions', 'Enemies', 'Weapons']
const commonCategories = [...quickCategories, 'Resonators', 'Locations', 'Companions', 'Maps', 'Champions', 'Agents', 'Fighters']
const wikiSlugAliases = new Map([['sekiro', 'sekiro-shadows-die-twice']])

export function resolveAllowedWikiApi(host: string): { apiUrl: string; label: string } | null {
  const standalone = standaloneWikis.get(host)
  if (standalone) return { apiUrl: `https://${host}${standalone.path}`, label: standalone.label }
  if (!/^[a-z0-9-]{2,60}\.(?:fandom\.com|wiki\.gg)$/.test(host) || /[\r\n]/.test(host)) return null
  const label = presets.find((preset) => preset.host === host)?.label ??
    host.split('.')[0].split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
  return { apiUrl: `https://${host}/api.php`, label }
}

function categoryKey(category: string) {
  return category.replace(/ /g, '_')
}

function upstreamCategoryTitle(preset: WikiPreset | undefined, category: string) {
  const key = categoryKey(category)
  const titles = preset?.categoryTitles
  return titles && Object.hasOwn(titles, key) ? titles[key] : category
}

function categoryCollection(host: string, label: string, category: string, itemCountHint?: number): ImporterCollection {
  const key = categoryKey(category)
  const encoded = categoryIdCharacters.test(key) && !key.includes('%')
    ? key
    : encodeURIComponent(key).replace(/[!*~]/g, (character) => `%${character.charCodeAt(0).toString(16)}`)
  return {
    id: `wiki:${host}:${encoded}`,
    title: `${label} · ${key.replace(/_/g, ' ')}`,
    subtitle: host,
    itemCountHint,
  }
}

function wikiHostFromQuery(term: string) {
  // Match the raw authority so URL normalization cannot hide credentials or an explicit port.
  return /^(?:https:\/\/)?([a-z0-9.-]+)(?:[/?#][^\s\\]*)?$/i.exec(term)?.[1].toLowerCase()
}

async function discoverCategories(host: string, listCategories: boolean): Promise<ImporterCollection[]> {
  const wiki = resolveAllowedWikiApi(host)
  if (!wiki) return []

  const preset = presets.find((entry) => entry.host === host)
  const common = (listCategories ? [...commonCategories, ...(preset?.categories ?? [])] : quickCategories)
    .map((category) => upstreamCategoryTitle(preset, category))
  const listing = listCategories
    ? queryWiki(wiki.apiUrl, { list: 'allcategories', aclimit: '15', acmin: '3', acprop: 'size' })
      .then((data) => data.query?.allcategories ?? []).catch(() => null)
    : Promise.resolve([])
  const categoryList = await listing
  const listed = categoryList ?? []
  const uncounted = listed.filter((category) => category.pages === undefined).map((category) => category['*'])
  const titles = [...new Set([...common, ...uncounted.map(categoryKey)])]
    .filter((name) => name && !name.includes('|')).map((name) => `Category:${name}`).join('|')
  const pages = await queryWiki(wiki.apiUrl, { titles, prop: 'categoryinfo' })
    .then((data) => Object.values(data.query?.pages ?? {})).catch(() => null)
  if (listCategories && !categoryList && !pages) {
    throw new ImporterUserError('This wiki’s public API is unavailable', 502)
  }

  const counts = new Map<string, number>()
  for (const page of pages ?? []) {
    const count = page.categoryinfo?.pages
    if (page.title.startsWith('Category:') && count && count > 0) {
      counts.set(categoryKey(page.title.slice('Category:'.length)), count)
    }
  }
  for (const category of listed) {
    if (category.pages && category.pages > 0) counts.set(categoryKey(category['*']), category.pages)
  }
  return [...counts]
    .filter(([category]) => upstreamCategoryTitle(preset, category) === category)
    .map(([category, count]) => categoryCollection(host, wiki.label, category, count))
    .filter(({ id }) => id.length <= 200 && collectionIdPattern.test(id))
}

async function discoverByGameName(term: string): Promise<ImporterCollection[]> {
  const slug = term.toLowerCase().replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (slug.length < 2 || slug.length > 60) return []
  const probe = async (label: string) => (await Promise.all([
    discoverCategories(`${label}.fandom.com`, false),
    discoverCategories(`${label}.wiki.gg`, false),
  ])).flat()
  const matches = await probe(slug)
  if (matches.length) return matches
  const alternate = wikiSlugAliases.get(slug) ?? slug.replace(/-/g, '')
  return alternate !== slug ? probe(alternate) : []
}

export const gameWorlds: ImporterPlugin = {
  id: 'game-worlds',
  name: 'Game Characters, Bosses & Factions',
  badge: 'Game Characters',
  category: 'games',
  description: 'Pick a game wiki (or type any *.fandom.com / *.wiki.gg domain) to import its characters, bosses, factions, companions, weapons, and more.',
  searchPlaceholder: 'Search a game (e.g. Elden Ring, Genshin, WuWa, BG3) or paste wiki domain',
  supportsItemSearch: true,
  filters: [{ id: 'limit', label: 'Limit', options: limits.map((value) => ({ value, label: value })) }],
  collectionIdPattern,
  async searchCollections(query) {
    const term = query.trim()
    if (/^(?:[a-z][a-z0-9+.-]*:\/\/|[^\s/]+\.[^\s./]+(?:[/?#]|$))/i.test(term)) {
      const host = wikiHostFromQuery(term)
      if (!host) return []
      const fandomSuffix = '.fandom.com'
      const alias = host.endsWith(fandomSuffix) ? wikiSlugAliases.get(host.slice(0, -fandomSuffix.length)) : undefined
      return discoverCategories(alias ? `${alias}.fandom.com` : host, true)
    }
    const keyword = term.toLowerCase()
    const matches = presets.flatMap(({ host, label, categories, aliases = [] }) => {
      const gameMatches = [label, ...aliases].some((value) => value.toLowerCase().includes(keyword))
      return categories
        .filter((category) => gameMatches || category.replace(/_/g, ' ').toLowerCase().includes(keyword))
        .map((category) => categoryCollection(host, label, category))
    })
    if (!term) return matches

    const [wikiMatches, igdbMatches] = await Promise.all([
      matches.length ? Promise.resolve(matches) : discoverByGameName(term),
      isIgdbConfigured() ? searchIgdbGamesForCharacters(term).catch(() => []) : Promise.resolve([]),
    ])
    return [...wikiMatches, ...igdbMatches]
  },
  async fetchItems(collectionId, filters, itemQuery) {
    if (!collectionIdPattern.test(collectionId)) throw new ImporterUserError('Invalid game wiki collection')
    const limit = Number(limits.find((option) => option === filters?.limit) ?? limits[0])
    if (collectionId.startsWith('igdb-chars:')) {
      const chars = await fetchIgdbCharactersForGame(Number(collectionId.slice('igdb-chars:'.length)), limit)
      const q = itemQuery?.trim().toLowerCase()
      return q ? chars.filter((c) => (c.title + ' ' + c.subtitle).toLowerCase().includes(q)) : chars
    }
    const [, host, rawCategory] = /^wiki:([^:]+):(.+)$/.exec(collectionId)!
    const wiki = resolveAllowedWikiApi(host)
    if (!wiki) throw new ImporterUserError('Wiki host is not supported')
    let category: string
    try {
      category = decodeURIComponent(rawCategory)
    } catch {
      throw new ImporterUserError('Invalid wiki category')
    }
    if (!category.trim() || /[\u0000-\u001f\u007f|]/.test(category)) throw new ImporterUserError('Invalid wiki category')

    const categoryLabel = category.replace(/_/g, ' ')
    const preset = presets.find((preset) => preset.host === host)
    const gameLabel = preset?.label ?? wiki.label
    const upstreamCategory = upstreamCategoryTitle(preset, category)
    const indexTitles = [categoryLabel, upstreamCategory.replace(/_/g, ' ')].map((title) => title.toLowerCase())
    const include = (page: WikiPage) =>
      isWikiArticle(page) &&
      !indexTitles.includes(page.title.replace(/_/g, ' ').toLowerCase()) &&
      !/\/(?:Gallery|Quotes|Dialogue|Lore|Story|Voice-Overs|Media|Companion)$/i.test(page.title) &&
      !/^[^:/]+:/.test(page.title)

    const searchTerm = itemQuery?.trim().replace(/["\r\n]+/g, ' ').trim()
    let pages: WikiPage[] = []

    if (searchTerm) {
      const searchLimit = Math.min(limit, 50)
      const categorySearchName = upstreamCategory.replace(/_/g, ' ').replace(/"/g, '')
      const scoped = await wikiSearch(
        wiki.apiUrl,
        `incategory:"${categorySearchName}" ${searchTerm}`,
        searchLimit,
      )
        .then((data) => Object.values(data.query?.pages ?? {}).filter(include))
        .catch(() => [] as WikiPage[])
      scoped.sort((a, b) => (a.index ?? 999) - (b.index ?? 999))

      const merged = new Map<number, WikiPage>(scoped.map((p) => [p.pageid, p]))
      if (merged.size < 8) {
        const broad = await wikiSearch(wiki.apiUrl, searchTerm, Math.min(searchLimit, 30))
          .then((data) => Object.values(data.query?.pages ?? {}).filter(include))
          .catch(() => [] as WikiPage[])
        broad.sort((a, b) => (a.index ?? 999) - (b.index ?? 999))
        for (const page of broad) {
          if (!merged.has(page.pageid)) merged.set(page.pageid, page)
        }
      }
      pages = [...merged.values()]
    } else {
      pages = await wikiCategoryPages(wiki.apiUrl, upstreamCategory, limit, include)
      if (!pages.length && host === 'stardewvalleywiki.com' && categoryLabel.toLowerCase() === 'villagers') {
        const groups = await Promise.all(['NPCs', 'Marriage_candidates'].map((name) =>
          wikiCategoryPages(wiki.apiUrl, name, limit, include),
        ))
        pages = [...new Map(groups.flat().map((page) => [page.pageid, page])).values()]
      }
      pages.sort((a, b) => a.title.localeCompare(b.title))
    }

    return pages.slice(0, limit).map((page) => {
      const mediaUrl = safeWikiMedia(page.fullurl)
      return {
        title: page.title.slice(0, 200),
        subtitle: [gameLabel, categoryLabel, page.description?.slice(0, 80)].filter(Boolean).join(' · ').slice(0, 300),
        tags: [gameLabel, categoryLabel],
        imageUrl: safeWikiMedia(page.thumbnail?.source),
        mediaType: mediaUrl ? 'link' : 'none',
        mediaUrl,
        sourceProvider: 'game-worlds',
        sourceExternalId: `${host}:${page.pageid}`,
      }
    })
  },
}
