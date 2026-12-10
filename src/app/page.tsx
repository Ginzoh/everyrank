import HomeClient from '@/components/HomeClient'
import { browsePublicLists } from '@/lib/list-data'

export const dynamic = 'force-dynamic'
export default async function HomePage() {
  const initialPage = await browsePublicLists({ page: 1, limit: 16, sort: 'popular' })
  return <HomeClient initialPage={initialPage} />
}
