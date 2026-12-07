'use client'
import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Pause, Play } from 'lucide-react'
import { parseMediaUrl, type MediaType } from '@/lib/media/parser'

let currentAudio: HTMLAudioElement | null = null
export function stopPreview() {
  currentAudio?.pause()
  currentAudio = null
  window.dispatchEvent(new Event('everyrank:stop-media'))
}
export default function MediaPreview({
  url,
  type,
}: {
  url?: string | null
  type?: MediaType
}) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [progress, setProgress] = useState(0)
  const [failed, setFailed] = useState(false)
  const media = url ? parseMediaUrl(url) : null
  useEffect(() => {
    const el = audio.current
    const hide = () => setExpanded(false)
    window.addEventListener('everyrank:stop-media', hide)
    return () => {
      window.removeEventListener('everyrank:stop-media', hide)
      el?.pause()
      if (el === currentAudio) currentAudio = null
    }
  }, [url])
  if (!media) return null
  const isAudio = type === 'audio' || media.mediaType === 'audio'
  async function toggleAudio() {
    const el = audio.current
    if (!el) return
    if (!el.paused) {
      el.pause()
      return
    }
    stopPreview()
    currentAudio = el
    try {
      await el.play()
    } catch (error) {
      // Switching previews can pause a pending play() before decoding finishes.
      if (currentAudio === el && !(error instanceof DOMException && error.name === 'AbortError')) {
        setFailed(true)
      }
    }
  }
  const provider = {
    spotify: 'Spotify',
    youtube: 'YouTube',
    soundcloud: 'SoundCloud',
    audio: 'audio',
    link: 'link',
  }[media.mediaType]
  return (
    <div className="media-preview" onClick={(e) => e.stopPropagation()}>
      {failed || (!isAudio && !media.embedUrl) ? (
        <a
          className="btn secondary compact"
          href={media.cleanUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink />
          Open {provider}
        </a>
      ) : isAudio ? (
        <>
          <audio
            ref={audio}
            src={media.cleanUrl}
            preload="none"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false)
              setProgress(0)
            }}
            onError={() => setFailed(true)}
            onTimeUpdate={(e) => {
              const a = e.currentTarget
              setProgress(a.duration ? (100 * a.currentTime) / a.duration : 0)
            }}
          />
          <button
            type="button"
            className={
              'btn compact secondary audio-control ' +
              (playing ? 'playing' : '')
            }
            onClick={toggleAudio}
          >
            {playing ? <Pause /> : <Play />}
            {playing ? 'Pause' : 'Play preview'}
            <span className="bars">
              <i />
              <i />
              <i />
            </span>
            <span
              className="audio-progress"
              style={{ width: progress + '%' }}
            />
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            className="btn secondary compact"
            onClick={() => {
              stopPreview()
              setExpanded(!expanded)
            }}
          >
            {expanded ? <Pause /> : <Play />}
            {expanded ? 'Close' : 'Play'} {provider}
          </button>
          {expanded && (
            <iframe
              src={media.embedUrl}
              title={provider + ' player'}
              height={provider === 'YouTube' ? 215 : 152}
              allow="autoplay; encrypted-media; fullscreen"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          )}
        </>
      )}
    </div>
  )
}
