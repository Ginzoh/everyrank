import { revalidatePath } from 'next/cache'
import { eq, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { ensureDbReady, writeTransaction } from '@/db'
import { rankingItems, rankingLists, rankingResults } from '@/db/schema'
import { enforceRateLimit } from '@/lib/rate-limit'
import { signResultToken } from '@/lib/result-token'
import { apiError, createResultSchema, invalidInput, readJson, serverError } from '@/lib/validation'

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, { bucket: 'results', limit: 60, windowMs: 15 * 60 * 1000 })
  if (limited) return limited

  const parsed = createResultSchema.safeParse(await readJson(request))
  if (!parsed.success) return invalidInput(parsed.error)

  try {
    await ensureDbReady()
    const { listSlug, ...payload } = parsed.data
    const created = await writeTransaction(async (tx) => {
      const [list] = await tx.select({ id: rankingLists.id }).from(rankingLists).where(eq(rankingLists.slug, listSlug))
      if (!list) return { error: apiError(404, 'List not found') }
      const items = await tx.select({ id: rankingItems.id }).from(rankingItems).where(eq(rankingItems.listId, list.id))
      const itemIds = new Set(items.map(({ id }) => id))
      const submittedIds = payload.rankedItems.flatMap(({ itemIds }) => itemIds).concat(payload.unrankedIds)
      if (submittedIds.some((id) => !itemIds.has(id))) {
        return { error: apiError(400, 'Every result item must belong to this list') }
      }
      const id = nanoid(10)
      const [result] = await tx.insert(rankingResults).values({
        ...payload, id, listId: list.id, createdAt: new Date(),
      }).returning()
      await tx.update(rankingLists).set({ playsCount: sql`${rankingLists.playsCount} + 1` })
        .where(eq(rankingLists.id, list.id))
      return { id, result }
    })
    if ('error' in created) return created.error

    try {
      revalidatePath('/')
      revalidatePath(`/r/${listSlug}`)
    } catch {
      // Ignore outside Next.js request lifecycle (e.g. direct unit tests)
    }

    const updateToken = signResultToken(created.id)
    return Response.json({ id: created.id, result: created.result, updateToken }, { status: 201 })
  } catch (error) {
    return serverError('save result', error)
  }
}
