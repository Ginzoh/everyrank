import { createHash, timingSafeEqual } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { db, ensureDbReady, writeTransaction } from '@/db'
import { publicRankingListColumns, rankingItems, rankingLists } from '@/db/schema'
import { isAdminToken } from '@/lib/admin-token'
import { revalidateList } from '@/lib/revalidate-list'
import { deleteUnreferencedUploads } from '@/lib/uploads-cleanup'
import { apiError, editTokenSchema, invalidInput, readJson, serverError, slugSchema, updateListSchema } from '@/lib/validation'

const excluded = {
  position: sql`excluded.position`,
  title: sql`excluded.title`,
  subtitle: sql`excluded.subtitle`,
  tags: sql`excluded.tags`,
  imageUrl: sql`excluded.image_url`,
  mediaType: sql`excluded.media_type`,
  mediaUrl: sql`excluded.media_url`,
  sourceProvider: sql`excluded.source_provider`,
  sourceExternalId: sql`excluded.source_external_id`,
}

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ slug: string }> }
type ListChange = { response: Response; removedUrls?: (string | null)[] }

const itemUploadColumns = { id: rankingItems.id, imageUrl: rankingItems.imageUrl, mediaUrl: rankingItems.mediaUrl }

async function finishListChange(slug: string, { response, removedUrls }: ListChange) {
  if (removedUrls?.length) {
    await deleteUnreferencedUploads(removedUrls).catch((error: unknown) => {
      console.error('EveryRank: clean up removed list uploads', error)
    })
  }
  if (response.ok) revalidateList(slug)
  return response
}

function tokenMatches(token: string, hash: string): boolean {
  const actual = createHash('sha256').update(token).digest()
  const expected = Buffer.from(hash, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export async function GET(request: Request, { params }: Context) {
  const slug = slugSchema.safeParse((await params).slug)
  if (!slug.success) return invalidInput(slug.error)
  const verifyToken = new URL(request.url).searchParams.get('verifyToken')
  const token = editTokenSchema.safeParse(verifyToken)

  try {
    await ensureDbReady()
    const [[row], items] = await db.batch([
      db.select().from(rankingLists).where(eq(rankingLists.slug, slug.data)),
      db.select({ item: rankingItems }).from(rankingItems).innerJoin(rankingLists, eq(rankingLists.id, rankingItems.listId))
        .where(eq(rankingLists.slug, slug.data)).orderBy(rankingItems.position),
    ])
    if (!row) return apiError(404, 'List not found')
    const { editTokenHash, ...list } = row
    return Response.json({
      list: { ...list, itemCount: items.length }, items: items.map(({ item }) => item),
      ...(verifyToken !== null ? { canEdit: token.success && tokenMatches(token.data, editTokenHash) } : {}),
    })
  } catch (error) {
    return serverError('read list', error)
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const slug = slugSchema.safeParse((await params).slug)
  if (!slug.success) return invalidInput(slug.error)
  const parsed = updateListSchema.safeParse(await readJson(request))
  if (!parsed.success) return invalidInput(parsed.error)

  const { items, editToken, ...metadata } = parsed.data
  const token = editTokenSchema.safeParse(request.headers.get('x-edit-token') ?? editToken)
  if (!token.success) return apiError(401, 'An edit token is required')

  try {
    await ensureDbReady()
    const change = await writeTransaction<ListChange>(async (tx) => {
      const [existing] = await tx.select().from(rankingLists).where(eq(rankingLists.slug, slug.data))
      if (!existing) return { response: apiError(404, 'List not found') }
      if (!tokenMatches(token.data, existing.editTokenHash)) return { response: apiError(403, 'Invalid edit token') }

      const previous = items
        ? await tx.select(itemUploadColumns).from(rankingItems).where(eq(rankingItems.listId, existing.id))
        : []

      const [list] = await tx.update(rankingLists).set({ ...metadata, updatedAt: new Date() })
        .where(eq(rankingLists.id, existing.id)).returning(publicRankingListColumns)
      if (items) {
        const previousIds = new Set(previous.map(({ id }) => id))
        const retainedIds = new Set(items.flatMap(({ id }) => id && previousIds.has(id) ? [id] : []))
        const removedIds = [...previousIds].filter((id) => !retainedIds.has(id))
        if (removedIds.length) await tx.delete(rankingItems).where(inArray(rankingItems.id, removedIds))

        const rows = items.map(({ id, ...item }, position) => ({
          ...item, id: id && retainedIds.has(id) ? id : nanoid(), listId: existing.id, position,
        }))
        for (let offset = 0; offset < rows.length; offset += 50) {
          await tx.insert(rankingItems).values(rows.slice(offset, offset + 50)).onConflictDoUpdate({
            target: rankingItems.id,
            set: {
              position: excluded.position, title: excluded.title, subtitle: excluded.subtitle, tags: excluded.tags,
              imageUrl: excluded.imageUrl, mediaType: excluded.mediaType, mediaUrl: excluded.mediaUrl,
              sourceProvider: excluded.sourceProvider, sourceExternalId: excluded.sourceExternalId,
            },
            setWhere: eq(rankingItems.listId, existing.id),
          })
        }
      }

      const savedItems = await tx.select().from(rankingItems).where(eq(rankingItems.listId, list.id)).orderBy(rankingItems.position)
      const previousUrls = [existing.coverImage, ...previous.flatMap(({ imageUrl, mediaUrl }) => [imageUrl, mediaUrl])]
      const retainedUrls = new Set([list.coverImage, ...savedItems.flatMap(({ imageUrl, mediaUrl }) => [imageUrl, mediaUrl])])
      return {
        response: Response.json({ list: { ...list, itemCount: savedItems.length }, items: savedItems }),
        removedUrls: previousUrls.filter((url) => url && !retainedUrls.has(url)),
      }
    })
    return await finishListChange(slug.data, change)
  } catch (error) {
    return serverError('edit list', error)
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const slug = slugSchema.safeParse((await params).slug)
  if (!slug.success) return invalidInput(slug.error)
  const editToken = request.headers.get('x-edit-token')
  const token = editTokenSchema.safeParse(editToken)
  const adminToken = request.headers.get('x-admin-token')
  const isAdmin = isAdminToken(adminToken) || isAdminToken(editToken)
  if (!token.success && !isAdmin) {
    return adminToken ? apiError(403, 'Invalid admin token') : apiError(401, 'An edit token is required')
  }

  try {
    await ensureDbReady()
    const change = await writeTransaction<ListChange>(async (tx) => {
      const [list] = await tx.select().from(rankingLists).where(eq(rankingLists.slug, slug.data))
      if (!list) return { response: apiError(404, 'List not found') }
      if (!isAdmin && (!token.success || !tokenMatches(token.data, list.editTokenHash))) {
        return { response: apiError(403, 'Invalid edit token') }
      }
      const items = await tx.select(itemUploadColumns).from(rankingItems).where(eq(rankingItems.listId, list.id))
      await tx.delete(rankingLists).where(eq(rankingLists.id, list.id))
      return {
        response: Response.json({ deleted: true }),
        removedUrls: [list.coverImage, ...items.flatMap(({ imageUrl, mediaUrl }) => [imageUrl, mediaUrl])],
      }
    })
    return await finishListChange(slug.data, change)
  } catch (error) {
    return serverError('delete list', error)
  }
}
