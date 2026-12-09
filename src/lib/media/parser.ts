export const mediaTypes = ['none', 'audio', 'youtube', 'spotify', 'soundcloud', 'link'] as const
export type MediaType = (typeof mediaTypes)[number]

export const uploadFilenamePattern = /^[A-Za-z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/

export function isUploadFilename(filename: string): boolean {
  return uploadFilenamePattern.exec(filename)?.[0] === filename
}

function safeUrl(input: string): URL | null {
  const value = input.trim()
  if (/[\u0000-\u0020\u007f\\]/.test(value)) return null

  if (value.startsWith('/api/uploads/') && isUploadFilename(value.slice('/api/uploads/'.length))) {
    return new URL(value, 'http://localhost')
  }

  if (!/^https?:\/\//i.test(value)) return null
  try {
    const url = new URL(value)
    if (url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

export function isSafeMediaUrl(input: string): boolean {
  return safeUrl(input) !== null
}

export function isImageUrl(input: string): boolean {
  const url = safeUrl(input)
  return !!url && /\.(png|jpe?g|webp|gif|avif)$/i.test(url.pathname)
}

export interface ParsedMedia {
  mediaType: Exclude<MediaType, 'none'>
  cleanUrl: string
  embedUrl?: string
  thumbnailUrl?: string
}

export function parseMediaUrl(input: string): ParsedMedia | null {
  const url = safeUrl(input)
  if (!url) return null
  const value = input.trim()
  const host = url.hostname.toLowerCase()
  const parts = url.pathname.split('/').slice(1)

  let videoId: string | null | undefined
  if (host === 'youtu.be') {
    videoId = parts[0]
  } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'www.youtube-nocookie.com', 'youtube-nocookie.com'].includes(host)) {
    if (url.pathname === '/watch') videoId = url.searchParams.get('v')
    if (parts[0] === 'shorts' || parts[0] === 'embed') videoId = parts[1]
  }
  if (videoId && /^[\w-]{11}$/.test(videoId)) {
    return {
      mediaType: 'youtube',
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      cleanUrl: `https://www.youtube.com/watch?v=${videoId}`,
    }
  }

  const spotify = /^\/(?:embed\/)?(track|album|episode)\/([A-Za-z0-9]+)\/?$/.exec(url.pathname)
  if (host === 'open.spotify.com' && spotify) {
    const [, type, id] = spotify
    return {
      mediaType: 'spotify',
      embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`,
      cleanUrl: `https://open.spotify.com/${type}/${id}`,
    }
  }

  if ((host === 'soundcloud.com' || host === 'www.soundcloud.com') && url.pathname !== '/') {
    const cleanUrl = `https://soundcloud.com${url.pathname}`
    return { mediaType: 'soundcloud', cleanUrl, embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(cleanUrl)}` }
  }

  if (
    host === 'audio-ssl.itunes.apple.com' ||
    host.endsWith('.dzcdn.net') ||
    host === 'a.animethemes.moe' ||
    host === 'naedist.animemusicquiz.com' ||
    host === 'nawdist.animemusicquiz.com' ||
    host === 'eudist.animemusicquiz.com' ||
    /\.(mp3|m4a|ogg|wav|aac|flac)$/i.test(url.pathname)
  ) {
    return { mediaType: 'audio', cleanUrl: value, embedUrl: value }
  }

  return { mediaType: 'link', cleanUrl: value }
}
