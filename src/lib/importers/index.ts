import { anilist, anilistThemes, anilistUser } from './anilist'
import { games } from './games'
import { gameWorlds } from './game-worlds'
import { moviesTv } from './screen'
import { screenCharacters } from './screen-characters'
import { deezer } from './deezer'
import { itunes } from './itunes'
import { pokeapi } from './pokeapi'
import type { ImporterPlugin } from './types'

export type { ImportedItemDraft, ImporterCollection, ImporterFilterOption, ImporterPlugin } from './types'

export const importers: readonly ImporterPlugin[] = [
  anilist, anilistThemes, anilistUser, games, gameWorlds, moviesTv, screenCharacters, deezer, itunes, pokeapi,
]

export function getImporter(id: string): ImporterPlugin | undefined {
  return importers.find((plugin) => plugin.id === id)
}

export function getImporterMetadata() {
  return importers.map(({ id, name, description, category, badge, searchPlaceholder, supportsItemSearch, filters }) => ({
    id,
    name,
    description,
    category,
    badge,
    searchPlaceholder,
    supportsItemSearch: Boolean(supportsItemSearch),
    filters: filters ?? [],
  }))
}
