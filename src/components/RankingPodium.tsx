import { Award, Crown } from 'lucide-react'
import type { RankedPick } from '@/lib/export-card'
import ItemAvatar from './ItemAvatar'

export default function RankingPodium({ picks }: { picks: RankedPick[] }) {
  const top = picks.slice(0, 3)
  if (!top.length) return null
  return (
    <div className={`podium size-${top.length}`}>
      {top.map(({ rank, tied, item }, index) => (
        <article key={item.id} className={`podium-card spot-${index} medal-${rank}`}>
          <div className="medal">
            {rank === 1 ? <Crown /> : <Award />}#{rank}
            {tied && ' · Tied'}
          </div>
          <ItemAvatar title={item.title} src={item.imageUrl} eager />
          <h2>{item.title}</h2>
          <p>{item.subtitle}</p>
        </article>
      ))}
    </div>
  )
}
