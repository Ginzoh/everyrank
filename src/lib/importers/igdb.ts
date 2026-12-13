import { isSafeMediaUrl } from '../media/parser'
import { ImporterUserError, type ImportedItemDraft, type ImporterCollection } from './types'

type Endpoint = 'games' | 'franchises' | 'collections' | 'characters'
type Credentials = { clientId: string; clientSecret: string }
type Token = { value: string; expiresAt: number }
type NamedEntry = { id: number; name: string }

interface IgdbGame extends NamedEntry {
  cover?: { image_id?: string }
  first_release_date?: number
  genres?: Array<{ name: string }>
  url?: string
}

interface IgdbCharacter extends NamedEntry {
  mug_shot?: { image_id?: string }
  akas?: string[]
  games?: Array<{ name: string }>
}

interface IgdbCharacterGamesRef {
  id: number
  games?: Array<number | { id?: number }>
}

let tokenCache: (Credentials & { token: Promise<Token> }) | undefined

function getCredentials(): Credentials | null {
  const clientId = process.env.IGDB_CLIENT_ID?.trim()
  const clientSecret = process.env.IGDB_CLIENT_SECRET?.trim()
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

export function isIgdbConfigured(): boolean {
  return getCredentials() !== null
}

async function requestToken({ clientId, clientSecret }: Credentials): Promise<Token> {
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'client_credentials',
  })
  const startedAt = Date.now()
  const response = await fetch(`https://id.twitch.tv/oauth2/token?${params}`, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new Error('Twitch token request failed')
  })
  if (!response.ok) throw new Error(`Twitch token request returned HTTP ${response.status}`)
  const { access_token, expires_in } = await response.json() as { access_token?: string; expires_in?: number }
  if (!access_token || !expires_in) throw new Error('Twitch returned an invalid app access token')
  return { value: access_token, expiresAt: startedAt + (expires_in - 60) * 1000 }
}

async function getToken(credentials: Credentials): Promise<Token> {
  const current = tokenCache
  if (current?.clientId === credentials.clientId && current.clientSecret === credentials.clientSecret) {
    const token = await current.token
    if (token.expiresAt > Date.now()) return token
    // Another request may already have started refreshing this token.
    if (tokenCache !== current) return getToken(credentials)
  }

  const entry = { ...credentials, token: requestToken(credentials) }
  tokenCache = entry
  try {
    return await entry.token
  } catch (error) {
    if (tokenCache === entry) tokenCache = undefined
    throw error
  }
}

export async function igdbQuery<T>(endpoint: Endpoint, apicalypse: string): Promise<T[]> {
  const credentials = getCredentials()
  if (!credentials) throw new ImporterUserError('IGDB is not configured', 503)
  const token = await getToken(credentials)
  const response = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
    method: 'POST',
    headers: {
      'Client-ID': credentials.clientId,
      Authorization: `Bearer ${token.value}`,
      Accept: 'application/json',
      'Content-Type': 'text/plain',
    },
    body: apicalypse,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  if (response.status === 401 && (await tokenCache?.token) === token) tokenCache = undefined
  if (!response.ok) throw new Error(`IGDB returned HTTP ${response.status}`)
  return response.json() as Promise<T[]>
}

export function igdbImageUrl(imageId?: string | null, size = 't_cover_big'): string | null {
  return imageId ? `https://images.igdb.com/igdb/image/upload/${size}/${encodeURIComponent(imageId)}.jpg` : null
}

function searchClause(query: string) {
  return `search ${JSON.stringify(query)};`
}

function boundedLimit(limit: number) {
  return Number.isInteger(limit) ? Math.min(120, Math.max(1, limit)) : 25
}

export async function searchIgdbCollections(query: string): Promise<ImporterCollection[]> {
  const matches = await Promise.allSettled([
    igdbQuery<NamedEntry>('franchises', `fields name; where name ~ *${JSON.stringify(query)}*; limit 10;`),
    igdbQuery<NamedEntry>('collections', `fields name; ${searchClause(query)} limit 10;`),
  ])
  return [
    { id: `igdb-search:${query}`, title: `IGDB Games: '${query}'`, subtitle: 'Search the IGDB catalog' },
    ...matches.flatMap((result, index) => {
      const kind = index === 0 ? 'franchise' : 'collection'
      return result.status === 'fulfilled' ? result.value.map(({ id, name }) => ({
        id: `igdb-${kind}:${id}`, title: name, subtitle: `IGDB ${kind}`,
      })) : []
    }),
  ]
}

export async function fetchIgdbGames(collectionId: string, limit: number): Promise<ImportedItemDraft[]> {
  const match = /^igdb-(search|franchise|collection):([^\r\n]{1,120})$/.exec(collectionId)
  if (!match) throw new ImporterUserError('Invalid IGDB collection')
  const [, kind, value] = match
  let filter = searchClause(value)
  if (kind !== 'search') {
    if (!/^[1-9]\d{0,9}$/.test(value)) throw new ImporterUserError('Invalid IGDB collection')
    filter = kind === 'franchise'
      ? `where franchise = ${value} | franchises = (${value}); sort first_release_date asc;`
      : `where collections = (${value}); sort first_release_date asc;`
  }
  const entries = await igdbQuery<IgdbGame>(
    'games', `fields name, cover.image_id, first_release_date, genres.name, url; ${filter} limit ${boundedLimit(limit)};`,
  )
  return entries.map((game) => {
    const year = game.first_release_date ? new Date(game.first_release_date * 1000).getUTCFullYear() : null
    const mediaUrl = game.url && isSafeMediaUrl(game.url) ? game.url : null
    return {
      title: game.name,
      subtitle: year ? String(year) : 'IGDB Game',
      tags: game.genres?.map(({ name }) => name).slice(0, 30) ?? [],
      imageUrl: igdbImageUrl(game.cover?.image_id),
      mediaType: mediaUrl ? 'link' : 'none',
      mediaUrl,
      sourceProvider: 'games',
      sourceExternalId: `igdb:${game.id}`,
    }
  })
}

export async function searchIgdbGamesForCharacters(query: string): Promise<ImporterCollection[]> {
  const entries = await igdbQuery<IgdbGame>(
    'games', `fields name, cover.image_id; ${searchClause(query)} limit 10;`,
  )
  const gameIds = entries.map((game) => game.id).filter((id) => Number.isSafeInteger(id) && id > 0)
  if (!gameIds.length) return []

  const characterRefs = await igdbQuery<IgdbCharacterGamesRef>(
    'characters', `fields games; where games = (${gameIds.join(',')}); limit 500;`,
  )
  const counts = new Map<number, number>()
  for (const character of characterRefs) {
    for (const ref of character.games ?? []) {
      const gameId = typeof ref === 'number' ? ref : ref?.id
      if (typeof gameId === 'number' && Number.isSafeInteger(gameId)) {
        counts.set(gameId, (counts.get(gameId) ?? 0) + 1)
      }
    }
  }

  return entries
    .filter((game) => (counts.get(game.id) ?? 0) > 0)
    .map((game) => ({
      id: `igdb-chars:${game.id}`,
      title: `${game.name} · Characters`,
      subtitle: 'IGDB characters',
      imageUrl: igdbImageUrl(game.cover?.image_id),
      itemCountHint: counts.get(game.id),
    }))
}

export async function fetchIgdbCharactersForGame(gameId: number, limit: number): Promise<ImportedItemDraft[]> {
  if (!Number.isSafeInteger(gameId) || gameId < 1) throw new ImporterUserError('Invalid IGDB game')
  const entries = await igdbQuery<IgdbCharacter>(
    'characters', `fields name, mug_shot.image_id, akas, games.name; where games = (${gameId}); limit ${boundedLimit(limit)};`,
  )
  return entries.map((character) => ({
    title: character.name,
    subtitle: [...(character.games?.map(({ name }) => name) ?? []), ...(character.akas ?? [])].join(' · ').slice(0, 300),
    tags: character.games?.map(({ name }) => name).slice(0, 30) ?? [],
    imageUrl: igdbImageUrl(character.mug_shot?.image_id),
    mediaType: 'none',
    mediaUrl: null,
    sourceProvider: 'game-worlds',
    sourceExternalId: `igdb:${character.id}`,
  }))
}
