import { getImporter } from '@/lib/importers'
import { ImporterUserError } from '@/lib/importers/types'
import { enforceRateLimit } from '@/lib/rate-limit'
import {
  apiError, importerCollectionIdSchema, importerProviderSchema, importerSearchSchema, invalidInput, readImporterFilters, serverError,
} from '@/lib/validation'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const limited = await enforceRateLimit(request, { bucket: 'importer-items', limit: 60, windowMs: 60 * 1000 })
  if (limited) return limited

  const provider = importerProviderSchema.safeParse((await params).provider)
  if (!provider.success) return invalidInput(provider.error)
  const plugin = getImporter(provider.data)
  if (!plugin) return apiError(404, 'Importer not found')

  const query = new URL(request.url).searchParams
  const collectionId = importerCollectionIdSchema.refine((value) => !plugin.collectionIdPattern || plugin.collectionIdPattern.test(value),
    'Invalid collection ID').safeParse(query.get('id'))
  if (!collectionId.success) return invalidInput(collectionId.error)
  const filters = readImporterFilters(plugin, query)
  if (!filters.success) return invalidInput(filters.error)
  const itemQuery = importerSearchSchema.safeParse(query.get('q') ?? '')
  if (!itemQuery.success) return invalidInput(itemQuery.error)

  try {
    return Response.json({
      items: await plugin.fetchItems(
        collectionId.data,
        filters.data,
        itemQuery.data || undefined,
      ),
    })
  } catch (error) {
    if (error instanceof ImporterUserError) return apiError(error.status, error.message)
    return serverError(`import ${plugin.id} items`, error)
  }
}
