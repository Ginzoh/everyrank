import { cachedRequests } from './types'

const request = cachedRequests()

export type TvmazeImage = { original?: string; medium?: string } | null
type TvmazeRating = { average?: number | null } | null

export interface TvmazeShow {
  id: number
  name: string
  url?: string
  image?: TvmazeImage
  premiered?: string | null
  genres?: string[]
  network?: { name: string } | null
  webChannel?: { name: string } | null
  rating?: TvmazeRating
}

export interface TvmazeCastEntry {
  character: { id: number; name: string; url?: string; image?: TvmazeImage }
  person?: { name: string; image?: TvmazeImage } | null
  voice?: boolean
}

export interface TvmazeEpisode {
  id: number
  name: string
  season: number
  number: number | null
  airdate?: string
  rating?: TvmazeRating
  image?: TvmazeImage
  url?: string
}

export function tvmazeRequest<T>(path: string) {
  return request<T>(`https://api.tvmaze.com/${path}`, { redirect: 'error' })
}

export async function searchTvmazeShows(term: string) {
  const entries = await tvmazeRequest<Array<{ show: TvmazeShow }>>(`search/shows?q=${encodeURIComponent(term)}`)
  return entries.map(({ show }) => show)
}
