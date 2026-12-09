export interface CommunityEntry {
  rank: number
  tied: boolean
  itemId: string
  score: number
  avgRank: number
  firstPlaceCount: number
  top3Count: number
  appearances: number
}

export interface CommunitySummary {
  totalResults: number
  entries: CommunityEntry[]
}

export function computeCommunityRanking(
  results: Array<{ rankedItems: Array<{ rank: number; itemIds: string[] }> }>,
  validItemIds: Iterable<string>,
): CommunitySummary {
  const validItems = new Set(validItemIds)
  const totals = new Map<string, {
    scoreSum: number
    rankSum: number
    appearances: number
    firstPlaceCount: number
    top3Count: number
  }>()
  let totalResults = 0

  for (const { rankedItems } of results) {
    const groups = rankedItems.map(({ rank, itemIds }) => ({
      rank,
      itemIds: itemIds.filter((id) => validItems.has(id)),
    }))
    const size = groups.reduce((count, group) => count + group.itemIds.length, 0)
    if (!size) continue
    totalResults++

    for (const { rank, itemIds } of groups) {
      if (!itemIds.length) continue
      const midRank = rank + (itemIds.length - 1) / 2
      const score = size > 1 ? Math.max(0, Math.min(100, 100 * (size - midRank) / (size - 1))) : 100

      for (const id of itemIds) {
        const total = totals.get(id) ?? { scoreSum: 0, rankSum: 0, appearances: 0, firstPlaceCount: 0, top3Count: 0 }
        total.scoreSum += score
        total.rankSum += midRank
        total.appearances++
        if (rank === 1) total.firstPlaceCount++
        if (rank <= 3) total.top3Count++
        totals.set(id, total)
      }
    }
  }

  const sorted = Array.from(totals, ([itemId, { scoreSum, rankSum, appearances, firstPlaceCount, top3Count }]) => ({
    smoothed: (scoreSum + 50) / (appearances + 1),
    entry: {
      itemId,
      score: Math.round(scoreSum / appearances * 10) / 10,
      avgRank: Math.round(rankSum / appearances * 10) / 10,
      firstPlaceCount,
      top3Count,
      appearances,
    },
  })).sort((a, b) =>
    b.smoothed - a.smoothed || b.entry.score - a.entry.score ||
    b.entry.firstPlaceCount - a.entry.firstPlaceCount || b.entry.appearances - a.entry.appearances ||
    (a.entry.itemId > b.entry.itemId ? 1 : a.entry.itemId < b.entry.itemId ? -1 : 0),
  )

  let rank = 0
  const tieKeys = sorted.map(({ smoothed, entry }) => `${smoothed.toFixed(4)}:${entry.score.toFixed(4)}`)
  const entries = sorted.map(({ entry }, index) => {
    const tiedWithPrevious = tieKeys[index] === tieKeys[index - 1]
    if (!tiedWithPrevious) rank = index + 1
    return { ...entry, rank, tied: tiedWithPrevious || tieKeys[index] === tieKeys[index + 1] }
  })

  return { totalResults, entries }
}
