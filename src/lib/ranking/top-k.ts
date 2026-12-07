import type { Matchup } from './types'

export type TournamentState = {
  algorithm: 'top_k'
  items: string[]
  limit: number
  base: number
  // Each occupied node stores the item index of its winning leaf.
  tree: (number | null)[]
  node: number
  order: string[]
  remaining: number
}

export function clampTopK(n: number, k = 10): number {
  if (!Number.isFinite(k)) throw new RangeError('topK must be finite')
  return Math.min(n, Math.max(1, Math.trunc(k)))
}

// Removing a leaf leaves its first match uncontested. Each higher level
// can cost one comparison, bounded also by the number of surviving opponents.
function replayBudget(n: number, removed: number): number {
  return Math.min(Math.ceil(Math.log2(n)) - 1, n - removed - 1)
}

export function tournamentBound(n: number, limit: number): number {
  let total = Math.max(0, n - 1)
  for (let removed = 1; removed < limit; removed++) total += replayBudget(n, removed)
  return total
}

function nextNode(state: TournamentState): number {
  return state.order.length === 0 ? state.node - 1 : Math.floor(state.node / 2)
}

// Only called on private working copies. Advance walkovers and extract each
// root winner until the next contested match or the requested cutoff.
function settle(state: TournamentState): TournamentState {
  while (state.order.length < state.limit) {
    if (state.node > 0) {
      const left = state.tree[2 * state.node]
      const right = state.tree[2 * state.node + 1]
      if (left !== null && right !== null) break
      state.tree[state.node] = left ?? right
      state.node = nextNode(state)
      continue
    }

    const winner = state.tree[1]!
    state.order.push(state.items[winner])
    if (state.order.length === state.limit) break
    let child = state.base + winner
    state.tree[child] = null
    state.node = Math.floor(child / 2)

    // The occupied sibling subtrees along this path now compete. The first
    // supplies a replacement for free, then every other one costs one match.
    let siblings = 0
    while (child > 1) {
      const sibling = child % 2 === 0 ? child + 1 : child - 1
      if (state.tree[sibling] !== null) siblings++
      child = Math.floor(child / 2)
    }
    state.remaining += siblings - 1 - replayBudget(state.items.length, state.order.length)
  }
  return state
}

export function startTournament(items: string[], limit: number): TournamentState {
  const base = 2 ** Math.ceil(Math.log2(Math.max(1, items.length)))
  const tree = Array<number | null>(2 * base).fill(null)
  for (let i = 0; i < items.length; i++) tree[base + i] = i
  return settle({
    algorithm: 'top_k', items, limit, base, tree, node: base - 1, order: [],
    remaining: tournamentBound(items.length, limit),
  })
}

export function tournamentMatchup(state: TournamentState): Matchup | null {
  if (state.order.length === state.limit) return null
  return {
    leftId: state.items[state.tree[2 * state.node]!],
    rightId: state.items[state.tree[2 * state.node + 1]!],
    allowTie: false,
  }
}

export function advanceTournament(state: TournamentState, leftWins: boolean): TournamentState {
  const tree = state.tree.slice()
  tree[state.node] = tree[2 * state.node + (leftWins ? 0 : 1)]
  return settle({ ...state, tree, order: state.order.slice(), node: nextNode(state), remaining: state.remaining - 1 })
}
