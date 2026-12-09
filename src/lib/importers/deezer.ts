import { isSafeMediaUrl } from '../media/parser'
import { cachedRequests, ImporterUserError, type ImporterCollection, type ImporterPlugin } from './types'

const request = cachedRequests()
const collectionIdPattern = /^(?:(?:album|artist):[1-9]\d{0,14}|query:[^\r\n]{1,120})$/

interface DeezerArtist {
  id: number
  name: string
  picture_big?: string
  picture_medium?: string
}

interface DeezerAlbum {
  id: number
  title: string
  cover_big?: string
  cover_medium?: string
  nb_tracks?: number
  artist?: DeezerArtist
  genres?: { data: Array<{ name: string }> }
  tracks?: { data: DeezerTrack[] }
}

interface DeezerTrack {
  id: number
  title: string
  artist?: DeezerArtist
  album?: DeezerAlbum
  preview?: string
}

async function deezerRequest<T>(path: string): Promise<T> {
  const response = await request<T & { error?: unknown }>(`https://api.deezer.com/${path}`)
  if (response.error) throw new Error('Deezer returned an API error')
  return response
}

function safeUrl(url?: string) {
  return url && isSafeMediaUrl(url) ? url.trim() : null
}

export const deezer: ImporterPlugin = {
  id: 'deezer',
  name: 'Music Tracks & Albums (Deezer)',
  badge: 'Deezer',
  category: 'music',
  description: 'Search artists, albums, or songs on Deezer with reliable 30-second MP3 audio previews and album artwork.',
  searchPlaceholder: 'Search for an artist, album, or song',
  collectionIdPattern,
  async searchCollections(query) {
    const term = query.trim()
    const queryId = `query:${term}`
    if (!collectionIdPattern.test(queryId)) return []
    const q = encodeURIComponent(term)
    const [albums, artists] = await Promise.all([
      deezerRequest<{ data: DeezerAlbum[] }>(`search/album?q=${q}&limit=8`),
      deezerRequest<{ data: DeezerArtist[] }>(`search/artist?q=${q}&limit=6`),
    ])
    const collections = new Map<string, ImporterCollection>([[queryId, {
      id: queryId,
      title: `Top Tracks for '${term}'`,
      subtitle: 'Matching songs with 30s MP3 previews',
    }]])
    for (const album of albums.data) {
      const id = `album:${album.id}`
      if (!collectionIdPattern.test(id) || !album.title) continue
      collections.set(id, {
        id, title: album.title, subtitle: [album.artist?.name, 'Album'].filter(Boolean).join(' · '),
        imageUrl: safeUrl(album.cover_big || album.cover_medium), itemCountHint: album.nb_tracks,
      })
    }
    for (const artist of artists.data) {
      const id = `artist:${artist.id}`
      if (!collectionIdPattern.test(id) || !artist.name) continue
      collections.set(id, { id, title: artist.name, subtitle: 'Artist', imageUrl: safeUrl(artist.picture_big || artist.picture_medium) })
    }
    return [...collections.values()]
  },
  async fetchItems(collectionId) {
    if (!collectionIdPattern.test(collectionId)) throw new ImporterUserError('Invalid Deezer collection')
    const separator = collectionId.indexOf(':')
    const kind = collectionId.slice(0, separator)
    const value = collectionId.slice(separator + 1)
    const album = kind === 'album' ? await deezerRequest<DeezerAlbum>(`album/${value}`) : null
    const tracks = album
      ? (album.tracks?.data ?? []).slice(0, 100)
      : (await deezerRequest<{ data: DeezerTrack[] }>(kind === 'artist'
          ? `artist/${value}/top?limit=50`
          : `search/track?q=${encodeURIComponent(value)}&limit=35`)).data

    const seen = new Set<number>()
    return tracks.flatMap((track) => {
      if (!track.id || !track.title || seen.has(track.id)) return []
      seen.add(track.id)
      const trackAlbum = album ?? track.album
      const artistName = track.artist?.name
      const mediaUrl = safeUrl(track.preview)
      return [{
        title: track.title,
        subtitle: [artistName, trackAlbum?.title].filter(Boolean).join(' · '),
        tags: [trackAlbum?.genres?.data[0]?.name || 'Music', ...(artistName ? [artistName] : [])],
        imageUrl: safeUrl(trackAlbum?.cover_big || trackAlbum?.cover_medium),
        mediaType: mediaUrl ? 'audio' : 'none',
        mediaUrl,
        sourceProvider: 'deezer',
        sourceExternalId: String(track.id),
      }]
    })
  },
}
