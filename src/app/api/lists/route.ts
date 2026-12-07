import { and, count, desc, eq, sql } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import { nanoid } from 'nanoid'
import { db, ensureDbReady, writeTransaction } from '@/db'
import { publicRankingListColumns, rankingItems, rankingLists } from '@/db/schema'
import { checkRateLimit } from '@/lib/rate-limit'
import { revalidateList } from '@/lib/revalidate-list'
import { createListSchema, invalidInput, listQuerySchema, readJson, serverError } from '@/lib/validation'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const parsed = listQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success) return invalidInput(parsed.error)

  try {
    await ensureDbReady()
    const { q, category, sort, limit } = parsed.data
    const lists = await db.select({ ...publicRankingListColumns, itemCount: count(rankingItems.id) })
      .from(rankingLists)
      .leftJoin(rankingItems, eq(rankingItems.listId, rankingLists.id))
      .where(and(
        eq(rankingLists.isPublic, true),
        category ? eq(rankingLists.category, category) : undefined,
        q ? sql`(instr(lower(${rankingLists.title}), lower(${q})) > 0 OR instr(lower(${rankingLists.description}), lower(${q})) > 0)` : undefined,
      ))
      .groupBy(rankingLists.id)
      .orderBy(
        ...(sort === 'popular' ? [desc(rankingLists.playsCount)] : []),
        desc(rankingLists.createdAt), rankingLists.slug,
      )
      .limit(limit)
    return Response.json({ lists })
  } catch (error) {
    return serverError('browse lists', error)
  }
}

export async function POST(request: Request) {
  const limited = checkRateLimit(request, { bucket: 'lists', limit: 15, windowMs: 15 * 60 * 1000 })
  if (limited) return limited

  const parsed = createListSchema.safeParse(await readJson(request))
  if (!parsed.success) return invalidInput(parsed.error)

  try {
    await ensureDbReady()
    const { items, ...metadata } = parsed.data
    const id = nanoid()
    const slugBase = metadata.title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').slice(0, 100).replace(/^-|-$/g, '') || 'list'
    const slug = `${slugBase}-${nanoid(5)}`
    const editToken = nanoid(24)
    const editTokenHash = createHash('sha256').update(editToken).digest('hex')
    const now = new Date()
    const list = await writeTransaction(async (tx) => {
      const [created] = await tx.insert(rankingLists).values({
        ...metadata, id, slug, editTokenHash, createdAt: now, updatedAt: now,
      }).returning(publicRankingListColumns)
      // Keep parameter counts low for SQLite and libSQL deployments.
      for (let offset = 0; offset < items.length; offset += 50) {
        await tx.insert(rankingItems).values(items.slice(offset, offset + 50).map((item, index) => ({
          ...item, id: nanoid(), listId: id, position: offset + index,
        })))
      }
      return created
    })
    revalidateList(slug)
    return Response.json({ list: { ...list, itemCount: items.length }, editToken }, { status: 201 })
  } catch (error) {
    return serverError('create list', error)
  }
}
