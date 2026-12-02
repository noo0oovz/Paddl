import { describe, expect, it } from 'vitest'
import * as S from './session'
import type { Session } from './types'

/**
 * Mystery mix promises "surprise teams every game, still fair on games played". It used to repeat the same partners and even the same game
 * (the repeat-partner rule applied only to Fair rotation) and, through a wider "who plays" pool meant for a host remix, let the gap in games
 * played reach 2 on most nights.
 */
function night(n: number, courts: number, games: number) {
  let s: Session = S.createSession('t', { courts, mode: 'mystery' }, Array.from({ length: n }, (_, i) => ({ name: 'P' + (i + 1) })))
  const order = s.courts.map((x) => x.id)
  let repeats = 0, sides = 0, identical = 0, consecutive = 0, maxGap = 0
  const last = new Map<string, string>(), prev = new Map<string, string>()
  const sig = (a: string[], b: string[]) => [[...a].sort().join('+'), [...b].sort().join('+')].sort().join('/')
  for (let i = 0; i < games; i++) {
    const live = order.map((id) => s.courts.find((x) => x.id === id)!).filter((x) => x?.match)
    if (!live.length) break
    const c = live[0]
    order.splice(order.indexOf(c.id), 1); order.push(c.id)
    const k = sig(c.match!.a, c.match!.b)
    for (const side of [c.match!.a, c.match!.b]) { sides++; if (last.get(side[0]) === side[1]) repeats++; last.set(side[0], side[1]); last.set(side[1], side[0]) }
    if (prev.has(c.id)) { consecutive++; if (prev.get(c.id) === k) identical++ }
    prev.set(c.id, k)
    s = S.finishMatch(s, c.id, { winner: i % 2 ? 'a' : 'b', scoreA: null, scoreB: null })
    // players on a court right now are counted as having played that game, so a game in progress does not look like a lead
    const on = new Set(s.courts.flatMap((x) => (x.match ? [...x.match.a, ...x.match.b] : [])))
    const g = s.players.map((p) => s.matches.filter((m) => [...m.a, ...m.b].includes(p.id)).length + (on.has(p.id) ? 1 : 0))
    maxGap = Math.max(maxGap, Math.max(...g) - Math.min(...g))
  }
  return { repeats, sides, identical, consecutive, maxGap }
}

describe('Mystery mix: surprise teams, fair on games played', () => {
  it('never puts the same two together again straight after they partnered, whenever another split exists', () => {
    for (const [n, c] of [[4, 1], [5, 1], [6, 1], [7, 1], [9, 2], [10, 2], [11, 2]] as const) {
      const r = night(n, c, 60)
      expect(r.sides, `${n}p/${c}c ran`).toBeGreaterThan(100)
      expect(r.repeats, `${n} players, ${c} court(s)`).toBe(0)
    }
  })
  it('never plays the identical game twice running on a court', () => {
    for (const [n, c] of [[4, 1], [5, 1], [6, 1], [7, 1], [9, 2], [10, 2]] as const) {
      const r = night(n, c, 60)
      expect(r.consecutive).toBeGreaterThan(40)
      expect(r.identical, `${n} players, ${c} court(s)`).toBe(0)
    }
  })
  it('keeps the games played within 1 of each other at every point of the night', () => {
    for (const [n, c] of [[5, 1], [6, 1], [7, 1], [9, 2], [10, 2], [11, 2], [13, 3]] as const) {
      expect(night(n, c, 60).maxGap, `${n} players, ${c} court(s)`).toBeLessThanOrEqual(1)
    }
  })
  it('a host remix still draws from a wider pool (that is what a remix is for)', () => {
    let s: Session = S.createSession('t', { courts: 1, mode: 'fair' }, Array.from({ length: 9 }, (_, i) => ({ name: 'P' + (i + 1) })))
    s = S.remixNext(s)
    expect(s.fresh, 'a remix leaves the draw wide').toBe(true)
  })
})
