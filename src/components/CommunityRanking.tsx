import type { CommunitySummary } from '@/lib/community-ranking'
import type { Item } from '@/lib/ui-model'
import ItemAvatar from './ItemAvatar'
import MediaPreview from './MediaPreview'
import RankingPodium from './RankingPodium'

export default function CommunityRanking({
  community,
  byId,
  yourRanks,
  showPodium = false,
}: {
  community: CommunitySummary
  byId: ReadonlyMap<string, Item>
  yourRanks?: ReadonlyMap<string, number>
  showPodium?: boolean
}) {
  const picks = community.entries.flatMap((entry) => {
    const item = byId.get(entry.itemId)
    return item ? [{ ...entry, item }] : []
  })
  return (
    <>
      {showPodium && <RankingPodium picks={picks} />}
      <div className="rank-table">
        {picks.map(({ item, rank, tied, score, avgRank, firstPlaceCount }) => {
          const yourRank = yourRanks?.get(item.id)
          return (
            <div className="rank-row" key={item.id}>
              <span className="rank-num">#{rank}</span>
              <ItemAvatar title={item.title} src={item.imageUrl} />
              <div className="grow">
                <strong>{item.title} {tied && <span className="badge">Tied</span>}</strong>
                <small>{item.subtitle}</small>
                <div className="rank-stats">
                  <span className="badge">Score {score.toFixed(1)}</span>
                  <span className="badge">Avg #{avgRank.toFixed(1)}</span>
                  {firstPlaceCount > 0 && <span className="badge">{firstPlaceCount}× #1</span>}
                  {yourRank !== undefined && <span className="badge">Your #{yourRank}</span>}
                </div>
              </div>
              {item.mediaUrl && <MediaPreview url={item.mediaUrl} type={item.mediaType} />}
            </div>
          )
        })}
      </div>
    </>
  )
}
