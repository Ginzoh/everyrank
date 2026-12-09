import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import VersusArena from '@/components/VersusArena'
import { readCommunityRanking, readList } from '@/lib/list-data'
import { socialMetadata } from '@/lib/social-metadata'

type Props = {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ recent?: string }>
}
export const dynamic = 'force-dynamic'
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const data = await readList((await params).slug)
  if (!data) return { title: 'Ranker not found' }
  return socialMetadata(
    data.list.title,
    data.list.description || 'Pick your favorites head to head.',
    data.list.coverImage,
    data.list.slug,
  )
}
export default async function RankPage({ params, searchParams }: Props) {
  const data = await readCommunityRanking((await params).slug)
  if (!data) notFound()
  return (
    <VersusArena
      key={data.list.slug}
      {...data}
      recentKey={(await searchParams).recent}
    />
  )
}
