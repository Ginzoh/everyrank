import { describe, expect, it } from 'vitest'
import {
  canUndo, createRankingSession, deserializeSession, estimateComparisons, getCurrentMatchup,
  getProgress, getResult, isComplete, serializeSession, submitChoice, undoChoice,
} from '../index'
import type { Choice, EngineOptions, Matchup, RankingAlgorithm, RankingSession } from '../index'

const modes: RankingAlgorithm[] = ['ford_johnson', 'merge_ties', 'top_k']
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i))
const entries = (bestFirst: string[]) => bestFirst.map((id, i) => ({ rank: i + 1, itemIds: [id] }))
const numericChoice = ({ leftId, rightId }: Matchup): Choice => Number(leftId) > Number(rightId) ? 'left' : 'right'
const seeds = [0, 1, 42, -17, 0xdeadbeef]

function finish(start: RankingSession, decide: (m: Matchup) => Choice = numericChoice) {
  let session = start
  const progress = [getProgress(session)]
  let m = getCurrentMatchup(session)
  while (m) {
    if (m.leftId === m.rightId || m.allowTie !== (session.algorithm === 'merge_ties')) {
      throw new Error('Invalid matchup')
    }
    session = submitChoice(session, decide(m))
    progress.push(getProgress(session))
    if (progress.length > progress[0].remainingWorstCase + 1) throw new Error('Exceeded initial budget')
    m = getCurrentMatchup(session)
  }
  const count = progress.length - 1
  // Every intermediate bound must cover the actual suffix. Once a choice
  // saves a comparison, the predicted finish line must never move back up.
  for (const [i, p] of progress.entries()) {
    const previous = progress[Math.max(0, i - 1)]
    if (p.comparisonsDone !== start.choices.length + i || p.remainingWorstCase < count - i
        || p.estimatedTotal !== p.comparisonsDone + p.remainingWorstCase
        || p.estimatedTotal > previous.estimatedTotal || p.percent < previous.percent
        || p.percent > 100 || (p.percent === 100) !== (i === count) || !p.phaseLabel) {
      throw new Error(`Invalid progress at step ${i}: ${JSON.stringify(p)}`)
    }
  }
  expect(isComplete(session)).toBe(true)
  expect(getProgress(session).remainingWorstCase).toBe(0)
  return session
}

function theoreticalFordBound(n: number) {
  return ids(n).reduce((sum, _, i) => sum + Math.ceil(Math.log2(3 * (i + 1) / 4)), 0)
}

describe('Ford–Johnson merge-insertion', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 15, 20, 21, 32, 50, 200])(
    'sorts %i items within the Knuth bound', n => {
      const input = ids(n)
      const estimate = estimateComparisons(n, 'ford_johnson')
      expect(estimate.max).toBe(theoreticalFordBound(n))
      for (const seed of seeds) {
        const start = createRankingSession(input, { algorithm: 'ford_johnson', seed })
        // Define score orders relative to the actual shuffle so sorted, reverse,
        // and alternating-extremes scenarios survive the initial shuffle.
        const shuffled = start.initialOrder
        const alternating = shuffled.map((_, i) => shuffled[i % 2 ? n - 1 - (i >> 1) : i >> 1])
        for (const order of [input, shuffled, shuffled.slice().reverse(), alternating]) {
          const positions = new Map(order.map((id, i) => [id, i]))
          const done = finish(start, m => positions.get(m.leftId)! < positions.get(m.rightId)! ? 'left' : 'right')
          expect(getResult(done)).toEqual({ entries: entries(order) })
          expect(done.choices.length).toBeLessThanOrEqual(estimate.max)
          expect(done.choices.length).toBeGreaterThanOrEqual(estimate.min)
        }
      }
    },
  )

  it.each([[1, 0], [2, 1], [3, 3], [4, 5], [5, 7], [10, 22], [11, 26], [20, 62], [21, 66]])(
    'uses the exact worst-case budget for N=%i (%i comparisons)', (n, expected) => {
      const session = createRankingSession(ids(n), { algorithm: 'ford_johnson' })
      expect(getProgress(session).remainingWorstCase).toBe(expected)
      expect(finish(session).choices.length).toBeLessThanOrEqual(expected)
    },
  )

  it('covers every total order for seven items and attains the worst case', () => {
    const start = createRankingSession(ids(7), { algorithm: 'ford_johnson', seed: 319 })
    const orders = new Set<string>()
    let longest = 0
    function visit(s: RankingSession, outcomes: [string, string][]) {
      const m = getCurrentMatchup(s)
      if (m) {
        visit(submitChoice(s, 'left'), [...outcomes, [m.leftId, m.rightId]])
        visit(submitChoice(s, 'right'), [...outcomes, [m.rightId, m.leftId]])
        return
      }
      const order = getResult(s)!.entries.map(entry => entry.itemIds[0])
      if (outcomes.some(([a, b]) => order.indexOf(a) >= order.indexOf(b))) throw new Error('Reversed result')
      const key = order.join(',')
      if (orders.has(key)) throw new Error('Repeated total order')
      orders.add(key)
      longest = Math.max(longest, s.choices.length)
    }
    visit(start, [])
    expect(orders.size).toBe(5040)
    expect(longest).toBe(theoreticalFordBound(7))
  })
})

describe('bottom-up merge over equivalence groups', () => {
  it.each(seeds)('handles strict and tied orders across uneven runs with seed %i', seed => {
    for (const n of [0, 1, 4, 7, 13, 31, 50]) {
      const input = ids(n)
      for (const width of [1, 3, 5, Math.max(1, n)]) {
        const score = (id: string) => Math.floor(Number(id) / width)
        const groups = new Map<number, string[]>()
        for (const id of input.slice().reverse()) {
          const group = groups.get(score(id)) ?? []
          group.push(id)
          groups.set(score(id), group)
        }
        let rank = 1
        const expected = Array.from(groups.values(), group => {
          const entry = { rank, itemIds: group.sort() }
          rank += group.length
          return entry
        })
        const done = finish(createRankingSession(input, { algorithm: 'merge_ties', seed }), m => {
          const difference = score(m.leftId) - score(m.rightId)
          return difference === 0 ? 'tie' : difference > 0 ? 'left' : 'right'
        })
        expect(getResult(done)!.entries.map(e => ({ ...e, itemIds: e.itemIds.sort() }))).toEqual(expected)
        if (width >= n) expect(done.choices.length).toBe(Math.max(0, n - 1))
      }
    }
  })

  it('assigns competition ranks 1, 2, 2, 4', () => {
    const start = createRankingSession(['A', 'B', 'C', 'D'], { algorithm: 'merge_ties', seed: 2 })
    const scores: Record<string, number> = { A: 3, B: 2, C: 2, D: 1 }
    const done = finish(start, ({ leftId, rightId }) => {
      const diff = scores[leftId] - scores[rightId]
      return diff === 0 ? 'tie' : diff > 0 ? 'left' : 'right'
    })
    const result = getResult(done)!.entries
    expect(result.map(e => e.rank)).toEqual([1, 2, 4])
    expect(result.map(e => e.itemIds.sort())).toEqual([['A'], ['B', 'C'], ['D']])
  })
})

describe('top-K knockout tournament', () => {
  it.each([[20, 5], [50, 10], [5, 5], [64, 10], [17, 1], [8, 7], [6, 99], [9, 0], [0, 5], [1, 1]])(
    'extracts the exact winners and partitions all IDs for N=%i, K=%i', (n, topK) => {
      const k = Math.min(n, Math.max(1, topK))
      const bestFirst = ids(n).reverse()
      for (const seed of seeds) {
        const start = createRankingSession(ids(n), { algorithm: 'top_k', topK, seed })
        const done = finish(start)
        expect(getResult(done)?.entries).toEqual(entries(bestFirst.slice(0, k)))
        expect(getResult(done)?.unrankedIds?.slice().sort()).toEqual(bestFirst.slice(k).sort())
        expect(done.choices.length).toBeLessThanOrEqual(Math.max(0, n - 1) + Math.max(0, k - 1) * Math.ceil(Math.log2(n || 1)))
        if (k === 1) expect(done.choices.length).toBe(n - 1)
      }
    },
  )

  it('builds the tree once, then spends at most one comparison per ancestor', () => {
    const n = 64
    let session = createRankingSession(ids(n), { algorithm: 'top_k', topK: 10 })
    const phases = new Map<string, number>()
    let m = getCurrentMatchup(session)
    while (m) {
      const phase = getProgress(session).phaseLabel
      phases.set(phase, 1 + (phases.get(phase) ?? 0))
      session = submitChoice(session, numericChoice(m))
      m = getCurrentMatchup(session)
    }
    expect(phases.get('Finding the winner')).toBe(n - 1)
    for (let rank = 2; rank <= 10; rank++) {
      expect(phases.get(`Finding rank ${rank}`)).toBeLessThanOrEqual(Math.log2(n))
    }
  })
})

describe.each(modes)('%s session API', algorithm => {
  const options: EngineOptions = { algorithm, seed: 13, topK: 5 }

  it('shuffles deterministically without mutating its input and handles opaque IDs', () => {
    const input = ['__proto__', 'constructor', '', '✔', 'a,b', '01', 'a/b', 'A']
    const snapshot = input.slice()
    const start = createRankingSession(input, options)
    expect(createRankingSession(input, options)).toEqual(start)
    expect(createRankingSession(input, { ...options, seed: 14 }).initialOrder).not.toEqual(start.initialOrder)
    const order = new Map(input.map((id, i) => [id, i]))
    const done = finish(start, m => order.get(m.leftId)! < order.get(m.rightId)! ? 'left' : 'right')
    expect(getResult(done)?.entries).toEqual(entries(algorithm === 'top_k' ? input.slice(0, 5) : input))
    expect(input).toEqual(snapshot)
  })

  it('undoes each step back to the start, preserving all earlier sessions', () => {
    let session = createRankingSession(ids(13), options)
    const snapshots = [JSON.stringify(session)]
    expect(canUndo(session)).toBe(false)
    expect(undoChoice(session)).toEqual(session)
    let m = getCurrentMatchup(session)
    while (m) {
      const prev = session
      session = submitChoice(session, m.allowTie && session.choices.length % 3 === 1 ? 'tie' : numericChoice(m))
      expect(JSON.stringify(prev)).toBe(snapshots[snapshots.length - 1])
      snapshots.push(JSON.stringify(session))
      m = getCurrentMatchup(session)
    }
    while (snapshots.length > 1) {
      expect(canUndo(session)).toBe(true)
      session = undoChoice(session)
      snapshots.pop()
      expect(JSON.stringify(session)).toBe(snapshots[snapshots.length - 1])
    }
    expect(canUndo(session)).toBe(false)
  })

  it('branches after undo, yielding a new exact result while preserving the original', () => {
    const start = createRankingSession(['a', 'b'], options)
    const m = getCurrentMatchup(start)!
    const left = submitChoice(start, 'left')
    const right = submitChoice(undoChoice(left), 'right')
    expect(getResult(left)?.entries).toEqual(entries([m.leftId, m.rightId]))
    expect(getResult(right)?.entries).toEqual(entries([m.rightId, m.leftId]))
    expect(() => submitChoice(left, 'left')).toThrow()
  })

  it('round-trips the choice history mid-session and continues in lockstep', () => {
    const start = createRankingSession(ids(29), options)
    const decide = (m: Matchup): Choice => m.allowTie && Number(m.leftId) % 4 === Number(m.rightId) % 4
      ? 'tie' : m.allowTie ? (Number(m.leftId) % 4 > Number(m.rightId) % 4 ? 'left' : 'right') : numericChoice(m)
    let original = start
    // Cross the initial phase boundary for all three algorithms.
    for (let i = 0; i < 32; i++) original = submitChoice(original, decide(getCurrentMatchup(original)!))
    const json = serializeSession(original)
    expect(JSON.parse(json)).not.toHaveProperty('state')
    let restored = deserializeSession(json)
    expect(restored).toEqual(original)
    expect(undoChoice(restored)).toEqual(undoChoice(original))
    for (let m = getCurrentMatchup(original); m; m = getCurrentMatchup(original)) {
      expect(getResult(restored)).toBeNull()
      expect(getCurrentMatchup(restored)).toEqual(m)
      expect(getProgress(restored)).toEqual(getProgress(original))
      original = submitChoice(original, decide(m))
      restored = submitChoice(restored, decide(m))
    }
    expect(getResult(restored)).toEqual(getResult(original))
    expect(deserializeSession(serializeSession(restored))).toEqual(original)
  })

  it('validates input and rejects illegal or excess stored choices', () => {
    expect(() => createRankingSession(['a', 'a'], options)).toThrow()
    const start = createRankingSession(ids(2), options)
    if (algorithm !== 'merge_ties') expect(() => submitChoice(start, 'tie')).toThrow()
    const save = JSON.parse(serializeSession(start))
    for (const overrides of [
      { choices: ['invalid'] }, { choices: ['left', 'right'] }, { version: 2 },
      { initialOrder: [7] }, { algorithm: 'other' }, { choices: null },
    ]) {
      expect(() => deserializeSession(JSON.stringify({ ...save, ...overrides }))).toThrow()
    }
    expect(start.choices).toEqual([])
  })

  it('gives bounded pre-start estimates and completes trivial inputs immediately', () => {
    for (const n of [0, 1, 2, 5, 13, 41]) {
      const start = createRankingSession(ids(n), options)
      const estimate = estimateComparisons(n, algorithm, options.topK)
      expect(estimate.min).toBeLessThanOrEqual(estimate.typical)
      expect(estimate.typical).toBeLessThanOrEqual(estimate.max)
      expect(getProgress(start).remainingWorstCase).toBe(estimate.max)
      if (n < 2) {
        expect(getCurrentMatchup(start)).toBeNull()
        expect(getProgress(start)).toMatchObject({ percent: 100, estimatedTotal: 0 })
        expect(getResult(start)?.entries).toEqual(entries(ids(n)))
      }
    }
    expect(() => estimateComparisons(-1, algorithm)).toThrow()
  })
})
