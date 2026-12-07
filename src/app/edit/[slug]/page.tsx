import { notFound } from 'next/navigation'
import ListBuilder from '@/components/ListBuilder'
import { readList } from '@/lib/list-data'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Edit ranker', robots: { index: false } }
export default async function EditPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ token?: string }>
}) {
  const data = await readList((await params).slug)
  if (!data) notFound()
  return (
    <ListBuilder
      list={data.list}
      initialItems={data.items}
      queryToken={(await searchParams).token}
    />
  )
}
