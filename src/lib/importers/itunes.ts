import { isSafeMediaUrl } from '../media/parser'
import { cachedRequests, type ImporterCollection, type ImporterPlugin } from './types'

const request = cachedRequests()
const collectionIdPattern = /^(?:(?:album|artist):[1-9]\d{0,14}|(?:query|search):[^\r\n]{1,120})$/

interface ItunesRecord {
  kind?: string
  collectionId?: number
  collectionName?: string
  artistId?: number
  artistName?: string
  trackId?: number
  trackName?: string
  trackCount?: number
  primaryGenreName?: string
  artworkUrl100?: string
  previewUrl?: string
}

async function itunesRequest(path: 'lookup' | 'search', params: Record<string, string>) {
  const query = new URLSearchParams(params)
  const { results } = await request<{ results: ItunesRecord[] }>(`https://itunes.apple.com/${path}?${query}`)
  return results
}

const artwork = (url?: string) => url?.replace('100x100bb', '600x600bb') ?? null

export const itunes: ImporterPlugin = {
  id: 'itunes',
  name: 'Music Tracks & Albums',
  description: 'Import songs by artist, album, or search term, with artwork and audio previews when available.',
  category: 'music',
  badge: 'iTunes',
  searchPlaceholder: 'Search for an artist, album, or song',
  collectionIdPattern,
  async searchCollections(query) {
    const term = query.trim()
    if (!term) return []
    const [albums, artists] = await Promise.all([
      itunesRequest('search', { term, media: 'music', entity: 'album', limit: '8' }),
      itunesRequest('search', { term, media: 'music', entity: 'musicArtist', limit: '6' }),
    ])
    const collections = new Map<string, ImporterCollection>()
    const topTracks = { id: `query:${term}`, title: `Top Tracks for '${term}'`, subtitle: 'Matching songs' }
    collections.set(topTracks.id, topTracks)
    for (const album of albums) {
      if (!album.collectionId || !album.collectionName) continue
      const id = `album:${album.collectionId}`
      collections.set(id, {
        id, title: album.collectionName, subtitle: [album.artistName, 'Album'].filter(Boolean).join(' · '),
        imageUrl: artwork(album.artworkUrl100), itemCountHint: album.trackCount,
      })
    }
    for (const artist of artists) {
      if (!artist.artistId || !artist.artistName) continue
      const id = `artist:${artist.artistId}`
      collections.set(id, { id, title: artist.artistName, subtitle: 'Artist' })
    }
    return [...collections.values()]
  },
  async fetchItems(collectionId) {
    if (!collectionIdPattern.test(collectionId)) throw new Error('Invalid iTunes collection')
    const separator = collectionId.indexOf(':')
    const kind = collectionId.slice(0, separator)
    const value = collectionId.slice(separator + 1)
    const records = kind === 'query' || kind === 'search'
      ? await itunesRequest('search', { term: value, media: 'music', entity: 'song', limit: '35' })
      : await itunesRequest('lookup', { id: value, entity: 'song', limit: kind === 'album' ? '100' : '50' })

    const seen = new Set<number>()
    return records.flatMap((track) => {
      if (track.kind !== 'song' || !track.trackId || !track.trackName || seen.has(track.trackId)) return []
      seen.add(track.trackId)
      const mediaUrl = track.previewUrl && isSafeMediaUrl(track.previewUrl) ? track.previewUrl : null
      return [{
        title: track.trackName,
        subtitle: [track.artistName, track.collectionName].filter(Boolean).join(' · '),
        tags: track.primaryGenreName ? [track.primaryGenreName] : [],
        imageUrl: artwork(track.artworkUrl100),
        mediaType: mediaUrl ? 'audio' : 'none',
        mediaUrl,
        sourceProvider: 'itunes',
        sourceExternalId: String(track.trackId),
      }]
    })
  },
}
