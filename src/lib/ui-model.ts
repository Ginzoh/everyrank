import type { rankingItems, rankingLists } from '@/db/schema'
import type { RankingAlgorithm, RankingResult } from '@/lib/ranking'

export type Item = typeof rankingItems.$inferSelect
export type ListInfo = Omit<
  typeof rankingLists.$inferSelect,
  'editTokenHash' | 'createdAt' | 'updatedAt'
>
export type Draft = Omit<Item, 'id' | 'position' | 'listId'> & { id?: string }
export type ListSummary = ListInfo & {
  itemCount: number
  created: number
  thumbnails: Pick<Item, 'title' | 'imageUrl'>[]
}
export type Outcome = RankingResult & {
  algorithm: RankingAlgorithm
  comparisonsCount: number
  authorName: string
}
export const categories = [
  'anime',
  'music',
  'games',
  'movies',
  'tv',
  'custom',
] as const
export const categoryLabels: Record<(typeof categories)[number], string> = {
  anime: 'Anime',
  music: 'Music',
  games: 'Games',
  movies: 'Movies',
  tv: 'TV Shows',
  custom: 'Custom',
}
export const modes = {
  ford_johnson: 'Optimal Exact',
  merge_ties: 'Allow Ties',
  top_k: 'Quick Top-K',
} as const
export function initials(title: string) {
  return (
    title
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => Array.from(word)[0])
      .join('')
      .toUpperCase() || '•'
  )
}
export function hue(title: string) {
  return Array.from(title).reduce(
    (n, c) => (n * 31 + c.charCodeAt(0)) % 360,
    221,
  )
}
export function itemKey(item: Draft) {
  return item.sourceProvider && item.sourceExternalId
    ? JSON.stringify([item.sourceProvider, item.sourceExternalId])
    : JSON.stringify([
        item.title.trim().toLowerCase(),
        item.subtitle.trim().toLowerCase(),
      ])
}
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const data = await response.json()
  if (!response.ok) {
    const issue = data.issues?.[0]
    throw new Error(
      issue
        ? [issue.path.join('.'), issue.message].join(' · ')
        : data.error || 'Request failed',
    )
  }
  return data as T
}
export function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Please try again.'
}
