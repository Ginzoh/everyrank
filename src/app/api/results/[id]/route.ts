import { revalidatePath } from 'next/cache'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, ensureDbReady } from '@/db'
import { publicRankingListColumns, rankingItems, rankingLists, rankingResults } from '@/db/schema'
import { verifyResultToken } from '@/lib/result-token'
import { apiError, invalidInput, readJson, resultIdSchema, serverError } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const patchResultSchema = z.object({
  authorName: z.string().trim().max(120).transform((name) => name || 'Anonymous'),
  updateToken: z.string().trim().min(1).max(256),
})

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = resultIdSchema.safeParse((await params).id)
  if (!id.success) return invalidInput(id.error)

  try {
    await ensureDbReady()
    const [[row], items] = await db.batch([
      db.select({ result: rankingResults, list: publicRankingListColumns }).from(rankingResults)
        .innerJoin(rankingLists, eq(rankingLists.id, rankingResults.listId))
        .where(eq(rankingResults.id, id.data)),
      db.select({ item: rankingItems }).from(rankingItems)
        .innerJoin(rankingResults, eq(rankingResults.listId, rankingItems.listId))
        .where(eq(rankingResults.id, id.data)),
    ])
    if (!row) return apiError(404, 'Result not found')
    const itemsMap = Object.fromEntries(items.map(({ item }) => [item.id, item]))
    return Response.json({ ...row, itemsMap })
  } catch (error) {
    return serverError('read result', error)
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = resultIdSchema.safeParse((await params).id)
  if (!id.success) return invalidInput(id.error)

  const parsed = patchResultSchema.safeParse(await readJson(request))
  if (!parsed.success) return invalidInput(parsed.error)

  if (!verifyResultToken(id.data, parsed.data.updateToken)) {
    return apiError(403, 'Invalid result update token')
  }

  try {
    await ensureDbReady()
    const [updated] = await db
      .update(rankingResults)
      .set({ authorName: parsed.data.authorName })
      .where(eq(rankingResults.id, id.data))
      .returning()
    if (!updated) return apiError(404, 'Result not found')

    try {
      revalidatePath(`/result/${id.data}`)
    } catch {
      // Ignore outside Next.js request lifecycle
    }

    return Response.json({ result: updated })
  } catch (error) {
    return serverError('update result', error)
  }
}
