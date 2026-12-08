'use client'
import { useEffect, useRef, useState } from 'react'
import {
  ExternalLink,
  Loader2,
  Pause,
  Play,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  AUDIO_MIRROR_EVENT,
  getEffectiveAudioMirror,
  getMirrorFallbackOrder,
  isAmqAudioUrl,
  rewriteAmqAudioUrl,
  type AudioMirrorRegion,
} from '@/lib/audio-mirror'
import { parseMediaUrl, type MediaType } from '@/lib/media/parser'

const VOLUME_STORAGE_KEY = 'everyrank:audio-volume'
const VOLUME_EVENT = 'everyrank:audio-volume-change'
const DEFAULT_VOLUME = 0.5

let currentAudio: HTMLAudioElement | null = null
export function stopPreview() {
  currentAudio?.pause()
  currentAudio = null
  window.dispatchEvent(new Event('everyrank:stop-media'))
}

function readStoredVolume(): { volume: number; muted: boolean } {
  if (typeof window === 'undefined') {
    return { volume: DEFAULT_VOLUME, muted: false }
  }
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY)
    if (!raw) return { volume: DEFAULT_VOLUME, muted: false }
    const parsed = JSON.parse(raw) as { volume?: number; muted?: boolean }
    const volume =
      typeof parsed.volume === 'number' &&
      Number.isFinite(parsed.volume) &&
      parsed.volume >= 0 &&
      parsed.volume <= 1
        ? parsed.volume
        : DEFAULT_VOLUME
    return { volume, muted: Boolean(parsed.muted) }
  } catch {
    return { volume: DEFAULT_VOLUME, muted: false }
  }
}

function writeStoredVolume(volume: number, muted: boolean): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      VOLUME_STORAGE_KEY,
      JSON.stringify({ volume, muted }),
    )
  } catch {
    // Ignore storage errors
  }
  window.dispatchEvent(new Event(VOLUME_EVENT))
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function AudioVolumeControl({ className }: { className?: string }) {
  const [volume, setVolume] = useState(DEFAULT_VOLUME)
  const [muted, setMuted] = useState(false)

  useEffect(() => {
    const syncVolume = () => {
      const next = readStoredVolume()
      setVolume(next.volume)
      setMuted(next.muted)
    }
    syncVolume()
    window.addEventListener(VOLUME_EVENT, syncVolume)
    return () => window.removeEventListener(VOLUME_EVENT, syncVolume)
  }, [])

  const effectiveVolume = muted ? 0 : volume
  const VolumeIcon =
    effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2

  function handleVolumeChange(nextVolume: number) {
    const clamped = Math.min(1, Math.max(0, nextVolume))
    const nextMuted = clamped === 0
    const storedVol = clamped > 0 ? clamped : volume
    setVolume(storedVol)
    setMuted(nextMuted)
    writeStoredVolume(storedVol, nextMuted)
  }

  function toggleMute() {
    const nextMuted = !muted
    const nextVolume = nextMuted ? volume : volume > 0 ? volume : DEFAULT_VOLUME
    setVolume(nextVolume)
    setMuted(nextMuted)
    writeStoredVolume(nextVolume, nextMuted)
  }

  return (
    <div
      className={'audio-volume' + (className ? ' ' + className : '')}
      title={`Volume (${Math.round(effectiveVolume * 100)}%)`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="volume-btn"
        aria-label={muted ? 'Unmute audio' : 'Mute audio'}
        onClick={toggleMute}
      >
        <VolumeIcon size={15} />
      </button>
      <input
        type="range"
        className="audio-seek audio-volume-slider"
        aria-label="Audio volume"
        min={0}
        max={1}
        step={0.02}
        value={effectiveVolume}
        style={
          {
            '--seek-pct': `${Math.round(effectiveVolume * 100)}%`,
          } as React.CSSProperties
        }
        onChange={(e) => handleVolumeChange(Number(e.target.value))}
      />
    </div>
  )
}

export default function MediaPreview({
  url,
  type,
  preload = 'none',
  showSeekBar = false,
}: {
  url?: string | null
  type?: MediaType
  preload?: 'none' | 'metadata' | 'auto'
  showSeekBar?: boolean
}) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(DEFAULT_VOLUME)
  const [muted, setMuted] = useState(false)
  const [failed, setFailed] = useState(false)
  const [mirrorRegion, setMirrorRegion] = useState<AudioMirrorRegion>('nae')
  const [mirrorAttempt, setMirrorAttempt] = useState(0)
  const media = url ? parseMediaUrl(url) : null

  useEffect(() => {
    const syncMirror = () => {
      setMirrorRegion(getEffectiveAudioMirror())
      setMirrorAttempt(0)
      setFailed(false)
    }
    syncMirror()
    window.addEventListener(AUDIO_MIRROR_EVENT, syncMirror)
    return () => window.removeEventListener(AUDIO_MIRROR_EVENT, syncMirror)
  }, [])

  useEffect(() => {
    const syncVolume = () => {
      const next = readStoredVolume()
      setVolume(next.volume)
      setMuted(next.muted)
    }
    syncVolume()
    window.addEventListener(VOLUME_EVENT, syncVolume)
    return () => window.removeEventListener(VOLUME_EVENT, syncVolume)
  }, [])

  useEffect(() => {
    const el = audio.current
    if (!el) return
    el.volume = volume
    el.muted = muted
  }, [volume, muted, url, mirrorAttempt])

  useEffect(() => {
    setMirrorAttempt(0)
    setFailed(false)
    setCurrentTime(0)
    setDuration(0)
    setPlaying(false)
    setBuffering(false)
  }, [url])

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
  const isAmq = isAudio && isAmqAudioUrl(media.cleanUrl)
  const mirrorOrder = getMirrorFallbackOrder(mirrorRegion)
  const activeRegion =
    mirrorOrder[Math.min(mirrorAttempt, mirrorOrder.length - 1)]
  const resolvedAudioSrc = isAmq
    ? rewriteAmqAudioUrl(media.cleanUrl, activeRegion)
    : media.cleanUrl

  const progress =
    duration > 0 ? Math.min(100, (100 * currentTime) / duration) : 0

  async function toggleAudio() {
    const el = audio.current
    if (!el) return
    if (!el.paused) {
      el.pause()
      setBuffering(false)
      return
    }
    stopPreview()
    el.volume = volume
    el.muted = muted
    currentAudio = el
    if (el.readyState < 3) setBuffering(true)
    try {
      await el.play()
    } catch (error) {
      setBuffering(false)
      // Switching previews can pause a pending play() before decoding finishes.
      if (
        currentAudio === el &&
        !(error instanceof DOMException && error.name === 'AbortError')
      ) {
        if (isAmq && mirrorAttempt + 1 < mirrorOrder.length) {
          setMirrorAttempt((n) => n + 1)
        } else {
          setFailed(true)
        }
      }
    }
  }

  function handleAudioError() {
    if (isAmq && mirrorAttempt + 1 < mirrorOrder.length) {
      setMirrorAttempt((n) => n + 1)
      return
    }
    setBuffering(false)
    setPlaying(false)
    setFailed(true)
  }

  function handleSeek(nextTime: number) {
    const el = audio.current
    setCurrentTime(nextTime)
    if (el && Number.isFinite(nextTime)) {
      el.currentTime = nextTime
    }
  }

  const provider = {
    spotify: 'Spotify',
    youtube: 'YouTube',
    soundcloud: 'SoundCloud',
    audio: 'audio',
    link: 'link',
  }[media.mediaType]

  const seekVisible = showSeekBar || playing || buffering || currentTime > 0

  return (
    <div
      className="media-preview"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {failed || (!isAudio && !media.embedUrl) ? (
        <a
          className="btn secondary compact"
          href={resolvedAudioSrc}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink />
          Open {provider}
        </a>
      ) : isAudio ? (
        <div className="audio-player">
          <audio
            ref={audio}
            src={resolvedAudioSrc}
            preload={preload}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration
              if (Number.isFinite(d) && d > 0) setDuration(d)
            }}
            onDurationChange={(e) => {
              const d = e.currentTarget.duration
              if (Number.isFinite(d) && d > 0) setDuration(d)
            }}
            onWaiting={() => setBuffering(true)}
            onCanPlay={() => setBuffering(false)}
            onPlaying={() => {
              setBuffering(false)
              setPlaying(true)
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => {
              setPlaying(false)
              setBuffering(false)
            }}
            onEnded={() => {
              setPlaying(false)
              setBuffering(false)
              setCurrentTime(0)
            }}
            onError={handleAudioError}
            onTimeUpdate={(e) => {
              const a = e.currentTarget
              setCurrentTime(a.currentTime)
              if (
                Number.isFinite(a.duration) &&
                a.duration > 0 &&
                a.duration !== duration
              ) {
                setDuration(a.duration)
              }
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
            {buffering ? (
              <Loader2 className="spin" />
            ) : playing ? (
              <Pause />
            ) : (
              <Play />
            )}
            {buffering ? 'Loading…' : playing ? 'Pause' : 'Play preview'}
            <span className="bars">
              <i />
              <i />
              <i />
            </span>
            {!seekVisible && (
              <span
                className="audio-progress"
                style={{ width: progress + '%' }}
              />
            )}
          </button>
          {seekVisible && (
            <div className="audio-seek-row">
              <span className="audio-time mono">{formatTime(currentTime)}</span>
              <input
                type="range"
                className="audio-seek"
                aria-label="Seek audio preview"
                min={0}
                max={duration > 0 ? duration : 100}
                step={0.1}
                value={duration > 0 ? Math.min(currentTime, duration) : 0}
                disabled={duration <= 0}
                style={
                  { '--seek-pct': `${progress}%` } as React.CSSProperties
                }
                onChange={(e) => handleSeek(Number(e.target.value))}
              />
              <span className="audio-time mono">
                {duration > 0 ? formatTime(duration) : '--:--'}
              </span>
            </div>
          )}
        </div>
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
