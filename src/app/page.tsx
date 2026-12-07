import HomeClient from '@/components/HomeClient'
import { publicLists } from '@/lib/list-data'

export const dynamic = 'force-dynamic'
export default async function HomePage() {
  return <HomeClient lists={await publicLists()} />
}
