import { isSafeMediaUrl } from '../media/parser'
import { cachedRequests } from './types'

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

export function safeWikiMedia(url?: string) {
  return url && url.length <= 2048 && isSafeMediaUrl(url) ? url : null
}
