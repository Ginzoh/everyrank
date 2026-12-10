import { z } from 'zod'
import { categories, rankingModes } from '../db/schema'
import type { ImporterPlugin } from './importers/types'
import { isSafeMediaUrl, mediaTypes, parseMediaUrl } from './media/parser'

const safeUrl = z.string().trim().max(2048).refine(isSafeMediaUrl, 'Expected an HTTP(S) URL or a local upload URL')
const optionalUrl = z.union([safeUrl, z.literal('').transform(() => null)]).nullable()
const itemId = z.string().trim().min(1).max(100)
export const editTokenSchema = z.string().trim().min(1).max(256)

const itemSchema = z.object({
  id: itemId.optional(),
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).default(''),
  tags: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  imageUrl: optionalUrl.default(null),
  mediaType: z.enum(mediaTypes).optional(),
  mediaUrl: optionalUrl.default(null),
  sourceProvider: z.string().trim().min(1).max(100).nullable().default(null),
  sourceExternalId: z.string().trim().min(1).max(200).nullable().default(null),
}).transform((item) => {
  const media = item.mediaUrl ? parseMediaUrl(item.mediaUrl) : null
  return {
    ...item,
    mediaType: media ? item.mediaType ?? media.mediaType : 'none' as const,
    mediaUrl: media?.cleanUrl ?? null,
  }
})

const itemsSchema = z.array(itemSchema).min(2).max(500).refine((items) => {
  const ids = items.flatMap((item) => item.id ? [item.id] : [])
  return new Set(ids).size === ids.length
}, 'Item IDs must be unique')

export const createListSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(5000).default(''),
  category: z.enum(categories).default('custom'),
  coverImage: optionalUrl.default(null),
  defaultMode: z.enum(rankingModes).default('ford_johnson'),
  defaultTopK: z.number().int().min(1).max(500).nullable().default(null),
  isPublic: z.boolean().default(true),
  items: itemsSchema,
})

export const updateListSchema = createListSchema.partial().extend({ editToken: editTokenSchema.optional() })

export const slugSchema = z.string().max(150).regex(/^[A-Za-z0-9_-]+$/)
export const resultIdSchema = z.string().regex(/^[A-Za-z0-9_-]{10}$/)
export const listQuerySchema = z.object({
  q: z.string().trim().max(120).default(''),
  category: z.enum(categories).optional(),
  sort: z.enum(['popular', 'recent']).default('popular'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(250).default(24),
})

const rankedGroupSchema = z.object({
  rank: z.number().int().min(1).max(500),
  itemIds: z.array(itemId).min(1).max(500),
})

export const createResultSchema = z.object({
  listSlug: slugSchema,
  authorName: z.string().trim().max(120).transform((name) => name || 'Anonymous').default('Anonymous'),
  algorithm: z.enum(rankingModes),
  comparisonsCount: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  rankedItems: z.array(rankedGroupSchema).min(1).max(500),
  unrankedIds: z.array(itemId).max(500).default([]),
}).superRefine(({ rankedItems, unrankedIds }, context) => {
  const ids = rankedItems.flatMap((group) => group.itemIds).concat(unrankedIds)
  if (ids.length > 500 || new Set(ids).size !== ids.length) {
    context.addIssue({ code: 'custom', path: ['rankedItems'], message: 'A result must contain up to 500 distinct item IDs' })
  }
})

export const importerProviderSchema = z.string().regex(/^[a-z][a-z0-9-]{0,40}$/)
export const importerSearchSchema = z.string().trim().max(120).regex(/^[^\u0000-\u001f\u007f]*$/)
export const importerCollectionIdSchema = z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]+$/)

export const batchThemesSchema = z.object({
  animes: z.array(z.object({
    anilistId: z.number().int().positive().max(1_000_000_000),
    idMal: z.number().int().positive().max(1_000_000_000).nullable().optional(),
    title: z.string().trim().min(1).max(200),
    imageUrl: optionalUrl.default(null),
  })).min(1).max(150),
  themeType: z.enum(['ALL', 'OP', 'ED']).default('OP'),
})

export function readImporterFilters(plugin: ImporterPlugin, query: URLSearchParams) {
  const shape: Record<string, z.ZodString | z.ZodEffects<z.ZodString>> = {}
  const selected: Record<string, string> = {}
  for (const { id, options } of plugin.filters ?? []) {
    const value = query.get(id)
    if (value === null) continue
    shape[id] = z.string().refine((input) => options.some((option) => input === option.value), 'Invalid filter value')
    selected[id] = value
  }
  return z.object(shape).safeParse(selected)
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return null
  }
}

export function apiError(status: number, error: string): Response {
  return Response.json({ error }, { status })
}

export function invalidInput(error: z.ZodError): Response {
  return Response.json({ error: 'Invalid input', issues: error.issues }, { status: 400 })
}

export function serverError(operation: string, error: unknown): Response {
  console.error(`EveryRank: ${operation}`, error)
  return apiError(500, 'Internal server error')
}
