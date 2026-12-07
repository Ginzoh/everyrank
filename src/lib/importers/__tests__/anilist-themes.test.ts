import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAnimeThemesCache, fetchThemesForAnimes } from '../animethemes'
import { anilistUser } from '../anilist'

describe('AnisongDB batch & fallback importer', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    clearAnimeThemesCache()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('fetches, filters, and sorts OP/ED themes with playable MP3 audio and AniList cover art', async () => {
    const payload = JSON.stringify([
      {
        annSongId: 200,
        linked_ids: { anilist: 16498, myanimelist: 16498 },
        songType: 'Ending 1',
        songName: 'Utsukushiki Zankoku na Sekai',
        songArtist: 'Yoko Hikasa',
        isDub: false,
        isRebroadcast: false,
        audio: 'aot-ed1.mp3',
      },
      {
        annSongId: 102,
        linked_ids: { anilist: 16498, myanimelist: 16498 },
        songType: 'Opening 2',
        songName: 'Jiyuu no Tsubasa',
        songArtist: 'Linked Horizon',
        isDub: false,
        isRebroadcast: false,
        audio: 'aot-op2.mp3',
      },
      {
        annSongId: 101,
        linked_ids: { anilist: 16498, myanimelist: 16498 },
        songType: 'Opening 1',
        songName: 'Guren no Yumiya',
        songArtist: 'Linked Horizon',
        isDub: false,
        isRebroadcast: false,
        audio: 'aot-op1.mp3',
      },
      {
        annSongId: 999,
        linked_ids: { anilist: 16498, myanimelist: 16498 },
        songType: 'Opening 1',
        songName: 'Dub Version',
        songArtist: 'Dub Artist',
        isDub: true,
        isRebroadcast: false,
        audio: 'dub.mp3',
      },
    ])
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(payload, { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ),
    )
    globalThis.fetch = fetchMock as typeof fetch

    const all = await fetchThemesForAnimes(
      [{ anilistId: 16498, idMal: 16498, title: 'Attack on Titan', imageUrl: 'https://img.anilist.co/aot.jpg' }],
      'ALL',
    )
    expect(all.source).toBe('anisongdb')
    expect(all.matchedAnimeCount).toBe(1)
    expect(all.missingAnimeCount).toBe(0)
    expect(all.items.map((i) => i.title)).toEqual([
      'Guren no Yumiya',
      'Jiyuu no Tsubasa',
      'Utsukushiki Zankoku na Sekai',
    ])
    expect(all.items[0]).toMatchObject({
      subtitle: 'Attack on Titan · OP1 · Linked Horizon',
      imageUrl: 'https://img.anilist.co/aot.jpg',
      mediaType: 'audio',
      mediaUrl: 'https://naedist.animemusicquiz.com/aot-op1.mp3',
      tags: ['Opening', 'OP1', 'Attack on Titan'],
      sourceProvider: 'anilist-themes',
      sourceExternalId: 'asdb:16498:101',
    })

    const opOnly = await fetchThemesForAnimes(
      [{ anilistId: 16498, idMal: 16498, title: 'Attack on Titan', imageUrl: 'https://img.anilist.co/aot.jpg' }],
      'OP',
    )
    expect(opOnly.items).toHaveLength(2)
    expect(opOnly.items.every((i) => i.tags.includes('Opening'))).toBe(true)

    const edOnly = await fetchThemesForAnimes(
      [{ anilistId: 16498, idMal: 16498, title: 'Attack on Titan', imageUrl: 'https://img.anilist.co/aot.jpg' }],
      'ED',
    )
    expect(edOnly.items).toHaveLength(1)
    expect(edOnly.items[0].tags).toContain('Ending')
  })

  it('resolves missing MAL IDs via AniList and chunks AnisongDB requests over 50 anime', async () => {
    const anisongBodies: number[][] = []
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === 'https://graphql.anilist.co') {
        const body = JSON.parse(String(init?.body ?? '{}'))
        const ids: number[] = body.variables?.ids ?? []
        return new Response(
          JSON.stringify({
            data: { Page: { media: ids.map((id) => ({ id, idMal: id + 1000 })) } },
          }),
          { status: 200 },
        )
      }
      if (url === 'https://anisongdb.com/api/mal_ids_request') {
        const body = JSON.parse(String(init?.body ?? '{}'))
        const malIds: number[] = body.mal_ids ?? []
        anisongBodies.push(malIds)
        return new Response(
          JSON.stringify(
            malIds.map((malId) => ({
              annSongId: malId * 10,
              linked_ids: { myanimelist: malId, anilist: malId - 1000 },
              songType: 'Opening 1',
              songName: `Song ${malId - 1000}`,
              songArtist: 'Artist',
              isDub: false,
              isRebroadcast: false,
              audio: `s${malId - 1000}.mp3`,
            })),
          ),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    globalThis.fetch = fetchMock as typeof fetch

    const animes = Array.from({ length: 60 }, (_, i) => ({
      anilistId: i + 1,
      title: `Anime ${i + 1}`,
      imageUrl: null,
    }))
    const result = await fetchThemesForAnimes(animes, 'OP')
    expect(anisongBodies).toHaveLength(2)
    expect(anisongBodies[0]).toHaveLength(50)
    expect(anisongBodies[1]).toHaveLength(10)
    expect(result.matchedAnimeCount).toBe(60)
    expect(result.items).toHaveLength(60)
    expect(result.items[0].title).toBe('Song 1')
    expect(result.items[59].title).toBe('Song 60')
  })

  it('falls back to Jikan when AnisongDB returns HTTP 503', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === 'https://anisongdb.com/api/mal_ids_request') {
        return new Response('Service Unavailable', { status: 503 })
      }
      if (url === 'https://graphql.anilist.co') {
        return new Response(
          JSON.stringify({
            data: { Page: { media: [{ id: 16498, idMal: 16498 }] } },
          }),
          { status: 200 },
        )
      }
      if (url === 'https://api.jikan.moe/v4/anime/16498/themes') {
        return new Response(
          JSON.stringify({
            data: {
              openings: ['1: "Guren no Yumiya" by Linked Horizon (eps 1-13)'],
              endings: ['1: "Utsukushiki Zankoku na Sekai" by Yoko Hikasa'],
            },
          }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    globalThis.fetch = fetchMock as typeof fetch

    const result = await fetchThemesForAnimes(
      [{ anilistId: 16498, title: 'Attack on Titan', imageUrl: 'https://img.anilist.co/aot.jpg' }],
      'ALL',
    )
    expect(result.source).toBe('jikan')
    expect(result.matchedAnimeCount).toBe(1)
    expect(result.note).toContain('Jikan/MyAnimeList')
    expect(result.items).toHaveLength(2)
    expect(result.items[0]).toMatchObject({
      title: 'Guren no Yumiya',
      subtitle: 'Attack on Titan · OP1 · Linked Horizon',
    })
  })
})

describe('AniList User Library importer', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('builds combined and per-status/custom collections and filters by minScore', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            MediaListCollection: {
              lists: [
                {
                  name: 'Completed',
                  isCustomList: false,
                  status: 'COMPLETED',
                  entries: [
                    {
                      status: 'COMPLETED',
                      score: 9.5,
                      updatedAt: 200,
                      media: {
                        id: 16498,
                        idMal: 16498,
                        title: { english: 'Attack on Titan', romaji: 'Shingeki no Kyojin' },
                        format: 'TV',
                        seasonYear: 2013,
                        genres: ['Action', 'Drama'],
                        coverImage: { large: 'https://img.anilist.co/aot.jpg' },
                      },
                    },
                    {
                      status: 'COMPLETED',
                      score: 6.5,
                      updatedAt: 150,
                      media: {
                        id: 100,
                        idMal: 100,
                        title: { english: 'Lower Scored Show', romaji: 'Lower Scored Show' },
                        format: 'TV',
                        seasonYear: 2020,
                        genres: ['Comedy'],
                        coverImage: { large: null },
                      },
                    },
                  ],
                },
                {
                  name: 'Favorites Custom',
                  isCustomList: true,
                  status: null,
                  entries: [
                    {
                      status: 'COMPLETED',
                      score: 9.5,
                      updatedAt: 200,
                      media: {
                        id: 16498,
                        idMal: 16498,
                        title: { english: 'Attack on Titan', romaji: 'Shingeki no Kyojin' },
                        format: 'TV',
                        seasonYear: 2013,
                        genres: ['Action', 'Drama'],
                        coverImage: { large: 'https://img.anilist.co/aot.jpg' },
                      },
                    },
                  ],
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    globalThis.fetch = fetchMock as typeof fetch

    const collections = await anilistUser.searchCollections('testuser_demo')
    expect(collections.map((c) => c.id)).toEqual([
      'testuser_demo:__watched_watching__',
      'testuser_demo:__all__',
      'testuser_demo:list:Completed',
      'testuser_demo:list:Favorites Custom',
    ])
    expect(collections[0].itemCountHint).toBe(2)

    const highRated = await anilistUser.fetchItems('testuser_demo:__watched_watching__', {
      sort: 'SCORE',
      minScore: '8',
    })
    expect(highRated).toHaveLength(1)
    expect(highRated[0]).toMatchObject({
      title: 'Attack on Titan',
      sourceProvider: 'anilist-user',
      sourceExternalId: '16498',
    })
  })
})
