import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import ResultsView from '@/components/ResultsView'
import { readCommunityRanking, readResult } from '@/lib/list-data'
import { socialMetadata } from '@/lib/social-metadata'
import { rankedPicks } from '@/lib/export-card'

type Props = { params: Promise<{ id: string }> }
export const dynamic = 'force-dynamic'
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const data = await readResult((await params).id)
  if (!data) return { title: 'Result not found' }
  const top = rankedPicks(data.outcome, data.items)
    .slice(0, 3)
    .map((p) => '#' + p.rank + ' ' + p.item.title)
  return socialMetadata(
    data.list.title + ' · ' + data.outcome.authorName,
    top.join(' · '),
    data.list.coverImage,
    data.list.slug,
  )
}
export default async function ResultPage({ params }: Props) {
  const { id } = await params
  const data = await readResult(id)
  if (!data) notFound()
  const aggregate = await readCommunityRanking(data.list.slug)
  return <ResultsView {...data} id={id} community={aggregate?.community} />
}
