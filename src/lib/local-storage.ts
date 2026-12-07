import type { Outcome } from './ui-model'

export type CreatedList = { slug: string; title: string; editToken: string }
export type SavedProgress = {
  serialized: string
  tags: string[]
  updatedAt: number
  runId: string
}
export type RecentResult = {
  key: string
  slug: string
  title: string
  outcome: Outcome
  id?: string
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem('everyrank:' + key)
    if (!raw) return fallback
    const value = JSON.parse(raw)
    if (value === null || (Array.isArray(fallback) && !Array.isArray(value)))
      return fallback
    return value as T
  } catch {
    return fallback
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem('everyrank:' + key)
    else localStorage.setItem('everyrank:' + key, JSON.stringify(value))
  } catch {
    /* The current session remains usable when storage is unavailable. */
  }
}
export const createdLists = () =>
  read<CreatedList[]>('createdLists', []).filter(
    (row) =>
      row && typeof row.slug === 'string' && typeof row.editToken === 'string',
  )
export function rememberList(list: CreatedList) {
  write('createdLists', [
    list,
    ...createdLists().filter((row) => row.slug !== list.slug),
  ])
}
export const progressFor = (slug: string) =>
  read<SavedProgress | null>('progress:' + slug, null)
export const saveProgress = (slug: string, progress: SavedProgress | null) =>
  write('progress:' + slug, progress)
export const recentResults = () =>
  read<RecentResult[]>('recentResults', []).filter(
    (row) => row?.outcome && Array.isArray(row.outcome.entries),
  )
export function rememberResult(result: RecentResult) {
  write(
    'recentResults',
    [result, ...recentResults().filter((row) => row.key !== result.key)].slice(
      0,
      20,
    ),
  )
}
