export type AudioMirrorRegion = 'eu' | 'naw' | 'nae'
export type AudioMirrorPref = 'auto' | AudioMirrorRegion

export const AUDIO_MIRROR_HOSTS: Record<AudioMirrorRegion, string> = {
  eu: 'eudist.animemusicquiz.com',
  naw: 'nawdist.animemusicquiz.com',
  nae: 'naedist.animemusicquiz.com',
}

export const AUDIO_MIRROR_LABELS: Record<AudioMirrorRegion, string> = {
  eu: 'Europe',
  naw: 'US West / Asia',
  nae: 'US East',
}

const AMQ_HOST_SET = new Set(Object.values(AUDIO_MIRROR_HOSTS))
const STORAGE_KEY = 'everyrank:audio-mirror'
export const AUDIO_MIRROR_EVENT = 'everyrank:audio-mirror-change'

const US_WEST_ZONES = new Set([
  'america/los_angeles',
  'america/vancouver',
  'america/phoenix',
  'america/denver',
  'america/anchorage',
  'america/tijuana',
  'america/edmonton',
  'america/boise',
  'america/dawson',
  'america/whitehorse',
])

export function isAmqAudioUrl(url?: string | null): boolean {
  if (!url) return false
  try {
    return AMQ_HOST_SET.has(new URL(url).hostname.toLowerCase())
  } catch {
    return false
  }
}

export function detectAudioMirrorRegion(): AudioMirrorRegion {
  if (typeof Intl === 'undefined') return 'nae'
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
    const lower = tz.toLowerCase()
    if (
      lower.startsWith('europe/') ||
      lower.startsWith('africa/') ||
      lower.startsWith('atlantic/')
    ) {
      return 'eu'
    }
    if (
      lower.startsWith('asia/') ||
      lower.startsWith('australia/') ||
      lower.startsWith('pacific/') ||
      lower.startsWith('indian/') ||
      US_WEST_ZONES.has(lower)
    ) {
      return 'naw'
    }
  } catch {
    // Fall back to default mirror
  }
  return 'nae'
}

export function getStoredAudioMirror(): AudioMirrorPref {
  if (typeof window === 'undefined') return 'auto'
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === 'eu' || raw === 'naw' || raw === 'nae' || raw === 'auto') {
      return raw
    }
  } catch {
    // Ignore storage errors
  }
  return 'auto'
}

export function setStoredAudioMirror(pref: AudioMirrorPref): void {
  if (typeof window === 'undefined') return
  try {
    if (pref === 'auto') {
      window.localStorage.removeItem(STORAGE_KEY)
    } else {
      window.localStorage.setItem(STORAGE_KEY, pref)
    }
  } catch {
    // Ignore storage errors
  }
  window.dispatchEvent(new Event(AUDIO_MIRROR_EVENT))
}

export function getEffectiveAudioMirror(
  pref: AudioMirrorPref = getStoredAudioMirror(),
): AudioMirrorRegion {
  return pref === 'auto' ? detectAudioMirrorRegion() : pref
}

export function getMirrorFallbackOrder(
  primary: AudioMirrorRegion,
): AudioMirrorRegion[] {
  const all: AudioMirrorRegion[] = ['eu', 'naw', 'nae']
  return [primary, ...all.filter((r) => r !== primary)]
}

export function rewriteAmqAudioUrl(
  url: string,
  region: AudioMirrorRegion,
): string {
  try {
    const parsed = new URL(url)
    if (!AMQ_HOST_SET.has(parsed.hostname.toLowerCase())) return url
    parsed.hostname = AUDIO_MIRROR_HOSTS[region]
    return parsed.toString()
  } catch {
    return url
  }
}
