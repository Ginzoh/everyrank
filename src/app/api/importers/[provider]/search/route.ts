import { getImporter } from '@/lib/importers'
import { ImporterUserError } from '@/lib/importers/types'
import { enforceRateLimit } from '@/lib/rate-limit'
import { apiError, importerProviderSchema, importerSearchSchema, invalidInput, readImporterFilters, serverError } from '@/lib/validation'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const limited = await enforceRateLimit(request, { bucket: 'importer-search', limit: 60, windowMs: 60 * 1000 })
  if (limited) return limited

  const provider = importerProviderSchema.safeParse((await params).provider)
  if (!provider.success) return invalidInput(provider.error)
  const plugin = getImporter(provider.data)
  if (!plugin) return apiError(404, 'Importer not found')

  const query = new URL(request.url).searchParams
  const search = importerSearchSchema.safeParse(query.get('q') ?? '')
  if (!search.success) return invalidInput(search.error)
  const filters = readImporterFilters(plugin, query)
  if (!filters.success) return invalidInput(filters.error)

  try {
    return Response.json({ collections: await plugin.searchCollections(search.data, filters.data) })
  } catch (error) {
    if (error instanceof ImporterUserError) return apiError(error.status, error.message)
    return serverError(`search ${plugin.id} collections`, error)
  }
}
