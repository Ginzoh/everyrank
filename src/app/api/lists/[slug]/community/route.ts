import { readCommunityRanking } from '@/lib/list-data'
import { apiError, serverError } from '@/lib/validation'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const data = await readCommunityRanking((await params).slug)
    if (!data) return apiError(404, 'List not found')
    const { list, items, community } = data
    return Response.json({ list, community, itemsMap: Object.fromEntries(items.map((item) => [item.id, item])) })
  } catch (error) {
    return serverError('read community ranking', error)
  }
}
