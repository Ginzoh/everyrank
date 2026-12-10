import { isSafeMediaUrl } from '../media/parser'
import { cachedRequests, ImporterUserError } from './types'

const request = cachedRequests()
const requestSmashWiki = cachedRequests(25_000)

export interface WikiPage {
  pageid: number
  ns: number
  title: string
  index?: number
  description?: string
  thumbnail?: { source: string }
  fullurl?: string
  categoryinfo?: { pages: number }
}

interface WikiResponse {
  error?: { code: string }
  continue?: { continue?: string; gcmcontinue?: string }
  query?: {
    pages?: Record<string, WikiPage>
    allcategories?: Array<{ '*': string; pages?: number }>
  }
}

const articleProperties = {
  prop: 'pageimages|description|info',
  piprop: 'thumbnail',
  pilimit: '50',
  pilicense: 'any',
  pithumbsize: '480',
  inprop: 'url',
}

export async function queryWiki(apiUrl: string, params: Record<string, string>) {
  const url = new URL(apiUrl)
  // This wiki serves articles under /w/ and its MediaWiki scripts under /mw/.
  if (apiUrl === 'https://hollowknight.wiki/w/api.php') url.pathname = '/mw/api.php'
  url.search = new URLSearchParams({ action: 'query', format: 'json', ...params }).toString()
  const fetchWiki = url.hostname === 'www.ssbwiki.com' && params.generator === 'categorymembers'
    ? requestSmashWiki
    : request
  const result = await fetchWiki<WikiResponse>(url.toString(), {
    redirect: 'error',
    headers: { 'User-Agent': 'EveryRank/0.1 (public wiki importer)' },
  })
  if (result.error) throw new Error(`MediaWiki returned ${result.error.code}`)
  return result
}

export function wikiSearch(apiUrl: string, term: string, limit: number) {
  return queryWiki(apiUrl, {
    generator: 'search',
    gsrsearch: term,
    gsrnamespace: '0',
    gsrlimit: String(limit),
    ...articleProperties,
  })
}

export async function wikiCategoryPages(
  apiUrl: string,
  category: string,
  limit: number,
  include: (page: WikiPage) => boolean,
) {
  const pages = new Map<number, WikiPage>()
  const pagination: Record<string, string> = {}
  for (let batch = 0; batch < 3; batch++) {
    const data = await queryWiki(apiUrl, {
      generator: 'categorymembers',
      gcmtitle: `Category:${category}`,
      gcmnamespace: '0',
      gcmtype: 'page',
      gcmlimit: '50',
      ...articleProperties,
      ...pagination,
    })
    for (const page of Object.values(data.query?.pages ?? {})) {
      if (include(page)) pages.set(page.pageid, { ...pages.get(page.pageid), ...page })
    }
    if (pages.size >= limit || !data.continue?.gcmcontinue) break
    pagination.gcmcontinue = data.continue.gcmcontinue
    pagination.continue = data.continue.continue ?? '-||'
  }
  return [...pages.values()]
}

export function isWikiArticle(page: WikiPage) {
  return page.ns === 0 && page.pageid > 0 && Boolean(page.title) && !/^List of /i.test(page.title)
}

export function fandomWikiApi(host: string) {
  return /^[a-z0-9-]{2,60}\.fandom\.com$/.test(host) && !/[\r\n]/.test(host)
    ? `https://${host}/api.php` : null
}

export function decodeWikiCategory(rawCategory: string) {
  let category: string
  try {
    category = decodeURIComponent(rawCategory)
  } catch {
    throw new ImporterUserError('Invalid wiki category')
  }
  if (!category.trim() || /[\u0000-\u001f\u007f|]/.test(category)) throw new ImporterUserError('Invalid wiki category')
  return category
}

export function isWikiCategoryArticle(page: WikiPage, categoryTitles: string[]) {
  return isWikiArticle(page) &&
    !categoryTitles.includes(page.title.replace(/_/g, ' ').toLowerCase()) &&
    !/\/(?:Gallery|Quotes|Dialogue|Lore|Story|Voice-Overs|Media|Companion)$/i.test(page.title) &&
    !/^[^:/]+:/.test(page.title)
}

export function wikiItemSearchTerm(query?: string) {
  return query?.trim().replace(/["\r\n]+/g, ' ').trim()
}

export async function wikiCategorySearch(
  apiUrl: string,
  category: string,
  searchTerm: string,
  limit: number,
  include: (page: WikiPage) => boolean,
) {
  const searchLimit = Math.min(limit, 50)
  const categoryName = category.replace(/_/g, ' ').replace(/"/g, '')
  const search = (term: string, count: number) => wikiSearch(apiUrl, term, count)
    .then((data) => Object.values(data.query?.pages ?? {}).filter(include)
      .sort((a, b) => (a.index ?? 999) - (b.index ?? 999)))
    .catch(() => [] as WikiPage[])

  const scoped = await search(`incategory:"${categoryName}" ${searchTerm}`, searchLimit)
  const merged = new Map(scoped.map((page) => [page.pageid, page]))
  if (merged.size < 8) {
    for (const page of await search(searchTerm, Math.min(searchLimit, 30))) {
      if (!merged.has(page.pageid)) merged.set(page.pageid, page)
    }
  }
  return [...merged.values()]
}

export function safeWikiMedia(url?: string) {
  return url && url.length <= 2048 && isSafeMediaUrl(url) ? url : null
}
