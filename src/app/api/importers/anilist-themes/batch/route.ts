import { fetchThemesForAnimes } from '@/lib/importers/animethemes'
import { enforceRateLimit } from '@/lib/rate-limit'
import { batchThemesSchema, invalidInput, readJson, serverError } from '@/lib/validation'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, { bucket: 'anilist-themes-batch', limit: 20, windowMs: 60 * 1000 })
  if (limited) return limited

  const parsed = batchThemesSchema.safeParse(await readJson(request))
  if (!parsed.success) return invalidInput(parsed.error)

  try {
    const result = await fetchThemesForAnimes(parsed.data.animes, parsed.data.themeType)
    return Response.json(result)
  } catch (error) {
    return serverError('batch import anime themes', error)
  }
}
