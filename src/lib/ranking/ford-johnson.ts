import type { Matchup } from './types'

type Pairs = { winners: string[]; losers: string[]; odd?: string }
type Job = { item: string; partner?: string; budget: number }
type Step =
  | { kind: 'pair'; items: string[]; pairs: Pairs }
  | { kind: 'insert'; chain: string[]; jobs: Job[]; index: number; low: number; high: number }
  | { kind: 'done'; order: string[] }

export type FordState = {
  algorithm: 'ford_johnson'
  parents: Pairs[]
  step: Step
  remaining: number
}

export function fordBound(n: number): number {
  let total = 0
  for (let k = 1; k <= n; k++) total += Math.ceil(Math.log2(3 * k / 4))
  return total
}

const searchCost = (length: number) => Math.ceil(Math.log2(length + 1))

export function fordLowerBound(n: number): number {
  if (n < 2) return 0
  const pairs = Math.floor(n / 2)
  let total = pairs + fordLowerBound(pairs)
  for (const { k, previous } of insertionOrder(n - pairs)) {
    // At least k - 1 winners and the previous blocks' losers precede the partner.
    total += Math.floor(Math.log2(k + previous))
  }
  return total
}

function pairing(items: string[]): Step {
  const odd = items.length % 2 ? items[items.length - 1] : undefined
  return { kind: 'pair', items, pairs: { winners: [], losers: [], odd } }
}

export function startFord(items: string[]): FordState {
  const step: Step = items.length < 2 ? { kind: 'done', order: items } : pairing(items)
  return { algorithm: 'ford_johnson', parents: [], step, remaining: fordBound(items.length) }
}

// Each Jacobsthal block runs backwards, including the final truncated block.
// The odd item occupies the last slot as if paired with a winner beyond the chain.
function* insertionOrder(count: number) {
  let previous = 1
  let boundary = 3
  while (previous < count) {
    const end = Math.min(count, boundary)
    for (let k = end; k > previous; k--) {
      yield { k, previous, end }
    }
    const next = boundary + 2 * previous
    previous = boundary
    boundary = next
  }
}

function insertionJobs(ordered: string[], pairs: Pairs): Job[] {
  const count = ordered.length + Number(pairs.odd !== undefined)
  return Array.from(insertionOrder(count), ({ k, previous, end }) => {
    const partner = ordered[k - 1]
    const item = k > ordered.length ? pairs.odd! : pairs.losers[pairs.winners.indexOf(partner)]
    return { item, partner, budget: searchCost(previous + end - 1) }
  })
}

function beginSearch(state: FordState, chain: string[], jobs: Job[], index: number): FordState {
  const { partner, budget } = jobs[index]
  const high = partner === undefined ? chain.length : chain.indexOf(partner)
  return {
    ...state,
    remaining: state.remaining - budget + searchCost(high),
    step: { kind: 'insert', chain, jobs, index, low: 0, high },
  }
}

// Return the sorted winners to the suspended caller at the next outer level.
function finishLevel(state: FordState, ordered: string[]): FordState {
  while (state.parents.length > 0) {
    const pairs = state.parents[state.parents.length - 1]
    state = { ...state, parents: state.parents.slice(0, -1) }
    const weakestLoser = pairs.losers[pairs.winners.indexOf(ordered[0])]
    const chain = [weakestLoser, ...ordered]
    const jobs = insertionJobs(ordered, pairs)
    if (jobs.length > 0) return beginSearch(state, chain, jobs, 0)
    ordered = chain
  }
  return { ...state, remaining: 0, step: { kind: 'done', order: ordered.slice().reverse() } }
}

export function fordMatchup({ step }: FordState): Matchup | null {
  if (step.kind === 'done') return null
  if (step.kind === 'pair') {
    const i = step.pairs.winners.length * 2
    return { leftId: step.items[i], rightId: step.items[i + 1], allowTie: false }
  }
  const mid = Math.floor((step.low + step.high) / 2)
  return { leftId: step.jobs[step.index].item, rightId: step.chain[mid], allowTie: false }
}

export function advanceFord(state: FordState, leftWins: boolean): FordState {
  const { step } = state
  if (step.kind === 'pair') {
    const i = step.pairs.winners.length * 2
    const pairs: Pairs = {
      odd: step.pairs.odd,
      winners: [...step.pairs.winners, step.items[i + (leftWins ? 0 : 1)]],
      losers: [...step.pairs.losers, step.items[i + (leftWins ? 1 : 0)]],
    }
    state = { ...state, remaining: state.remaining - 1 }
    if (i + 3 < step.items.length) return { ...state, step: { ...step, pairs } }
    state = { ...state, parents: [...state.parents, pairs] }
    return pairs.winners.length === 1
      ? finishLevel(state, pairs.winners)
      : { ...state, step: pairing(pairs.winners) }
  }
  if (step.kind === 'done') throw new Error('Ranking is complete')

  const mid = Math.floor((step.low + step.high) / 2)
  const low = leftWins ? mid + 1 : step.low
  const high = leftWins ? step.high : mid
  state = { ...state, remaining: state.remaining - searchCost(step.high - step.low) + searchCost(high - low) }
  if (low < high) return { ...state, step: { ...step, low, high } }
  const chain = [...step.chain.slice(0, low), step.jobs[step.index].item, ...step.chain.slice(low)]
  return step.index + 1 < step.jobs.length
    ? beginSearch(state, chain, step.jobs, step.index + 1)
    : finishLevel(state, chain)
}
