import { advanceFord, fordBound, fordLowerBound, fordMatchup, startFord } from './ford-johnson'
import { advanceMerge, mergeBound, mergeMatchup, startMerge } from './merge-ties'
import { advanceTournament, clampTopK, startTournament, tournamentBound, tournamentMatchup } from './top-k'
import type {
  Choice, EngineOptions, Matchup, ProgressInfo, RankingAlgorithm, RankingResult,
  RankingSession, SerializedRankingState,
} from './types'

export type * from './types'
type State = RankingSession['state']

function validateIds(ids: unknown): asserts ids is string[] {
  if (!Array.isArray(ids) || Array.from(ids).some(id => typeof id !== 'string')) {
    throw new TypeError('Expected an array of string item IDs')
  }
  if (new Set(ids).size !== ids.length) throw new RangeError('Item IDs must be unique')
}

function validateAlgorithm(value: unknown): asserts value is RankingAlgorithm {
  if (value !== 'ford_johnson' && value !== 'merge_ties' && value !== 'top_k') {
    throw new RangeError('Unknown ranking algorithm')
  }
}

// Fisher-Yates with a local Mulberry32 stream. The default seed is fixed so
// creation is pure even when the caller omits it.
function shuffled(ids: string[], seed = 0): string[] {
  if (!Number.isFinite(seed)) throw new RangeError('Seed must be finite')
  const order = ids.slice()
  let word = seed >>> 0
  for (let i = order.length - 1; i > 0; i--) {
    word = (word + 0x6d2b79f5) >>> 0
    let t = Math.imul(word ^ (word >>> 15), word | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    const random = ((t ^ (t >>> 14)) >>> 0) / 0x100000000
    const j = Math.floor(random * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

function start(order: string[], algorithm: RankingAlgorithm, topK?: number): RankingSession {
  const base = { version: 1 as const, initialOrder: order, algorithm, choices: [] }
  switch (algorithm) {
    case 'ford_johnson': return { ...base, state: startFord(order) }
    case 'merge_ties': return { ...base, state: startMerge(order) }
    case 'top_k': {
      const limit = clampTopK(order.length, topK)
      return { ...base, topK: limit, state: startTournament(order, limit) }
    }
  }
}

export function createRankingSession(itemIds: string[], options: EngineOptions): RankingSession {
  validateIds(itemIds)
  validateAlgorithm(options.algorithm)
  return start(shuffled(itemIds, options.seed), options.algorithm, options.topK)
}

function matchup(state: State): Matchup | null {
  switch (state.algorithm) {
    case 'ford_johnson': return fordMatchup(state)
    case 'merge_ties': return mergeMatchup(state)
    case 'top_k': return tournamentMatchup(state)
  }
}

export function getCurrentMatchup(session: RankingSession): Matchup | null {
  return matchup(session.state)
}

function advance(state: State, choice: unknown): State {
  const current = matchup(state)
  if (!current) throw new Error('Ranking is complete')
  if (choice !== 'left' && choice !== 'right' && !(choice === 'tie' && current.allowTie)) {
    throw new RangeError('Invalid choice for this matchup')
  }
  switch (state.algorithm) {
    case 'ford_johnson': return advanceFord(state, choice === 'left')
    case 'merge_ties': return advanceMerge(state, choice)
    case 'top_k': return advanceTournament(state, choice === 'left')
  }
}

export function submitChoice(session: RankingSession, choice: Choice): RankingSession {
  const state = advance(session.state, choice)
  return { ...session, state, choices: [...session.choices, choice] }
}

function replay(order: string[], algorithm: RankingAlgorithm, topK: number | undefined, choices: Choice[]): RankingSession {
  const session = start(order, algorithm, topK)
  let state = session.state
  for (const choice of choices) state = advance(state, choice)
  return { ...session, state, choices }
}

export function canUndo(session: RankingSession): boolean {
  return session.choices.length > 0
}

export function undoChoice(session: RankingSession): RankingSession {
  return canUndo(session)
    ? replay(session.initialOrder, session.algorithm, session.topK, session.choices.slice(0, -1))
    : session
}

export function isComplete(session: RankingSession): boolean {
  return getCurrentMatchup(session) === null
}

export function getProgress(session: RankingSession): ProgressInfo {
  const { state } = session
  const comparisonsDone = session.choices.length
  const remainingWorstCase = state.remaining
  const estimatedTotal = comparisonsDone + remainingWorstCase
  let phaseLabel = 'Complete'
  if (!isComplete(session)) {
    switch (state.algorithm) {
      case 'ford_johnson':
        phaseLabel = state.step.kind === 'insert' ? 'Binary insertion'
          : state.parents.length ? 'Pairing winners' : 'Pairing items'
        break
      case 'merge_ties': phaseLabel = 'Merging ranked groups'; break
      case 'top_k': phaseLabel = state.order.length ? `Finding rank ${state.order.length + 1}` : 'Finding the winner'; break
    }
  }
  const percent = remainingWorstCase === 0 ? 100 : Math.floor(100 * comparisonsDone / estimatedTotal)
  return { comparisonsDone, estimatedTotal, remainingWorstCase, percent, phaseLabel }
}

export function getResult(session: RankingSession): RankingResult | null {
  if (!isComplete(session)) return null
  const { state } = session
  if (state.algorithm === 'merge_ties') {
    let rank = 1
    const entries = (state.runs[0] ?? []).map(group => {
      const entry = { rank, itemIds: group.slice() }
      rank += group.length
      return entry
    })
    return { entries }
  }
  if (state.algorithm === 'top_k') {
    const selected = new Set(state.order)
    return {
      entries: state.order.map((id, i) => ({ rank: i + 1, itemIds: [id] })),
      unrankedIds: state.items.filter(id => !selected.has(id)),
    }
  }
  if (state.step.kind !== 'done') return null
  return { entries: state.step.order.map((id, i) => ({ rank: i + 1, itemIds: [id] })) }
}

export function serializeSession(session: RankingSession): string {
  const { version, initialOrder, algorithm, topK, choices } = session
  const saved: SerializedRankingState = { version, initialOrder, algorithm, topK, choices }
  return JSON.stringify(saved)
}

export function deserializeSession(json: string): RankingSession {
  const saved = JSON.parse(json)
  if (saved?.version !== 1 || !Array.isArray(saved.choices)) throw new TypeError('Invalid ranking save')
  validateIds(saved.initialOrder)
  validateAlgorithm(saved.algorithm)
  return replay(saved.initialOrder, saved.algorithm, saved.topK, saved.choices)
}

/** min and max bound the comparison count. typical is a pre-start heuristic. */
export function estimateComparisons(n: number, algorithm: RankingAlgorithm, topK?: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Item count must be a nonnegative integer')
  validateAlgorithm(algorithm)
  const min = algorithm === 'ford_johnson' ? fordLowerBound(n) : Math.max(0, n - 1)
  let max: number
  switch (algorithm) {
    case 'ford_johnson': max = fordBound(n); break
    case 'merge_ties': max = mergeBound(n); break
    case 'top_k': max = tournamentBound(n, clampTopK(n, topK)); break
  }
  return { min, max, typical: Math.round(min + 0.8 * (max - min)) }
}
