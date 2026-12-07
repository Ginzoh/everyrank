import type { FordState } from './ford-johnson'
import type { MergeState } from './merge-ties'
import type { TournamentState } from './top-k'

export type RankingAlgorithm = 'ford_johnson' | 'merge_ties' | 'top_k'
export type Choice = 'left' | 'right' | 'tie'
export type Matchup = { leftId: string; rightId: string; allowTie: boolean }
export type RankedEntry = { rank: number; itemIds: string[] }
export type RankingResult = { entries: RankedEntry[]; unrankedIds?: string[] }
export type EngineOptions = { algorithm: RankingAlgorithm; topK?: number; seed?: number }
export type ProgressInfo = {
  comparisonsDone: number
  estimatedTotal: number
  remainingWorstCase: number
  percent: number
  phaseLabel: string
}

/** Version 1 replays choices against the stored order without shuffling it again. */
export type SerializedRankingState = {
  version: 1
  initialOrder: string[]
  algorithm: RankingAlgorithm
  topK?: number
  choices: Choice[]
}

export type RankingSession = SerializedRankingState & {
  state: FordState | MergeState | TournamentState
}
