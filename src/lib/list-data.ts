import { cache } from 'react'
import { and, count, desc, eq, lt } from 'drizzle-orm'
import { db, ensureDbReady } from '@/db'
import {
  publicRankingListColumns,
  rankingItems,
  rankingLists,
  rankingResults,
} from '@/db/schema'
import type { ListSummary } from './ui-model'
import { computeCommunityRanking } from './community-ranking'

export async function publicLists(): Promise<ListSummary[]> {
  await ensureDbReady()
  const [lists, images] = await db.batch([
    db
      .select({
        ...publicRankingListColumns,
        itemCount: count(rankingItems.id),
      })
      .from(rankingLists)
      .leftJoin(rankingItems, eq(rankingLists.id, rankingItems.listId))
      .where(eq(rankingLists.isPublic, true))
      .groupBy(rankingLists.id)
      .orderBy(
        desc(rankingLists.playsCount),
        desc(rankingLists.createdAt),
        rankingLists.title,
      ),
    db
      .select({
        listId: rankingItems.listId,
        title: rankingItems.title,
        imageUrl: rankingItems.imageUrl,
      })
      .from(rankingItems)
      .innerJoin(rankingLists, eq(rankingLists.id, rankingItems.listId))
      .where(and(eq(rankingLists.isPublic, true), lt(rankingItems.position, 4)))
      .orderBy(rankingItems.position),
  ])
  const covers = new Map<string, ListSummary['thumbnails']>()
  for (const { listId, ...image } of images) {
    const group = covers.get(listId) ?? []
    group.push(image)
    covers.set(listId, group)
  }
  return lists.map((list) => ({
    ...list,
    created: list.createdAt.getTime(),
    thumbnails: covers.get(list.id) ?? [],
  }))
}

export const readList = cache(async (slug: string) => {
  await ensureDbReady()
  const [[list], rows] = await db.batch([
    db
      .select(publicRankingListColumns)
      .from(rankingLists)
      .where(eq(rankingLists.slug, slug)),
    db
      .select({ item: rankingItems })
      .from(rankingItems)
      .innerJoin(rankingLists, eq(rankingItems.listId, rankingLists.id))
      .where(eq(rankingLists.slug, slug))
      .orderBy(rankingItems.position),
  ])
  return list ? { list, items: rows.map((row) => row.item) } : null
})

export const readCommunityRanking = cache(async (slug: string) => {
  // readList initializes the database and selects only public list fields.
  const data = await readList(slug)
  if (!data) return null
  const results = await db.select({ rankedItems: rankingResults.rankedItems })
    .from(rankingResults)
    .where(eq(rankingResults.listId, data.list.id))

  return { ...data, community: computeCommunityRanking(results, data.items.map(({ id }) => id)) }
})

export const readResult = cache(async (id: string) => {
  await ensureDbReady()
  const [row] = await db
    .select({ slug: rankingLists.slug, result: rankingResults })
    .from(rankingResults)
    .innerJoin(rankingLists, eq(rankingLists.id, rankingResults.listId))
    .where(eq(rankingResults.id, id))
  if (!row) return null
  const data = await readList(row.slug)
  return (
    data && {
      ...data,
      outcome: { ...row.result, entries: row.result.rankedItems },
    }
  )
})
