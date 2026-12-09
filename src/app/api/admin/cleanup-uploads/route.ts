import { z } from 'zod'
import { ensureDbReady } from '@/db'
import { isAdminToken } from '@/lib/admin-token'
import { pruneOrphanedUploads } from '@/lib/uploads-cleanup'
import { apiError, invalidInput, readJson, serverError } from '@/lib/validation'

export const runtime = 'nodejs'

const optionsSchema = z.object({
  dryRun: z.boolean().optional(),
  maxAgeHours: z.number().min(0).max(8760).optional(),
  exportMaxAgeDays: z.number().min(0).max(3650).optional(),
})

const queryBoolean = z.enum(['1', '0', 'true', 'false']).transform((value) => value === '1' || value === 'true')
const queryNumber = z.string().regex(/^(?:\d+(?:\.\d+)?|\.\d+)$/).transform(Number)
const querySchema = z.object({
  dryRun: queryBoolean.optional(),
  maxAgeHours: queryNumber.optional(),
  exportMaxAgeDays: queryNumber.optional(),
}).pipe(optionsSchema)

export async function POST(request: Request) {
  const token = request.headers.get('x-admin-token')
  if (token === null) return apiError(401, 'An admin token is required')
  if (!isAdminToken(token)) return apiError(403, 'Invalid admin token')

  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!query.success) return invalidInput(query.error)
  const body = optionsSchema.safeParse(request.body ? await readJson(request) : {})
  if (!body.success) return invalidInput(body.error)

  try {
    await ensureDbReady()
    return Response.json(await pruneOrphanedUploads({ ...body.data, ...query.data }))
  } catch (error) {
    return serverError('clean up uploads', error)
  }
}
