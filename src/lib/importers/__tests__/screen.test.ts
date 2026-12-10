import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { categoryLabels } from '../../ui-model'
import { createListSchema, listQuerySchema } from '../../validation'
import type { ImporterPlugin } from '../types'

let moviesTv: ImporterPlugin
let screenCharacters: ImporterPlugin

beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv('TMDB_API_KEY', '')
  vi.stubEnv('TMDB_READ_ACCESS_TOKEN', '')
  moviesTv = (await import('../screen')).moviesTv
  screenCharacters = (await import('../screen-characters')).screenCharacters
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function mockFetch(handler: (url: URL, init?: RequestInit) => unknown) {
  const mocked = vi.fn(async (url: string, init?: RequestInit) => Response.json(handler(new URL(url), init)))
  vi.stubGlobal('fetch', mocked)
  return mocked
}

function wikiResponse(...entries: Array<{ pageid: number; title: string; ns?: number; description?: string }>) {
  return { query: { pages: Object.fromEntries(entries.map((entry) => [entry.pageid, { ns: 0, ...entry }])) } }
}

const show = {
  id: 169,
  name: 'Breaking Bad',
  premiered: '2008-01-20',
  network: { name: 'AMC' },
  rating: { average: 9.2 },
  genres: ['Drama', 'Crime', 'Thriller', 'Mystery'],
  image: { original: 'https://static.tvmaze.com/show.jpg', medium: 'https://static.tvmaze.com/show-medium.jpg' },
  url: 'https://www.tvmaze.com/shows/169/breaking-bad',
}

describe('Movies & TV Shows importer', () => {
  it('immediately returns all eight built-ins and filters them by media and keyword without fetching', async () => {
    const fetch = mockFetch(() => { throw new Error('Unexpected public search request') })
    expect((await moviesTv.searchCollections('')).map(({ id }) => id)).toEqual([
      'preset:studio-ghibli', 'preset:pixar', 'preset:mcu', 'preset:star-wars',
      'preset:harry-potter', 'preset:lotr', 'preset:nolan', 'preset:top-tv',
    ])
    expect(await moviesTv.searchCollections('', { media: 'MOVIE' })).toHaveLength(7)
    expect((await moviesTv.searchCollections('', { media: 'TV' })).map(({ id }) => id)).toEqual(['preset:top-tv'])
    expect((await moviesTv.searchCollections(' Ghibli ', { media: 'ALL' })).map(({ id }) => id)).toEqual([
      'tvmaze-shows:Ghibli', 'itunes-movies:Ghibli', 'wiki-screen:Ghibli', 'preset:studio-ghibli',
    ])
    expect((await moviesTv.searchCollections('Ghibli', { media: 'MOVIE' })).map(({ id }) => id)).toEqual([
      'itunes-movies:Ghibli', 'wiki-screen:Ghibli', 'preset:studio-ghibli',
    ])
    expect((await moviesTv.searchCollections('Ghibli', { media: 'TV' })).map(({ id }) => id)).toEqual([
      'tvmaze-shows:Ghibli', 'wiki-screen:Ghibli',
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('maps TVmaze show search results to rankable titles', async () => {
    mockFetch((url) => {
      expect(url.href).toBe('https://api.tvmaze.com/search/shows?q=Breaking%20Bad')
      return [{ show }, { show: { id: 4, name: 'Other Show', webChannel: { name: 'Netflix' } } }]
    })
    expect(await moviesTv.fetchItems('tvmaze-shows:Breaking Bad')).toEqual([
      {
        title: 'Breaking Bad', subtitle: '2008 · AMC · ★ 9.2', tags: ['TV Show', 'Drama', 'Crime', 'Thriller'],
        imageUrl: show.image.original, mediaType: 'link', mediaUrl: show.url,
        sourceProvider: 'movies-tv', sourceExternalId: 'tvmaze-show:169',
      },
      expect.objectContaining({ subtitle: 'Netflix', imageUrl: null }),
    ])
  })

  it('ranks the TVmaze index by rating and excludes unrated shows', async () => {
    mockFetch((url) => {
      expect(url.href).toBe('https://api.tvmaze.com/shows?page=0')
      return [
        { id: 1, name: 'Lower rated', rating: { average: 7 } },
        { id: 2, name: 'Unrated', rating: { average: null } },
        show,
      ]
    })
    expect((await moviesTv.fetchItems('preset:top-tv')).map(({ title }) => title)).toEqual(['Breaking Bad', 'Lower rated'])
  })

  it('caps iTunes search at 50 and upscales movie artwork', async () => {
    mockFetch((url) => {
      expect(url.origin + url.pathname).toBe('https://itunes.apple.com/search')
      expect(Object.fromEntries(url.searchParams)).toEqual({ term: 'Spirited Away', media: 'movie', entity: 'movie', limit: '50' })
      return { results: [{
        trackId: 7, trackName: 'Spirited Away', artistName: 'Hayao Miyazaki', releaseDate: '2001-07-20',
        primaryGenreName: 'Animation', artworkUrl100: 'https://is1-ssl.mzstatic.com/image/100x100bb.jpg',
        trackViewUrl: 'https://itunes.apple.com/movie/id7',
      }] }
    })
    expect(await moviesTv.fetchItems('itunes-movies:Spirited Away', { limit: '75' })).toEqual([{
      title: 'Spirited Away', subtitle: 'Hayao Miyazaki · 2001 · Animation', tags: ['Movie', 'Animation'],
      imageUrl: 'https://is1-ssl.mzstatic.com/image/600x600bb.jpg', mediaType: 'link',
      mediaUrl: 'https://itunes.apple.com/movie/id7', sourceProvider: 'movies-tv', sourceExternalId: 'itunes-movie:7',
    }])
  })

  it('maps a film category and excludes list, franchise, disambiguation and non-mainspace pages', async () => {
    mockFetch((url, init) => {
      expect(url.origin + url.pathname).toBe('https://en.wikipedia.org/w/api.php')
      expect(url.searchParams.get('gcmtitle')).toBe('Category:Studio_Ghibli_films')
      expect(init?.redirect).toBe('error')
      const film = {
        pageid: 5, title: 'Spirited Away', description: '2001 animated film',
        thumbnail: { source: 'https://upload.wikimedia.org/poster.jpg' },
        fullurl: 'https://en.wikipedia.org/wiki/Spirited_Away',
      }
      return wikiResponse(film, { pageid: 4, title: 'List of Ghibli films' }, { pageid: 3, title: 'A (disambiguation)' },
        { pageid: 2, title: 'Ghibli Franchise', description: 'Film franchise' }, { pageid: 1, title: 'Category:Ghibli', ns: 14 })
    })
    expect(await moviesTv.fetchItems('preset:studio-ghibli')).toEqual([{
      title: 'Spirited Away', subtitle: '2001 animated film', tags: ['Movie', 'Wikipedia'],
      imageUrl: 'https://upload.wikimedia.org/poster.jpg', mediaType: 'link',
      mediaUrl: 'https://en.wikipedia.org/wiki/Spirited_Away', sourceProvider: 'movies-tv', sourceExternalId: 'wikipedia:5',
    }])
  })

  it('falls back to the Harry Potter category and classifies film and TV search results', async () => {
    const fetch = mockFetch((url) => {
      if (url.searchParams.get('gcmtitle') === 'Category:Wizarding_World_films') return wikiResponse()
      if (url.searchParams.get('gcmtitle') === 'Category:Harry_Potter_films') {
        return wikiResponse({ pageid: 1, title: 'Harry Potter and the Chamber of Secrets' })
      }
      expect(url.searchParams.get('generator')).toBe('search')
      expect(url.searchParams.get('gsrsearch')).toContain('Fargo')
      return wikiResponse(
        { pageid: 2, title: 'Fargo (1996 film)' },
        { pageid: 3, title: 'Fargo (TV series)' },
        { pageid: 4, title: 'Fargo, North Dakota', description: 'City in North Dakota' },
      )
    })
    expect(await moviesTv.fetchItems('preset:harry-potter')).toEqual([
      expect.objectContaining({ title: 'Harry Potter and the Chamber of Secrets', tags: ['Movie', 'Wikipedia'] }),
    ])
    expect((await moviesTv.fetchItems('wiki-screen:Fargo')).map(({ tags }) => tags[0])).toEqual(['Movie', 'TV Show'])
    expect((await moviesTv.fetchItems('wiki-screen:Fargo', { media: 'TV' })).map(({ title }) => title)).toEqual(['Fargo (TV series)'])
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('prepends TMDB movie, TV and collection matches and fetches titles with Bearer authentication', async () => {
    vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'read-token')
    vi.stubEnv('TMDB_API_KEY', 'unused-key')
    const movie = { id: 1, title: 'Fargo', release_date: '1996-04-05', poster_path: '/fargo.jpg', vote_average: 8.1 }
    const tv = { id: 2, name: 'Fargo', first_air_date: '2014-04-15', poster_path: '/fargo-tv.jpg', vote_average: 8.9 }
    const fetch = mockFetch((url, init) => {
      expect(url.origin).toBe('https://api.themoviedb.org')
      expect(url.searchParams.has('api_key')).toBe(false)
      expect(init?.redirect).toBe('error')
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer read-token')
      expect(new Headers(init?.headers).get('Accept')).toBe('application/json')
      if (url.pathname === '/3/collection/34') return { parts: [movie] }
      expect(url.searchParams.get('query')).toBe('Fargo')
      switch (url.pathname) {
        case '/3/search/movie': return { results: [movie] }
        case '/3/search/tv': return { results: [tv] }
        case '/3/search/collection': return { results: [{ id: 34, name: 'Fargo Collection', poster_path: '/collection.jpg' }] }
        default: throw new Error(`Unexpected endpoint ${url.pathname}`)
      }
    })
    const collections = await moviesTv.searchCollections('Fargo', { media: 'ALL' })
    expect(collections.map(({ id }) => id)).toEqual([
      'tmdb-movies:Fargo', 'tmdb-tv:Fargo', 'tmdb-collection:34', 'tvmaze-shows:Fargo', 'itunes-movies:Fargo', 'wiki-screen:Fargo',
    ])
    expect(collections[2]).toMatchObject({ title: 'Fargo Collection', imageUrl: 'https://image.tmdb.org/t/p/w500/collection.jpg' })
    expect((await moviesTv.searchCollections('Fargo', { media: 'TV' })).map(({ id }) => id)).toEqual([
      'tmdb-tv:Fargo', 'tvmaze-shows:Fargo', 'wiki-screen:Fargo',
    ])
    const movies = await moviesTv.fetchItems('tmdb-movies:Fargo')
    expect(movies).toEqual([expect.objectContaining({
      title: 'Fargo', subtitle: '1996 · ★ 8.1', imageUrl: 'https://image.tmdb.org/t/p/w500/fargo.jpg',
      tags: ['Movie', 'TMDB'], mediaUrl: 'https://www.themoviedb.org/movie/1', sourceProvider: 'movies-tv',
    })])
    expect(await moviesTv.fetchItems('tmdb-collection:34')).toEqual(movies)
    expect(await moviesTv.fetchItems('tmdb-tv:Fargo')).toEqual([expect.objectContaining({
      subtitle: '2014 · ★ 8.9', tags: ['TV Show', 'TMDB'], mediaUrl: 'https://www.themoviedb.org/tv/2',
    })])
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('adds top-rated TMDB presets with an API key and follows pagination to the selected limit', async () => {
    vi.stubEnv('TMDB_API_KEY', 'v3-key')
    const fetch = mockFetch((url, init) => {
      expect(url.searchParams.get('api_key')).toBe('v3-key')
      expect(new Headers(init?.headers).has('Authorization')).toBe(false)
      expect(url.pathname).toBe('/3/movie/top_rated')
      const offset = url.searchParams.get('page') === '2' ? 20 : 0
      return { total_pages: 2, results: Array.from({ length: 20 }, (_, i) => ({ id: i + offset + 1, title: `Film ${i + offset + 1}` })) }
    })
    expect((await moviesTv.searchCollections('')).map(({ id }) => id).slice(-2)).toEqual(['tmdb-top:movies', 'tmdb-top:tv'])
    expect((await moviesTv.searchCollections('', { media: 'TV' })).map(({ id }) => id)).toEqual(['preset:top-tv', 'tmdb-top:tv'])
    expect(fetch).not.toHaveBeenCalled()
    const items = await moviesTv.fetchItems('tmdb-top:movies')
    expect(items).toHaveLength(25)
    expect(items[24].title).toBe('Film 25')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('Movie & TV Characters importer', () => {
  it('immediately returns 12 shows and seven franchise wikis, and offers only shows for Episodes', async () => {
    const fetch = mockFetch(() => { throw new Error('Unexpected public search request') })
    const all = await screenCharacters.searchCollections('')
    expect(all).toHaveLength(19)
    expect(all).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'tvmaze-show:55138', title: 'Arcane' }),
      expect.objectContaining({ id: 'tvmaze-show:23470', title: 'Succession' }),
      expect.objectContaining({ id: 'wiki:starwars.fandom.com:Characters' }),
    ]))
    const episodes = await screenCharacters.searchCollections('', { kind: 'EPISODES' })
    expect(episodes).toHaveLength(12)
    expect(episodes.every(({ id }) => id.startsWith('tvmaze-show:'))).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('finds a live TVmaze show, deduplicates cast and matches character or actor queries', async () => {
    const fetch = mockFetch((url) => {
      expect(url.origin).toBe('https://api.tvmaze.com')
      switch (url.pathname) {
        case '/search/shows':
          expect(url.searchParams.get('q')).toBe('Breaking Bad')
          return [{ show }]
        case '/shows/169': return show
        case '/shows/169/cast': {
          const walt = {
            character: { id: 1, name: 'Walter White', image: { original: 'https://static.tvmaze.com/walt.jpg' }, url: 'https://www.tvmaze.com/characters/1' },
            person: { name: 'Bryan Cranston', image: { original: 'https://static.tvmaze.com/bryan.jpg' } },
          }
          return [walt, walt, {
            character: { id: 2, name: 'Jesse Pinkman', image: null },
            person: { name: 'Aaron Paul', image: { medium: 'https://static.tvmaze.com/aaron.jpg' } }, voice: true,
          }]
        }
        default: throw new Error(`Unexpected endpoint ${url.pathname}`)
      }
    })
    const [collection, ...others] = await screenCharacters.searchCollections('Breaking Bad')
    expect(others).toEqual([])
    expect(collection).toEqual({ id: 'tvmaze-show:169', title: 'Breaking Bad', subtitle: '2008 · TVmaze cast', imageUrl: show.image.original })
    const items = await screenCharacters.fetchItems(collection.id)
    expect(items).toEqual([
      {
        title: 'Walter White', subtitle: 'Breaking Bad · Played by Bryan Cranston', tags: ['Breaking Bad', 'Character'],
        imageUrl: 'https://static.tvmaze.com/walt.jpg', mediaType: 'link', mediaUrl: 'https://www.tvmaze.com/characters/1',
        sourceProvider: 'screen-characters', sourceExternalId: 'tvmaze-char:169:1',
      },
      expect.objectContaining({ title: 'Jesse Pinkman', imageUrl: 'https://static.tvmaze.com/aaron.jpg', mediaUrl: show.url, tags: ['Breaking Bad', 'Character', 'Voice'] }),
    ])
    expect(await screenCharacters.fetchItems(collection.id, {}, ' AARON ')).toEqual([items[1]])
    expect(await screenCharacters.fetchItems(collection.id, {}, 'walter')).toEqual([items[0]])
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('imports numbered TVmaze episodes and filters by season, code or episode name', async () => {
    const fetch = mockFetch((url) => {
      if (url.pathname === '/shows/169') return show
      expect(url.pathname).toBe('/shows/169/episodes')
      return [
        { id: 10, season: 1, number: 1, name: 'Pilot', airdate: '2008-01-20', rating: { average: 8 },
          image: { original: 'https://static.tvmaze.com/pilot.jpg' }, url: 'https://www.tvmaze.com/episodes/10' },
        { id: 11, season: 2, number: null, name: 'Special' },
      ]
    })
    const filters = { kind: 'EPISODES' }
    const items = await screenCharacters.fetchItems('tvmaze-show:169', filters)
    expect(items).toEqual([
      {
        title: 'S01E01 · Pilot', subtitle: 'Breaking Bad · 2008-01-20 · ★ 8', tags: ['Breaking Bad', 'Season 1'],
        imageUrl: 'https://static.tvmaze.com/pilot.jpg', mediaType: 'link', mediaUrl: 'https://www.tvmaze.com/episodes/10',
        sourceProvider: 'screen-characters', sourceExternalId: 'tvmaze-ep:10',
      },
      expect.objectContaining({ title: 'S02E00 · Special', imageUrl: show.image.medium }),
    ])
    expect(await screenCharacters.fetchItems('tvmaze-show:169', filters, 's01e01')).toEqual([items[0]])
    expect(await screenCharacters.fetchItems('tvmaze-show:169', filters, 'Season 2')).toEqual([items[1]])
    await expect(screenCharacters.fetchItems('wiki:starwars.fandom.com:Characters', filters)).rejects.toThrow('Select a TVmaze show')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('only allows approved Fandom hostnames and validates decoded category inputs before fetching', async () => {
    const fetch = mockFetch(() => { throw new Error('Unexpected upstream request') })
    for (const host of ['fandom.com', 'dc.fandom.com.example.org', '127.0.0.1', 'terraria.wiki.gg', 'wiki.dc.fandom.com']) {
      await expect(screenCharacters.fetchItems(`wiki:${host}:Characters`)).rejects.toThrow('Wiki host is not supported')
    }
    for (const category of ['%0aCharacters', 'Characters%7cOther', '%xx']) {
      await expect(screenCharacters.fetchItems(`wiki:dc.fandom.com:${category}`)).rejects.toThrow('Invalid wiki category')
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses Fandom category fallback and runs scoped item search with a deduplicated broader fallback', async () => {
    const luke = {
      pageid: 11, title: 'Luke Skywalker', description: 'Jedi Master',
      thumbnail: { source: 'https://static.wikia.nocookie.net/luke.jpg' },
      fullurl: 'https://starwars.fandom.com/wiki/Luke_Skywalker',
    }
    const fetch = mockFetch((url, init) => {
      expect(url.origin + url.pathname).toBe('https://starwars.fandom.com/api.php')
      expect(init?.redirect).toBe('error')
      if (url.searchParams.get('gcmtitle') === 'Category:Characters') return wikiResponse()
      if (url.searchParams.get('gcmtitle') === 'Category:Individuals') return wikiResponse(luke)
      const search = url.searchParams.get('gsrsearch')
      if (search === 'incategory:"Characters" Luke') {
        return wikiResponse(luke, { pageid: 12, title: 'Luke Skywalker/Gallery' })
      }
      expect(search).toBe('Luke')
      return wikiResponse(luke, { pageid: 13, title: 'Luke Skywalker (Legends)' })
    })
    const id = 'wiki:starwars.fandom.com:Characters'
    const results = await screenCharacters.fetchItems(id)
    expect(results).toEqual([{
      title: 'Luke Skywalker', subtitle: 'Star Wars · Jedi Master', tags: ['Star Wars', 'Character'],
      imageUrl: luke.thumbnail.source, mediaType: 'link', mediaUrl: luke.fullurl,
      sourceProvider: 'screen-characters', sourceExternalId: 'starwars.fandom.com:11',
    }])
    expect(await screenCharacters.fetchItems(id, {}, ' "Luke" ')).toEqual([
      results[0], expect.objectContaining({ title: 'Luke Skywalker (Legends)' }),
    ])
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('adds only movie and TV results from TMDB and maps movie credits and multiple TV roles', async () => {
    vi.stubEnv('TMDB_API_KEY', 'v3-key')
    const movie = { id: 1, title: 'Fargo', release_date: '1996-04-05' }
    const tv = { id: 2, name: 'Fargo', first_air_date: '2014-04-15', poster_path: '/tv.jpg' }
    const fetch = mockFetch((url) => {
      if (url.origin === 'https://api.tvmaze.com') {
        expect(url.pathname).toBe('/search/shows')
        return []
      }
      expect(url.searchParams.get('api_key')).toBe('v3-key')
      switch (url.pathname) {
        case '/3/search/multi': return { results: [
          { ...movie, media_type: 'movie' }, { ...tv, media_type: 'tv' }, { id: 3, name: 'Fargo Actor', media_type: 'person' },
        ] }
        case '/3/movie/1': return movie
        case '/3/tv/2': return tv
        case '/3/movie/1/credits': return { cast: [
          { id: 3, name: 'Frances McDormand', character: 'Marge Gunderson', credit_id: 'marge', profile_path: '/frances.jpg' },
          { id: 4, name: 'Unknown', character: '' },
        ] }
        case '/3/tv/2/aggregate_credits': return { cast: [
          { id: 5, name: 'Actor Name', roles: [{ character: 'Role One', credit_id: 'one' }, { character: 'Role Two', credit_id: 'two' }] },
        ] }
        default: throw new Error(`Unexpected endpoint ${url.pathname}`)
      }
    })
    expect(await screenCharacters.searchCollections('Fargo')).toEqual([
      expect.objectContaining({ id: 'tmdb-movie-cast:1', title: 'Fargo', subtitle: '1996 · Movie · TMDB cast' }),
      expect.objectContaining({ id: 'tmdb-tv-cast:2', title: 'Fargo', imageUrl: 'https://image.tmdb.org/t/p/w500/tv.jpg' }),
    ])
    expect(await screenCharacters.fetchItems('tmdb-movie-cast:1')).toEqual([{
      title: 'Marge Gunderson', subtitle: 'Fargo · Played by Frances McDormand', tags: ['Fargo', 'Character'],
      imageUrl: 'https://image.tmdb.org/t/p/w500/frances.jpg', mediaType: 'link', mediaUrl: 'https://www.themoviedb.org/person/3',
      sourceProvider: 'screen-characters', sourceExternalId: 'tmdb-movie-char:1:marge',
    }])
    const roles = await screenCharacters.fetchItems('tmdb-tv-cast:2')
    expect(roles.map(({ title }) => title)).toEqual(['Role One', 'Role Two'])
    expect(await screenCharacters.fetchItems('tmdb-tv-cast:2', {}, ' two ')).toEqual([roles[1]])
    expect(await screenCharacters.searchCollections('Fargo', { kind: 'EPISODES' })).toEqual([])
    expect(fetch).toHaveBeenCalledTimes(6)
  })
})

it('registers both importers and accepts and labels the TV Shows category', async () => {
  const { importers } = await import('..')
  expect(importers.map(({ id }) => id)).toEqual([
    'anilist', 'anilist-themes', 'anilist-user', 'games', 'game-worlds', 'movies-tv', 'screen-characters', 'deezer', 'itunes', 'pokeapi',
  ])
  expect(createListSchema.parse({ title: 'Best TV Shows', category: 'tv', items: [{ title: 'Fargo' }, { title: 'Breaking Bad' }] }).category).toBe('tv')
  expect(listQuerySchema.parse({ category: 'tv' }).category).toBe('tv')
  expect(categoryLabels.tv).toBe('TV Shows')
})
