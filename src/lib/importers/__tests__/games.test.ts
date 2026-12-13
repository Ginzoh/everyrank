import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gameWorlds, resolveAllowedWikiApi } from '../game-worlds'
import { games } from '../games'
import { isIgdbConfigured } from '../igdb'

function mockFetch(handler: (url: URL, init?: RequestInit) => Response) {
  const mocked = vi.fn(async (url: string, init?: RequestInit) => handler(new URL(url), init))
  vi.stubGlobal('fetch', mocked)
  return mocked
}

function page(pageid: number, title: string, fields: Record<string, unknown> = {}) {
  return { pageid, title, ns: 0, ...fields }
}

function pages(...entries: ReturnType<typeof page>[]) {
  return { pages: Object.fromEntries(entries.map((entry) => [entry.pageid, entry])) }
}

beforeEach(() => {
  vi.stubEnv('IGDB_CLIENT_ID', '')
  vi.stubEnv('IGDB_CLIENT_SECRET', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Video Games importer', () => {
  it('lists public sources and filters instant presets without fetching when either credential is blank', async () => {
    vi.stubEnv('IGDB_CLIENT_ID', 'client-only')
    vi.stubEnv('IGDB_CLIENT_SECRET', '  ')
    const fetch = mockFetch(() => { throw new Error('Unexpected public search request') })

    expect(isIgdbConfigured()).toBe(false)
    expect(await games.searchCollections('')).toHaveLength(9)
    expect((await games.searchCollections(' Zelda ')).map(({ id }) => id)).toEqual([
      'preset:zelda', 'steam:Zelda', 'wiki-games:Zelda',
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('maps Steam artwork, metascore, platform tags and link, and deduplicates results', async () => {
    const fetch = mockFetch((url) => {
      expect(url.origin + url.pathname).toBe('https://store.steampowered.com/api/storesearch/')
      expect(Object.fromEntries(url.searchParams)).toEqual({ term: 'Hades & friends', l: 'english', cc: 'US' })
      const hades = { id: 1145360, name: 'Hades', metascore: '93', platforms: { windows: true, mac: true, linux: false } }
      return Response.json({ items: [hades, hades, { id: 1, name: 'Another Game' }] })
    })

    expect(await games.fetchItems('steam:Hades & friends')).toEqual([
      {
        title: 'Hades', subtitle: 'Metascore 93 · Windows, Mac', tags: ['Windows', 'Mac', 'Steam'],
        imageUrl: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1145360/header.jpg',
        mediaType: 'link', mediaUrl: 'https://store.steampowered.com/app/1145360',
        sourceProvider: 'games', sourceExternalId: 'steam:1145360',
      },
      expect.objectContaining({ title: 'Another Game', subtitle: 'Steam Game', tags: ['Steam'] }),
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('combines franchise queries when one Steam request fails', async () => {
    const fetch = mockFetch((url) => {
      const term = url.searchParams.get('term')
      if (term === 'Elden Ring') return new Response(null, { status: 503 })
      return Response.json({ items: [
        { id: 10, name: 'Dark Souls' },
        ...(term?.startsWith('Sekiro') ? [{ id: 20, name: 'Sekiro' }] : []),
      ] })
    })
    expect((await games.fetchItems('preset:soulsborne')).map(({ title }) => title)).toEqual(['Dark Souls', 'Sekiro'])
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('maps the Zelda Wikipedia category and removes meta or non-article pages', async () => {
    mockFetch((url) => {
      expect(url.hostname).toBe('en.wikipedia.org')
      expect(url.searchParams.get('generator')).toBe('categorymembers')
      expect(url.searchParams.get('gcmtitle')).toBe('Category:The_Legend_of_Zelda_video_games')
      expect(url.searchParams.get('prop')).toBe('pageimages|description|info')
      return Response.json({ query: pages(
        page(1, 'List of The Legend of Zelda games'),
        page(2, 'The Legend of Zelda', { description: 'Video game series' }),
        page(3, 'Category:Spin-offs', { ns: 14 }),
        page(4, 'The Legend of Zelda: Link’s Awakening', {
          description: '1993 video game',
          fullurl: 'https://en.wikipedia.org/wiki/Link%27s_Awakening',
          thumbnail: { source: 'https://upload.wikimedia.org/zelda.jpg' },
        }),
      ) })
    })
    expect(await games.fetchItems('preset:zelda')).toEqual([{
      title: 'The Legend of Zelda: Link’s Awakening',
      subtitle: '1993 video game',
      tags: ['Video Game', 'Wikipedia'],
      imageUrl: 'https://upload.wikimedia.org/zelda.jpg',
      mediaUrl: 'https://en.wikipedia.org/wiki/Link%27s_Awakening',
      mediaType: 'link', sourceProvider: 'games', sourceExternalId: 'wikipedia:4',
    }])
  })

  it('uses Wikipedia search for console games and preserves relevance order', async () => {
    mockFetch((url) => {
      expect(url.searchParams.get('gsrsearch')).toBe('Metroid video game')
      expect(url.searchParams.get('gsrlimit')).toBe('35')
      return Response.json({ query: pages(
        page(1, 'Metroid (series)', { description: 'Video game franchise', index: 1 }),
        page(2, 'Metroid Dread', { description: '2021 video game', index: 3 }),
        page(3, 'Metroid Prime', { description: '2002 video game', index: 2 }),
        page(4, 'Samus Aran', { description: 'Video game character', index: 4 }),
      ) })
    })
    expect((await games.fetchItems('wiki-games:Metroid', { limit: '50' })).map(({ title }) => title))
      .toEqual(['Metroid Prime', 'Metroid Dread'])
  })

  it('uses the active Wikipedia category when the original series category is empty', async () => {
    const fetch = mockFetch((url) => {
      if (url.searchParams.get('gcmtitle') === 'Category:Metroid_video_games') return Response.json({ batchcomplete: '' })
      expect(url.searchParams.get('gcmtitle')).toBe('Category:Metroid_games')
      return Response.json({ query: pages(page(9, 'Metroid Dread', { description: '2021 video game' })) })
    })
    expect(await games.fetchItems('preset:metroid')).toMatchObject([{ title: 'Metroid Dread' }])
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('Game Characters importer', () => {
  it('restricts API requests to the explicit allowlist, including when a collection is supplied directly', async () => {
    const fetch = mockFetch(() => { throw new Error('Unexpected request') })
    for (const host of ['localhost', '169.254.169.254', 'evil.com', 'foo.fandom.com.evil.com', 'bg3.wiki:443', 'foo.bar.wiki.gg', 'eldenring.fandom.com\n']) {
      expect(resolveAllowedWikiApi(host)).toBeNull()
    }
    expect(resolveAllowedWikiApi('eldenring.fandom.com')).toMatchObject({ apiUrl: 'https://eldenring.fandom.com/api.php' })
    expect(resolveAllowedWikiApi('terraria.wiki.gg')).toMatchObject({ apiUrl: 'https://terraria.wiki.gg/api.php' })
    expect(resolveAllowedWikiApi('bg3.wiki')).toMatchObject({ apiUrl: 'https://bg3.wiki/w/api.php' })
    await expect(gameWorlds.fetchItems('wiki:evil.com:Characters')).rejects.toThrow('Wiki host is not supported')
    for (const query of ['https://bg3.wiki:443/wiki/Companions', 'https://bg3.wiki@evil.com/', 'http://bg3.wiki', 'https://169.254.169.254/']) {
      expect(await gameWorlds.searchCollections(query)).toEqual([])
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('offers categories instantly and accepts aliases and category labels without credentials', async () => {
    const fetch = mockFetch(() => { throw new Error('Unexpected preset search request') })
    expect(new Set((await gameWorlds.searchCollections('')).map(({ subtitle }) => subtitle)).size).toBe(22)
    expect((await gameWorlds.searchCollections('BG3')).map(({ id }) => id)).toEqual([
      'wiki:bg3.wiki:Companions', 'wiki:bg3.wiki:Characters',
    ])
    expect(await gameWorlds.searchCollections('agents')).toMatchObject([{ id: 'wiki:valorant.fandom.com:Agents' }])
    expect((await gameWorlds.searchCollections('silksong')).map(({ id }) => id)).toEqual([
      'wiki:hollowknight.wiki:Bosses_(Silksong)',
      'wiki:hollowknight.wiki:Characters_(Silksong)',
      'wiki:hollowknight.wiki:Enemies_(Silksong)',
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('paginates category members, filters indexes and subpages, and keeps safe thumbnails', async () => {
    const fetch = mockFetch((url, init) => {
      expect(init?.redirect).toBe('error')
      expect(url.hostname).toBe('eldenring.fandom.com')
      expect(url.searchParams.get('gcmtitle')).toBe('Category:Bosses')
      expect(url.searchParams.get('gcmlimit')).toBe('50')
      if (url.searchParams.get('gcmcontinue')) {
        expect(url.searchParams.get('continue')).toBe('gcmcontinue||')
        expect(url.searchParams.get('gcmcontinue')).toBe('page|2')
        return Response.json({ query: pages(
          page(7, 'Astel', { fullurl: 'javascript:alert(1)', thumbnail: { source: 'javascript:alert(1)' } }),
          page(6, 'Margit'),
        ) })
      }
      return Response.json({
        continue: { continue: 'gcmcontinue||', gcmcontinue: 'page|2' },
        query: pages(
          page(1, 'Bosses'),
          page(2, 'Margit/Gallery'),
          page(3, 'List of enemies'),
          page(4, 'File:Portrait', { ns: 6 }),
          page(5, 'Margit/Quotes'),
          page(6, 'Margit', {
            description: 'Boss in Stormveil Castle',
            fullurl: 'https://eldenring.fandom.com/wiki/Margit',
            thumbnail: { source: 'https://static.wikia.nocookie.net/margit.png' },
          }),
        ),
      })
    })
    const entries = await gameWorlds.fetchItems('wiki:eldenring.fandom.com:Bosses')
    expect(entries.map(({ title }) => title)).toEqual(['Astel', 'Margit'])
    expect(entries[0]).toMatchObject({ mediaType: 'none', mediaUrl: null, imageUrl: null })
    expect(entries[1]).toMatchObject({
      subtitle: 'Elden Ring · Bosses · Boss in Stormveil Castle',
      tags: ['Elden Ring', 'Bosses'],
      imageUrl: 'https://static.wikia.nocookie.net/margit.png',
      mediaType: 'link', mediaUrl: 'https://eldenring.fandom.com/wiki/Margit',
      sourceProvider: 'game-worlds', sourceExternalId: 'eldenring.fandom.com:6',
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('caps wiki pagination at three batches', async () => {
    let batch = 0
    const fetch = mockFetch((url) => {
      expect(url.searchParams.get('gcmcontinue')).toBe(batch ? String(batch) : null)
      batch++
      return Response.json({
        continue: { gcmcontinue: String(batch) },
        query: pages(page(batch, `Companion ${batch}`)),
      })
    })
    expect(await gameWorlds.fetchItems('wiki:bg3.wiki:Companions', { limit: '120' })).toHaveLength(3)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('combines the Stardew Valley NPC categories for the Villagers preset', async () => {
    const fetch = mockFetch((url) => {
      expect(url.pathname).toBe('/mediawiki/api.php')
      const category = url.searchParams.get('gcmtitle')
      if (category === 'Category:Villagers') return Response.json({ batchcomplete: '' })
      if (category === 'Category:NPCs') {
        return Response.json({ query: pages(page(1, 'Villagers'), page(2, 'Linus')) })
      }
      expect(category).toBe('Category:Marriage_candidates')
      return Response.json({ query: pages(page(3, 'Abigail')) })
    })
    expect((await gameWorlds.fetchItems('wiki:stardewvalleywiki.com:Villagers')).map(({ title }) => title))
      .toEqual(['Abigail', 'Linus'])
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('resolves preset aliases to the wiki’s current category title', async () => {
    mockFetch((url) => {
      expect(url.searchParams.get('gcmtitle')).toBe('Category:Dark_Souls:_Bosses')
      return Response.json({ query: pages(page(1, 'Bell Gargoyles')) })
    })
    expect(await gameWorlds.fetchItems('wiki:darksouls.fandom.com:Dark_Souls_Bosses')).toMatchObject([
      { title: 'Bell Gargoyles', tags: ['Dark Souls', 'Dark Souls Bosses'] },
    ])
  })

  it('resolves multi-game presets sharing a wiki host to the right label and category title', async () => {
    mockFetch((url) => {
      expect(url.origin + url.pathname).toBe('https://hollowknight.wiki/mw/api.php')
      expect(url.searchParams.get('gcmtitle')).toBe('Category:NPCs_(Silksong)')
      return Response.json({ query: pages(page(1, 'Shakra')) })
    })
    expect(await gameWorlds.fetchItems('wiki:hollowknight.wiki:Characters_(Silksong)')).toMatchObject([
      { title: 'Shakra', tags: ['Hollow Knight: Silksong', 'Characters (Silksong)'] },
    ])
  })

  it('discovers and counts existing categories for a pasted wiki URL', async () => {
    const fetch = mockFetch((url) => {
      expect(url.origin + url.pathname).toBe('https://celeste.wiki.gg/api.php')
      if (url.searchParams.get('list') === 'allcategories') {
        expect(url.searchParams.get('aclimit')).toBe('15')
        expect(url.searchParams.get('acmin')).toBe('3')
        return Response.json({ query: { allcategories: [
          { '*': 'Chapters', pages: 9, size: 12 },
          { '*': 'Only subcategories', pages: 0, size: 4 },
          { '*': 'Épilogues' },
        ] } })
      }
      expect(url.searchParams.get('titles')).toContain('Category:Épilogues')
      return Response.json({ query: pages(
        page(1, 'Category:Characters', { ns: 14, categoryinfo: { pages: 8, size: 9 } }),
        page(2, 'Category:Épilogues', { ns: 14, categoryinfo: { pages: 3 } }),
        page(-1, 'Category:Weapons', { ns: 14, missing: '' }),
      ) })
    })

    expect(await gameWorlds.searchCollections('https://celeste.wiki.gg/wiki/Celeste')).toMatchObject([
      { id: 'wiki:celeste.wiki.gg:Characters', itemCountHint: 8 },
      { id: 'wiki:celeste.wiki.gg:%C3%89pilogues', itemCountHint: 3 },
      { id: 'wiki:celeste.wiki.gg:Chapters', itemCountHint: 9 },
    ])
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('tries both allowed wiki networks for an unlisted game', async () => {
    const fetch = mockFetch((url) => {
      expect(url.searchParams.get('prop')).toBe('categoryinfo')
      if (url.hostname === 'sekiro.wiki.gg') return new Response(null, { status: 404 })
      expect(url.hostname).toBe('sekiro.fandom.com')
      return Response.json({ query: pages(page(1, 'Category:Bosses', { ns: 14, categoryinfo: { pages: 25 } })) })
    })
    expect(await gameWorlds.searchCollections('Sekiro')).toMatchObject([
      { id: 'wiki:sekiro.fandom.com:Bosses', itemCountHint: 25 },
    ])
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('reports an unavailable API when a pasted wiki requires authorization', async () => {
    mockFetch(() => new Response(null, { status: 401 }))
    await expect(gameWorlds.searchCollections('private-test.wiki.gg'))
      .rejects.toMatchObject({ status: 502, message: 'This wiki’s public API is unavailable' })
  })

  it('searches across the full wiki category when itemQuery is provided', async () => {
    const queries: string[] = []
    mockFetch((url) => {
      expect(url.hostname).toBe('wutheringwaves.fandom.com')
      expect(url.searchParams.get('generator')).toBe('search')
      const gsr = url.searchParams.get('gsrsearch') ?? ''
      queries.push(gsr)
      if (gsr.startsWith('incategory:')) {
        return Response.json({
          query: pages(
            page(701, 'Yinlin', {
              index: 1,
              description: '5-star Electro Resonator',
              thumbnail: { source: 'https://static.wikia.nocookie.net/wuwa/yinlin.png' },
              fullurl: 'https://wutheringwaves.fandom.com/wiki/Yinlin',
            }),
            page(702, 'Yinlin/Gallery', { index: 2 }),
          ),
        })
      }
      return Response.json({
        query: pages(
          page(701, 'Yinlin', { index: 1 }),
          page(703, 'Yinlin Companion Story', { index: 2 }),
        ),
      })
    })

    const results = await gameWorlds.fetchItems(
      'wiki:wutheringwaves.fandom.com:Characters',
      { limit: '40' },
      'Yinlin',
    )
    expect(queries[0]).toBe('incategory:"Characters" Yinlin')
    expect(results.map((r) => r.title)).toEqual(['Yinlin', 'Yinlin Companion Story'])
    expect(results[0]).toMatchObject({
      title: 'Yinlin',
      imageUrl: 'https://static.wikia.nocookie.net/wuwa/yinlin.png',
      sourceExternalId: 'wutheringwaves.fandom.com:701',
    })
  })
})

describe('optional IGDB integration', () => {
  it('adds games, franchises, collections and character portraits, reusing the token until 60 seconds before expiry', async () => {
    vi.stubEnv('IGDB_CLIENT_ID', 'games-test-client')
    vi.stubEnv('IGDB_CLIENT_SECRET', 'games-test-secret')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'))
    let tokenRequests = 0
    const fetch = mockFetch((url, init) => {
      expect(init?.method).toBe('POST')
      expect(init?.signal).toBeDefined()
      if (url.hostname === 'id.twitch.tv') {
        expect(Object.fromEntries(url.searchParams)).toEqual({
          client_id: 'games-test-client', client_secret: 'games-test-secret', grant_type: 'client_credentials',
        })
        return Response.json({ access_token: `test-token-${++tokenRequests}`, expires_in: 120 })
      }
      expect(url.hostname).toBe('api.igdb.com')
      expect(init?.headers).toMatchObject({ 'Client-ID': 'games-test-client', Authorization: `Bearer test-token-${tokenRequests}` })
      const body = String(init?.body)
      if (url.pathname === '/v4/franchises') {
        expect(body).toContain('where name ~ *"Elden Ring"*')
        return Response.json([{ id: 2, name: 'Elden Ring Franchise' }])
      }
      if (url.pathname === '/v4/collections') return Response.json([{ id: 3, name: 'Elden Ring Collection' }])
      if (url.pathname === '/v4/characters') {
        if (body.startsWith('fields games;')) {
          expect(body).toContain('where games = (1245620,999999); limit 500;')
          return Response.json([
            { id: 4, games: [1245620] },
            { id: 5, games: [1245620] },
          ])
        }
        expect(body).toContain('where games = (1245620); limit 80;')
        return Response.json([{ id: 4, name: 'Melina', mug_shot: { image_id: 'portrait' }, games: [{ name: 'Elden Ring' }] }])
      }
      expect(url.pathname).toBe('/v4/games')
      if (body.startsWith('fields name, cover.image_id;')) {
        return Response.json([
          { id: 1245620, name: 'Elden Ring', cover: { image_id: 'cover' } },
          { id: 999999, name: 'Elden Ring DLC (No Characters)', cover: { image_id: 'dlc' } },
        ])
      }
      return Response.json([{
        id: 1245620, name: 'Elden Ring', cover: { image_id: 'cover' },
        first_release_date: 1645747200, genres: [{ name: 'Role-playing (RPG)' }], url: 'https://www.igdb.com/games/elden-ring',
      }])
    })

    expect((await games.searchCollections('Elden Ring')).map(({ id }) => id)).toEqual([
      'igdb-search:Elden Ring', 'igdb-franchise:2', 'igdb-collection:3', 'preset:soulsborne', 'steam:Elden Ring', 'wiki-games:Elden Ring',
    ])
    for (const id of ['igdb-search:Elden Ring', 'igdb-franchise:2', 'igdb-collection:3']) {
      expect(await games.fetchItems(id)).toMatchObject([{
        title: 'Elden Ring', subtitle: '2022', tags: ['Role-playing (RPG)'],
        imageUrl: 'https://images.igdb.com/igdb/image/upload/t_cover_big/cover.jpg',
        mediaUrl: 'https://www.igdb.com/games/elden-ring', mediaType: 'link',
        sourceProvider: 'games', sourceExternalId: 'igdb:1245620',
      }])
    }
    const gameQueries = fetch.mock.calls.filter(([url]) => url.endsWith('/v4/games'))
    expect(gameQueries.map(([, init]) => init?.body)).toEqual([
      expect.stringContaining('search "Elden Ring";'),
      expect.stringContaining('where franchise = 2 | franchises = (2);'),
      expect.stringContaining('where collections = (3);'),
    ])
    const eldenWorlds = await gameWorlds.searchCollections('Elden Ring')
    expect(eldenWorlds.at(-1)).toMatchObject({
      id: 'igdb-chars:1245620', title: 'Elden Ring · Characters', itemCountHint: 2,
    })
    expect(eldenWorlds.some((entry) => entry.id === 'igdb-chars:999999')).toBe(false)
    expect(tokenRequests).toBe(1)
    vi.setSystemTime(new Date('2025-01-01T00:01:00Z'))
    expect(await gameWorlds.fetchItems('igdb-chars:1245620', { limit: '80' })).toMatchObject([{
      title: 'Melina', tags: ['Elden Ring'],
      imageUrl: 'https://images.igdb.com/igdb/image/upload/t_cover_big/portrait.jpg',
      sourceProvider: 'game-worlds', sourceExternalId: 'igdb:4',
    }])
    expect(tokenRequests).toBe(2)
  })

  it('keeps public search available during an IGDB authentication failure', async () => {
    vi.stubEnv('IGDB_CLIENT_ID', 'unavailable-client')
    vi.stubEnv('IGDB_CLIENT_SECRET', 'unavailable-secret')
    mockFetch(() => new Response(null, { status: 503 }))
    expect((await games.searchCollections('Zelda')).map(({ id }) => id)).toContain('steam:Zelda')
    expect((await gameWorlds.searchCollections('Zelda')).map(({ id }) => id)).toContain('wiki:zelda.fandom.com:Characters')
  })
})
