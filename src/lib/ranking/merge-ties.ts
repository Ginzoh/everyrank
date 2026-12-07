import type { Choice, Matchup } from './types'

type Run = string[][]

export type MergeState = {
  algorithm: 'merge_ties'
  runs: Run[]
  nextRuns: Run[]
  pair: number
  left: number
  right: number
  output: Run
  remaining: number
}

// Each pair of nonempty runs of sizes a and b costs at most a + b - 1.
export function mergeBound(n: number): number {
  let total = 0
  for (let width = 1; width < n; width *= 2) {
    const span = 2 * width
    const tail = n % span
    total += Math.floor(n / span) * (span - 1)
    if (tail > width) total += tail - 1
  }
  return total
}

export function startMerge(items: string[]): MergeState {
  return {
    algorithm: 'merge_ties', runs: items.map(id => [[id]]), nextRuns: [],
    pair: 0, left: 0, right: 0, output: [], remaining: mergeBound(items.length),
  }
}

export function mergeMatchup(state: MergeState): Matchup | null {
  if (state.runs.length < 2) return null
  return {
    leftId: state.runs[state.pair][state.left][0],
    rightId: state.runs[state.pair + 1][state.right][0],
    allowTie: true,
  }
}

// A tie saves another comparison in each later merge containing this run.
function futureMerges(index: number, runCount: number): number {
  let count = 0
  while (runCount > 1) {
    if (index % 2 === 1 || index + 1 < runCount) count++
    index = Math.floor(index / 2)
    runCount = Math.ceil(runCount / 2)
  }
  return count
}

export function advanceMerge(state: MergeState, choice: Choice): MergeState {
  const { runs, pair } = state
  const a = runs[pair]
  const b = runs[pair + 1]
  const leftGroup = a[state.left]
  const rightGroup = b[state.right]
  const group = choice === 'tie' ? [...leftGroup, ...rightGroup]
    : choice === 'left' ? leftGroup : rightGroup
  const output = [...state.output, group]
  const left = state.left + Number(choice !== 'right')
  const right = state.right + Number(choice !== 'left')
  const exhausted = left === a.length || right === b.length
  const oldCost = a.length - state.left + b.length - state.right - 1
  const newCost = exhausted ? 0 : a.length - left + b.length - right - 1
  let remaining = state.remaining - oldCost + newCost
  if (choice === 'tie') remaining -= futureMerges(pair / 2, Math.ceil(runs.length / 2))
  if (!exhausted) return { ...state, left, right, output, remaining }

  const merged = [...output, ...a.slice(left), ...b.slice(right)]
  const nextRuns = [...state.nextRuns, merged]
  const nextPair = pair + 2
  const reset = { ...state, left: 0, right: 0, output: [], remaining }
  if (nextPair + 1 < runs.length) return { ...reset, pair: nextPair, nextRuns }
  if (nextPair < runs.length) nextRuns.push(runs[nextPair])
  return { ...reset, runs: nextRuns, nextRuns: [], pair: 0 }
}
