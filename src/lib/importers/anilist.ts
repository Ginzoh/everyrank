import {
  cachedRequests,
  ImporterUserError,
  type ImportedItemDraft,
  type ImporterCollection,
  type ImporterPlugin,
} from './types'
import { fetchThemesForAnimes, type ThemeTypeFilter } from './animethemes'

const request = cachedRequests()
const mediaIdPattern = /^[1-9]\d{0,8}$/
const userCollectionPattern = /^[A-Za-z0-9_-]{1,50}:[^\r\n]{1,140}$/
const anilistUsernamePattern = /^[A-Za-z0-9_-]{1,50}$/

interface MediaTitle {
  english: string | null
  romaji: string | null
}

interface SearchMedia {
  id: number
  idMal: number | null
  title: MediaTitle
  format: string | null
  seasonYear: number | null
  coverImage: { large: string | null } | null
  characters?: { pageInfo: { total: number | null } | null } | null
}

interface CharacterEdge {
  role: 'MAIN' | 'SUPPORTING' | 'BACKGROUND'
  node: { id: number; name: { full: string | null }; image: { large: string | null } | null } | null
}

interface MediaCharacters {
  title: MediaTitle
  characters: { pageInfo: { hasNextPage: boolean }; edges: Array<CharacterEdge | null> }
}

interface UserListMedia {
  id: number
  idMal: number | null
  title: MediaTitle
  format: string | null
  seasonYear: number | null
  genres: string[] | null
  coverImage: { large: string | null } | null
}

interface UserListEntry {
  status: 'CURRENT' | 'PLANNING' | 'COMPLETED' | 'DROPPED' | 'PAUSED' | 'REPEATING'
  score: number | null
  updatedAt: number | null
  media: UserListMedia | null
}

interface UserAnimeList {
  name: string
  isCustomList: boolean
  status: UserListEntry['status'] | null
  entries: UserListEntry[]
}

interface UserCollectionResponse {
  MediaListCollection: {
    lists: UserAnimeList[]
  } | null
}

async function graphql<T>(query: string, variables: Record<string, string | number>): Promise<T> {
  const response = await request<{ data?: T; errors?: Array<{ message?: string; status?: number }> }>(
    'https://graphql.anilist.co',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    },
  )
  if (!response.data || response.errors?.length) {
    const msg = response.errors?.[0]?.message || 'AniList returned a GraphQL error'
    throw new Error(msg)
  }
  return response.data
}

const titleOf = ({ english, romaji }: MediaTitle) => english || romaji || 'Untitled'
const roleLabels = { MAIN: 'Main', SUPPORTING: 'Supporting', BACKGROUND: 'Background' } as const
const statusLabels: Record<UserListEntry['status'], string> = {
  CURRENT: 'Watching',
  COMPLETED: 'Completed',
  REPEATING: 'Rewatching',
  PAUSED: 'Paused',
  DROPPED: 'Dropped',
  PLANNING: 'Planning',
}

async function fetchUserCollection(username: string): Promise<UserAnimeList[]> {
  try {
    const { MediaListCollection } = await graphql<UserCollectionResponse>(
      `
        query UserAnimeLists($userName: String!) {
          MediaListCollection(userName: $userName, type: ANIME) {
            lists {
              name
              isCustomList
              status
              entries {
                status
                score(format: POINT_10_DECIMAL)
                updatedAt
                media {
                  id
                  idMal
                  title { english romaji }
                  format
                  seasonYear
                  genres
                  coverImage { large }
                }
              }
            }
          }
        }
      `,
      { userName: username },
    )
    return MediaListCollection?.lists ?? []
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (/404|not found|user/i.test(message)) {
      throw new ImporterUserError(`AniList user '${username}' was not found or their list is private.`, 404)
    }
    throw error
  }
}

export const anilist: ImporterPlugin = {
  id: 'anilist',
  name: 'Anime & Manga Characters',
  description: 'Find an anime or manga and import its characters with portraits and roles.',
  category: 'anime',
  badge: 'AniList Characters',
  searchPlaceholder: 'Search for an anime or manga',
  collectionIdPattern: mediaIdPattern,
  filters: [
    {
      id: 'role',
      label: 'Character role',
      options: [
        { value: 'ALL', label: 'All Roles' },
        { value: 'MAIN', label: 'Main Characters' },
        { value: 'SUPPORTING', label: 'Supporting' },
        { value: 'MAIN_SUPPORTING', label: 'Main + Supporting' },
      ],
    },
    {
      id: 'limit',
      label: 'Character limit',
      options: [25, 50, 75].map((count) => ({ value: String(count), label: String(count) })),
    },
  ],
  async searchCollections(query) {
    if (!query.trim()) return []
    const { Page } = await graphql<{ Page: { media: SearchMedia[] } }>(
      `
        query SearchMedia($search: String!) {
          Page(perPage: 12) {
            media(search: $search, sort: POPULARITY_DESC, isAdult: false) {
              id idMal title { english romaji } format seasonYear coverImage { large }
              characters { pageInfo { total } }
            }
          }
        }
      `,
      { search: query.trim() },
    )
    return Page.media.map((media) => ({
      id: String(media.id),
      title: titleOf(media.title),
      subtitle: [media.format?.replaceAll('_', ' '), media.seasonYear].filter(Boolean).join(' · '),
      imageUrl: media.coverImage?.large ?? null,
      itemCountHint: media.characters?.pageInfo?.total ?? undefined,
    }))
  },
  async fetchItems(collectionId, filters) {
    if (!mediaIdPattern.test(collectionId)) throw new Error('Invalid AniList collection')
    const role = filters?.role ?? 'ALL'
    const limit = Number(filters?.limit ?? 50)
    const singleRole = role === 'MAIN' || role === 'SUPPORTING'
    const items: ImportedItemDraft[] = []
    const seen = new Set<number>()

    for (let page = 1; page <= 2 && items.length < limit; page++) {
      const { Media } = await graphql<{ Media: MediaCharacters | null }>(
        `
          query MediaCharacters($id: Int!, $page: Int!${singleRole ? ', $role: CharacterRole!' : ''}) {
            Media(id: $id) {
              title { english romaji }
              characters(page: $page, perPage: 50, sort: FAVOURITES_DESC${singleRole ? ', role: $role' : ''}) {
                pageInfo { hasNextPage }
                edges { role node { id name { full } image { large } } }
              }
            }
          }
        `,
        { id: Number(collectionId), page, ...(singleRole ? { role } : {}) },
      )
      if (!Media) break
      const mediaTitle = titleOf(Media.title)
      for (const edge of Media.characters.edges) {
        const character = edge?.node
        if (!edge || !character?.name.full || seen.has(character.id)) continue
        if (singleRole && edge.role !== role) continue
        if (role === 'MAIN_SUPPORTING' && edge.role !== 'MAIN' && edge.role !== 'SUPPORTING') continue
        const roleLabel = roleLabels[edge.role]
        items.push({
          title: character.name.full,
          subtitle: `${roleLabel} · ${mediaTitle}`,
          tags: [roleLabel, mediaTitle],
          imageUrl: character.image?.large ?? null,
          mediaType: 'none',
          mediaUrl: null,
          sourceProvider: 'anilist',
          sourceExternalId: String(character.id),
        })
        seen.add(character.id)
        if (items.length >= limit) break
      }
      if (!Media.characters.pageInfo.hasNextPage) break
    }
    return items
  },
}

export const anilistThemes: ImporterPlugin = {
  id: 'anilist-themes',
  name: 'Anime Openings & Endings',
  description: 'Search any anime on AniList and import its openings and endings with playable audio previews.',
  category: 'anime',
  badge: 'AniList OP/ED',
  searchPlaceholder: 'Search for an anime (e.g. Attack on Titan, Naruto)',
  collectionIdPattern: mediaIdPattern,
  filters: [
    {
      id: 'themeType',
      label: 'Theme type',
      options: [
        { value: 'ALL', label: 'Openings & Endings' },
        { value: 'OP', label: 'Openings (OP) only' },
        { value: 'ED', label: 'Endings (ED) only' },
      ],
    },
  ],
  async searchCollections(query) {
    if (!query.trim()) return []
    const { Page } = await graphql<{ Page: { media: SearchMedia[] } }>(
      `
        query SearchAnime($search: String!) {
          Page(perPage: 12) {
            media(search: $search, type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
              id idMal title { english romaji } format seasonYear coverImage { large }
            }
          }
        }
      `,
      { search: query.trim() },
    )
    return Page.media.map((media) => ({
      id: String(media.id),
      title: titleOf(media.title),
      subtitle: [media.format?.replaceAll('_', ' '), media.seasonYear].filter(Boolean).join(' · '),
      imageUrl: media.coverImage?.large ?? null,
    }))
  },
  async fetchItems(collectionId, filters) {
    if (!mediaIdPattern.test(collectionId)) throw new Error('Invalid AniList anime ID')
    const themeType = (filters?.themeType ?? 'ALL') as ThemeTypeFilter
    const { Media } = await graphql<{ Media: SearchMedia | null }>(
      `
        query AnimeById($id: Int!) {
          Media(id: $id, type: ANIME) {
            id idMal title { english romaji } format seasonYear coverImage { large }
          }
        }
      `,
      { id: Number(collectionId) },
    )
    if (!Media) return []
    const result = await fetchThemesForAnimes(
      [
        {
          anilistId: Media.id,
          idMal: Media.idMal,
          title: titleOf(Media.title),
          imageUrl: Media.coverImage?.large ?? null,
        },
      ],
      themeType,
    )
    return result.items
  },
}

export const anilistUser: ImporterPlugin = {
  id: 'anilist-user',
  name: 'Your AniList Library',
  description: 'Enter a public AniList username to pick all or some of their anime, or batch-import their openings and endings.',
  category: 'anime',
  badge: 'My AniList',
  searchPlaceholder: 'Enter an AniList username',
  collectionIdPattern: userCollectionPattern,
  filters: [
    {
      id: 'sort',
      label: 'Sort anime by',
      options: [
        { value: 'SCORE', label: 'Highest Score' },
        { value: 'TITLE', label: 'Title A–Z' },
        { value: 'UPDATED', label: 'Recently Updated' },
      ],
    },
    {
      id: 'minScore',
      label: 'Minimum score',
      options: [
        { value: '0', label: 'Any Score' },
        { value: '7', label: '7+ / 10' },
        { value: '8', label: '8+ / 10' },
        { value: '9', label: '9+ / 10' },
      ],
    },
  ],
  async searchCollections(query) {
    const username = query.trim().replace(/^@/, '')
    if (!username) return []
    if (!anilistUsernamePattern.test(username)) {
      throw new ImporterUserError('Enter a valid AniList username (letters, numbers, hyphens, or underscores).', 400)
    }
    const lists = await fetchUserCollection(username)
    if (lists.length === 0) return []

    const dedupeCount = (entries: UserListEntry[]) =>
      new Set(entries.map((e) => e.media?.id).filter((id): id is number => id != null)).size

    const allEntries = lists.flatMap((l) => l.entries)
    const watchedWatchingEntries = allEntries.filter(
      (e) => e.status === 'COMPLETED' || e.status === 'CURRENT' || e.status === 'REPEATING',
    )

    const collections: ImporterCollection[] = []
    const watchedCount = dedupeCount(watchedWatchingEntries)
    if (watchedCount > 0) {
      collections.push({
        id: `${username}:__watched_watching__`,
        title: 'Completed & Watching',
        subtitle: `${username} · Active & finished anime`,
        imageUrl: watchedWatchingEntries.find((e) => e.media?.coverImage?.large)?.media?.coverImage?.large ?? null,
        itemCountHint: watchedCount,
      })
    }

    const totalCount = dedupeCount(allEntries)
    if (totalCount > 0) {
      collections.push({
        id: `${username}:__all__`,
        title: 'All Anime on List',
        subtitle: `${username} · All lists combined`,
        imageUrl: allEntries.find((e) => e.media?.coverImage?.large)?.media?.coverImage?.large ?? null,
        itemCountHint: totalCount,
      })
    }

    const seenNames = new Set<string>()
    for (const list of lists) {
      const count = dedupeCount(list.entries)
      if (count === 0 || seenNames.has(list.name)) continue
      seenNames.add(list.name)
      collections.push({
        id: `${username}:list:${list.name}`,
        title: list.name,
        subtitle: `${username} · ${list.isCustomList ? 'Custom list' : 'Status list'}`,
        imageUrl: list.entries.find((e) => e.media?.coverImage?.large)?.media?.coverImage?.large ?? null,
        itemCountHint: count,
      })
    }

    return collections
  },
  async fetchItems(collectionId, filters) {
    if (!userCollectionPattern.test(collectionId)) throw new Error('Invalid AniList user list')
    const sep = collectionId.indexOf(':')
    const username = collectionId.slice(0, sep)
    const listKey = collectionId.slice(sep + 1)
    if (!anilistUsernamePattern.test(username)) throw new Error('Invalid AniList username')

    const lists = await fetchUserCollection(username)
    let entries: UserListEntry[] = []
    if (listKey === '__all__') {
      entries = lists.flatMap((l) => l.entries)
    } else if (listKey === '__watched_watching__') {
      entries = lists
        .flatMap((l) => l.entries)
        .filter((e) => e.status === 'COMPLETED' || e.status === 'CURRENT' || e.status === 'REPEATING')
    } else if (listKey.startsWith('list:')) {
      const targetName = listKey.slice('list:'.length)
      entries = lists.filter((l) => l.name === targetName).flatMap((l) => l.entries)
    } else {
      throw new Error('Unknown AniList collection key')
    }

    const minScore = Number(filters?.minScore ?? 0)
    const sort = filters?.sort ?? 'SCORE'

    // Deduplicate by media.id, keeping highest score / most recently updated entry
    const byMediaId = new Map<number, UserListEntry>()
    for (const entry of entries) {
      if (!entry.media) continue
      const existing = byMediaId.get(entry.media.id)
      if (!existing || (entry.score ?? 0) > (existing.score ?? 0)) {
        byMediaId.set(entry.media.id, entry)
      }
    }

    const filtered = [...byMediaId.values()].filter((entry) => (entry.score ?? 0) >= minScore)

    filtered.sort((a, b) => {
      if (sort === 'TITLE') {
        return titleOf(a.media!.title).localeCompare(titleOf(b.media!.title))
      }
      if (sort === 'UPDATED') {
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
      }
      const scoreDiff = (b.score ?? 0) - (a.score ?? 0)
      if (scoreDiff !== 0) return scoreDiff
      return titleOf(a.media!.title).localeCompare(titleOf(b.media!.title))
    })

    return filtered.map((entry) => {
      const media = entry.media!
      const statusLabel = statusLabels[entry.status] ?? entry.status
      const scoreLabel = entry.score && entry.score > 0 ? `★ ${entry.score}` : null
      const genres = (media.genres ?? []).slice(0, 3)
      return {
        title: titleOf(media.title),
        subtitle: [statusLabel, scoreLabel, media.seasonYear, media.format?.replaceAll('_', ' ')]
          .filter(Boolean)
          .join(' · '),
        tags: [statusLabel, ...genres],
        imageUrl: media.coverImage?.large ?? null,
        mediaType: 'none',
        mediaUrl: null,
        sourceProvider: 'anilist-user',
        sourceExternalId: String(media.id),
      }
    })
  },
}
