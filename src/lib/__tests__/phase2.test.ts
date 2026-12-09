import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { rankingItems, rankingLists, rankingResults } from '@/db/schema'
import { computeCommunityRanking } from '@/lib/community-ranking'
import { getExportCardLayout, type ExportCardLayout } from '@/lib/export-card'
import { getImporter, importers } from '@/lib/importers'
import { deezer } from '@/lib/importers/deezer'
import { parseMediaUrl } from '@/lib/media/parser'

function ballot(...groups: Array<string | string[]>) {
  let rank = 1
  return {
    rankedItems: groups.map((group) => {
      const itemIds = typeof group === 'string' ? [group] : group
      const entry = { rank, itemIds }
      rank += itemIds.length
      return entry
    }),
  }
}

describe('community ranking', () => {
  it('reproduces a single full ranking with normalized scores and placement counts', () => {
    expect(computeCommunityRanking([ballot('a', 'b', 'c', 'd')], 'abcd')).toEqual({
      totalResults: 1,
      entries: [
        { itemId: 'a', rank: 1, tied: false, score: 100, avgRank: 1, appearances: 1, firstPlaceCount: 1, top3Count: 1 },
        { itemId: 'b', rank: 2, tied: false, score: 66.7, avgRank: 2, appearances: 1, firstPlaceCount: 0, top3Count: 1 },
        { itemId: 'c', rank: 3, tied: false, score: 33.3, avgRank: 3, appearances: 1, firstPlaceCount: 0, top3Count: 1 },
        { itemId: 'd', rank: 4, tied: false, score: 0, avgRank: 4, appearances: 1, firstPlaceCount: 0, top3Count: 0 },
      ],
    })
  })

  it('uses midpoint ranks for ties and skips competition ranks after a consensus tie', () => {
    const summary = computeCommunityRanking([
      ballot('a', ['c', 'b'], 'd'), ballot('a', 'b', 'c', 'd'), ballot('a', 'c', 'b', 'd'),
    ], 'abcd')
    expect(summary.totalResults).toBe(3)
    expect(summary.entries.map(({ itemId, rank, tied, score, avgRank }) => [itemId, rank, tied, score, avgRank])).toEqual([
      ['a', 1, false, 100, 1], ['b', 2, true, 50, 2.5], ['c', 2, true, 50, 2.5], ['d', 4, false, 0, 4],
    ])
  })

  it('credits all members of a first-place tie with a first-place finish', () => {
    const { entries } = computeCommunityRanking([ballot(['b', 'a'], 'c')], 'abc')
    expect(entries.slice(0, 2)).toEqual(['a', 'b'].map((itemId) => ({
      itemId, rank: 1, tied: true, score: 75, avgRank: 1.5, appearances: 1, firstPlaceCount: 1, top3Count: 1,
    })))
    expect(entries[2].rank).toBe(3)
  })

  it('normalizes each Top-K run by its own size and skips items missing from that run', () => {
    const { entries } = computeCommunityRanking([ballot('a', 'b', 'c', 'd'), ballot('c', 'a')], 'abcde')
    expect(entries.map(({ itemId, score, avgRank, appearances }) => [itemId, score, avgRank, appearances])).toEqual([
      ['c', 66.7, 2, 2], ['b', 66.7, 2, 1], ['a', 50, 1.5, 2], ['d', 0, 4, 1],
    ])
  })

  it('ranks a consistent top pick ahead of a single-run winner without changing their displayed scores', () => {
    const { entries } = computeCommunityRanking([
      ...Array.from({ length: 15 }, () => ballot('steady', 'other')),
      ballot('outlier', 'other'),
    ], ['steady', 'outlier', 'other'])
    expect(entries.map(({ itemId, rank, score, appearances }) => [itemId, rank, score, appearances])).toEqual([
      ['steady', 1, 100, 15], ['outlier', 2, 100, 1], ['other', 3, 0, 16],
    ])
  })

  it('filters removed items before computing group midpoints and clamps scores from stale rank gaps', () => {
    const { totalResults, entries } = computeCommunityRanking([
      ballot(['gone', 'a'], 'gone-too', 'b'), ballot('gone'),
    ], ['a', 'b'])
    expect(totalResults).toBe(1)
    expect(entries.map(({ itemId, score, avgRank, top3Count }) => [itemId, score, avgRank, top3Count])).toEqual([
      ['a', 100, 1, 1], ['b', 0, 4, 0],
    ])
  })

  it('awards 100 for the sole surviving item and preserves its recorded rank', () => {
    expect(computeCommunityRanking([ballot('removed', 'a')], ['a'])).toEqual({
      totalResults: 1,
      entries: [{ itemId: 'a', rank: 1, tied: false, score: 100, avgRank: 2, appearances: 1, firstPlaceCount: 0, top3Count: 1 }],
    })
  })

  it('returns an empty summary for no results or no valid placements', () => {
    const empty = { totalResults: 0, entries: [] }
    expect(computeCommunityRanking([], ['a'])).toEqual(empty)
    expect(computeCommunityRanking([ballot(), ballot('removed')], ['a'])).toEqual(empty)
    expect(computeCommunityRanking([ballot('a')], [])).toEqual(empty)
  })
})

describe('community ranking API', () => {
  let database: typeof import('@/db')
  let GET: typeof import('@/app/api/lists/[slug]/community/route').GET

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'file::memory:?cache=shared')
    try {
      database = await import('@/db')
    } finally {
      vi.unstubAllEnvs()
    }
    await database.ensureDbReady()
    const route = await import('@/app/api/lists/[slug]/community/route')
    GET = route.GET
  })

  afterAll(() => database?.db.$client.close())

  function getCommunity(slug: string) {
    return GET(new Request(`http://localhost/api/lists/${slug}/community`), { params: Promise.resolve({ slug }) })
  }

  it('returns 404 for an unknown list', async () => {
    expect((await getCommunity('unknown-phase2-list')).status).toBe(404)
  })

  it('returns only the requested list, its current items, and its own consensus', async () => {
    const now = new Date()
    const listId = 'phase2-api-list'
    const otherListId = 'phase2-api-other'
    await database.db.insert(rankingLists).values([listId, otherListId].map((id) => ({
      id, slug: id, title: 'Test list', editTokenHash: 'secret', createdAt: now, updatedAt: now,
    })))
    await database.db.insert(rankingItems).values([
      { id: 'phase2-first', listId, title: 'First', position: 0 },
      { id: 'phase2-second', listId, title: 'Second', position: 1 },
      { id: 'phase2-other', listId: otherListId, title: 'Other', position: 0 },
    ])
    const resultFields = { algorithm: 'ford_johnson' as const, comparisonsCount: 1, createdAt: now }
    await database.db.insert(rankingResults).values([
      { ...resultFields, id: 'phase2-result', listId, ...ballot('phase2-first', 'phase2-second', 'phase2-removed') },
      { ...resultFields, id: 'phase2-other-result', listId: otherListId, ...ballot('phase2-other') },
    ])

    const response = await getCommunity(listId)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.list.slug).toBe(listId)
    expect(body.list).not.toHaveProperty('editTokenHash')
    expect(Object.keys(body.itemsMap)).toEqual(['phase2-first', 'phase2-second'])
    expect(body.itemsMap['phase2-first'].title).toBe('First')
    expect(body.community.totalResults).toBe(1)
    expect(body.community.entries.map(({ itemId, rank }: { itemId: string; rank: number }) => [itemId, rank])).toEqual([
      ['phase2-first', 1], ['phase2-second', 2],
    ])
  })
})

describe('Deezer importer', () => {
  const base = 'https://api.deezer.com'
  const cover = 'https://cdn-images.dzcdn.net/images/cover/big.jpg'
  const picture = 'https://cdn-images.dzcdn.net/images/artist/medium.jpg'
  const preview = 'https://cdnt-preview.dzcdn.net/api/1/track.mp3?token=sample'
  const artist = { id: 21, name: 'Artist' }
  const album = { id: 31, title: 'Album', cover_big: cover, artist }
  const track = { id: 41, title: 'Track', artist, preview }
  const importedTrack = {
    title: 'Track', subtitle: 'Artist · Album', tags: ['Music', 'Artist'], imageUrl: cover,
    mediaType: 'audio', mediaUrl: preview, sourceProvider: 'deezer', sourceExternalId: '41',
  }

  function mockRequests(responses: Record<string, unknown>) {
    const fetch = vi.fn(async (url: string) => {
      if (!(url in responses)) throw new Error(`Unexpected request: ${url}`)
      return Response.json(responses[url])
    })
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  afterEach(() => vi.unstubAllGlobals())

  it('registers Deezer immediately before iTunes', () => {
    expect(getImporter('deezer')).toBe(deezer)
    expect(importers[importers.indexOf(deezer) + 1].id).toBe('itunes')
  })

  it('searches albums and artists and offers a track query collection first', async () => {
    const fetch = mockRequests({
      [`${base}/search/album?q=Rock%20%26%20Roll&limit=8`]: { data: [{ ...album, nb_tracks: 12 }] },
      [`${base}/search/artist?q=Rock%20%26%20Roll&limit=6`]: { data: [{ ...artist, picture_medium: picture }] },
    })
    expect(await deezer.searchCollections('  Rock & Roll ')).toEqual([
      { id: 'query:Rock & Roll', title: "Top Tracks for 'Rock & Roll'", subtitle: 'Matching songs with 30s MP3 previews' },
      { id: 'album:31', title: 'Album', subtitle: 'Artist · Album', imageUrl: cover, itemCountHint: 12 },
      { id: 'artist:21', title: 'Artist', subtitle: 'Artist', imageUrl: picture },
    ])
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('gets album artwork, genres, and deduplicated tracks from one album request', async () => {
    const fetch = mockRequests({
      [`${base}/album/31`]: { ...album, genres: { data: [{ name: 'Rock' }] }, tracks: { data: [track, track] } },
    })
    expect(await deezer.fetchItems('album:31')).toEqual([{ ...importedTrack, tags: ['Rock', 'Artist'] }])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('fetches artist top tracks with previews and per-track album art', async () => {
    mockRequests({ [`${base}/artist/21/top?limit=50`]: { data: [{ ...track, album }] } })
    expect(await deezer.fetchItems('artist:21')).toEqual([importedTrack])
  })

  it('maps track search results and drops unsafe or missing URLs', async () => {
    mockRequests({
      [`${base}/search/track?q=artist%3AArtist%20%26%20Band&limit=35`]: { data: [
        { ...track, album },
        { id: 42, title: 'Unsafe', preview: 'javascript:alert(1)', album: { ...album, cover_big: 'file:///bad.jpg' } },
        { id: 43, title: 'No preview' },
      ] },
    })
    expect(await deezer.fetchItems('query:artist:Artist & Band')).toEqual([
      importedTrack,
      { ...importedTrack, title: 'Unsafe', subtitle: 'Album', tags: ['Music'], imageUrl: null, mediaType: 'none', mediaUrl: null, sourceExternalId: '42' },
      { ...importedTrack, title: 'No preview', subtitle: '', tags: ['Music'], imageUrl: null, mediaType: 'none', mediaUrl: null, sourceExternalId: '43' },
    ])
  })

  it('validates collection ids before requesting Deezer', async () => {
    const fetch = mockRequests({})
    await expect(deezer.fetchItems('artist:21/../album/31')).rejects.toThrow('Invalid Deezer collection')
    expect(await deezer.searchCollections('   ')).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('parses Deezer CDN previews as audio even without a filename extension', () => {
    const url = 'https://cdnt-preview.dzcdn.net/api/1/preview?token=sample'
    expect(parseMediaUrl(url)).toEqual({ mediaType: 'audio', cleanUrl: url, embedUrl: url })
    expect(parseMediaUrl('https://dzcdn.net.example.com/api/1/preview')?.mediaType).toBe('link')
  })
})

describe('PNG export layout', () => {
  it.each<[number, ExportCardLayout, number, number, number]>([
    [5, 'top10', 5, 2, 0], [5, 'top15', 5, 2, 0], [5, 'top30', 5, 1, 1],
    [10, 'top10', 10, 7, 0], [10, 'top15', 10, 7, 0], [10, 'top30', 10, 3, 4],
    [15, 'top10', 10, 7, 0], [15, 'top15', 15, 12, 0], [15, 'top30', 15, 6, 6],
    [30, 'top10', 10, 7, 0], [30, 'top15', 15, 12, 0], [30, 'top30', 30, 13, 14],
  ])('lays out %i picks in %s', (pickCount, layout, visibleCount, leftCount, rightCount) => {
    expect(getExportCardLayout(pickCount, layout)).toEqual({
      visibleCount, leftCount, rightCount, rowCount: Math.max(leftCount, rightCount),
    })
  })

  it('uses Top 15 by default and caps all longer lists at the selected limit', () => {
    expect(getExportCardLayout(100)).toEqual(getExportCardLayout(15, 'top15'))
    expect(getExportCardLayout(100, 'top30')).toEqual(getExportCardLayout(30, 'top30'))
  })

  it('handles empty, podium-only, and one-row cards', () => {
    expect(getExportCardLayout(0)).toEqual({ visibleCount: 0, leftCount: 0, rightCount: 0, rowCount: 0 })
    expect(getExportCardLayout(3, 'top30')).toEqual({ visibleCount: 3, leftCount: 0, rightCount: 0, rowCount: 0 })
    expect(getExportCardLayout(4, 'top30')).toEqual({ visibleCount: 4, leftCount: 1, rightCount: 0, rowCount: 1 })
  })
})
