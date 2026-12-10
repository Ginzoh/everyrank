import { cache } from 'react'
import { and, count, desc, eq, inArray, lt, sql } from 'drizzle-orm'
import { db, ensureDbReady } from '@/db'
import {
  publicRankingListColumns,
  rankingItems,
  rankingLists,
  rankingResults,
} from '@/db/schema'
import type { ListSummary } from './ui-model'
import { computeCommunityRanking } from './community-ranking'

export type PublicListsPage = {
  lists: ListSummary[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
}

export async function browsePublicLists({
  q,
  category,
  sort = 'popular',
  page = 1,
  limit = 24,
}: {
  q?: string
  category?: ListSummary['category']
  sort?: 'popular' | 'recent'
  page?: number
  limit?: number
} = {}): Promise<PublicListsPage> {
  await ensureDbReady()
  const offset = (page - 1) * limit
  const filter = and(
    eq(rankingLists.isPublic, true),
    category ? eq(rankingLists.category, category) : undefined,
    q ? sql`(instr(lower(${rankingLists.title}), lower(${q})) > 0 OR instr(lower(${rankingLists.description}), lower(${q})) > 0)` : undefined,
  )
  const [[{ total }], rows] = await db.batch([
    db.select({ total: count() }).from(rankingLists).where(filter),
    db
      .select({
        ...publicRankingListColumns,
        itemCount: db.$count(rankingItems, eq(rankingItems.listId, rankingLists.id)),
      })
      .from(rankingLists)
      .where(filter)
      .orderBy(
        ...(sort === 'popular' ? [desc(rankingLists.playsCount)] : []),
        desc(rankingLists.createdAt),
        rankingLists.slug,
      )
      .limit(limit)
      .offset(offset),
  ])
  const pageIds = rows.map(({ id }) => id)
  const images = pageIds.length ? await db
    .select({
      listId: rankingItems.listId,
      title: rankingItems.title,
      imageUrl: rankingItems.imageUrl,
    })
    .from(rankingItems)
    .where(and(inArray(rankingItems.listId, pageIds), lt(rankingItems.position, 4)))
    .orderBy(rankingItems.position) : []

  const covers = new Map<string, ListSummary['thumbnails']>()
  for (const { listId, ...image } of images) {
    const group = covers.get(listId) ?? []
    group.push(image)
    covers.set(listId, group)
  }
  const lists = rows.map((list) => ({
    ...list,
    created: list.createdAt.getTime(),
    thumbnails: covers.get(list.id) ?? [],
  }))
  return { lists, total, page, pageSize: limit, hasMore: offset + lists.length < total }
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
