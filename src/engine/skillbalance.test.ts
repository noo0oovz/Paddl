import { describe, expect, it } from 'vitest'
import * as S from './session'
import { MAX_VARIETY, skillSplitCost } from './skillBalanced'
import type { Session } from './types'

/**
 * Skill balanced promises the fairest teams for the four people chosen. Variety (not repeating partners and opponents) may break a near tie,
 * but must never pick a clearly worse split. A long night with a small group used to pile up repeat counts until a 5-point mismatch
 * (both 5.0s against both 2.5s) beat a perfectly even split.
 */

function gaps(levels: number[], courts: number, games: number): { worst: number; played: number; partners: Set<string>; repeats: number; sides: number } {
  let s: Session = S.createSession('t', { courts, mode: 'skill' }, levels.map((level, i) => ({ name: 'P' + (i + 1), level })))
  const lv: Record<string, number> = {}
  s.players.forEach((p) => { lv[p.id] = p.level })
  const order = s.courts.map((x) => x.id)
  let worst = 0, played = 0, repeats = 0, sides = 0
  const last = new Map<string, string>(), partners = new Set<string>()
  for (let i = 0; i < games; i++) {
    const live = order.map((id) => s.courts.find((x) => x.id === id)!).filter((x) => x?.match)
    if (!live.length) break
    const c = live[0]
    order.splice(order.indexOf(c.id), 1); order.push(c.id)
    const a = c.match!.a, b = c.match!.b, f = [...a, ...b]
    const gap = (x: string[]) => Math.abs(lv[x[0]] + lv[x[1]] - lv[x[2]] - lv[x[3]])
    // the smallest gap any split of THESE four could have (worked out here, from the levels, not taken from the engine)
    const best = Math.min(gap([f[0], f[1], f[2], f[3]]), gap([f[0], f[2], f[1], f[3]]), gap([f[0], f[3], f[1], f[2]]))
    worst = Math.max(worst, gap(f) - best)
    played++
    for (const side of [a, b]) { sides++; if (last.get(side[0]) === side[1]) repeats++; last.set(side[0], side[1]); last.set(side[1], side[0]); partners.add([...side].sort().join('|')) }
    s = S.finishMatch(s, c.id, { winner: i % 2 ? 'a' : 'b', scoreA: null, scoreB: null })
  }
  return { worst, played, partners, repeats, sides }
}

describe('Skill balanced always takes the fairest split of the four chosen', () => {
  it('two strong and two weak players: every game is one strong with one weak, for 40 games', () => {
    // 5.0, 5.0, 2.5, 2.5: the only gap-0 split pairs a 5.0 with a 2.5. The worst possible game (both 5.0s v both 2.5s) has gap 5.
    const r = gaps([5, 5, 2.5, 2.5], 1, 40)
    expect(r.played).toBe(40)
    expect(r.worst).toBe(0)
  })
  it('four different ratings: never a split worse than the best one, even after 40 games', () => {
    // 2.5+5.0 v 3.0+4.5 is gap 0, and it is the unique best; the old code left it after the repeat counts grew
    const r = gaps([2.5, 5, 3, 4.5], 1, 40)
    expect(r.worst).toBe(0)
  })
  it('a bigger group on one and two courts: the gap is never worse than the best split of those four', () => {
    expect(gaps([2.5, 3, 3.5, 4, 4.5, 5, 3, 4], 1, 60).worst).toBe(0)
    expect(gaps([2.5, 3, 3.5, 4, 4.5, 5, 3, 4], 2, 60).worst).toBe(0)
    expect(gaps([2.5, 5, 3, 4.5, 3.5], 1, 60).worst).toBe(0)
  })
  it('variety still works between splits that are equally balanced: equal ratings rotate partners', () => {
    // all 3.5: every split has gap 0, so variety decides. Four players must not partner the same person game after game.
    const four = gaps([3.5, 3.5, 3.5, 3.5], 1, 40)
    expect(four.partners.size).toBe(6)
    expect(four.repeats / four.sides).toBeLessThan(0.15)
    const nine = gaps(Array(9).fill(3.5), 2, 60)
    expect(nine.partners.size).toBeGreaterThanOrEqual(30)
    expect(nine.repeats / nine.sides).toBeLessThan(0.15)
  })
})

describe('the cost of a split', () => {
  const unit = (id: string, level: number) => ({ ids: [id], games: 0, debt: 0, rate: 0, run: 0, last: 0, level, key: id, pri: 0, pAt: 0 })
  const ctx = { mode: 'skill' as const, seed: 0, remix: 0, shuffly: false, prevPartner: new Map<string, string>([['a', 'd'], ['d', 'a'], ['b', 'c'], ['c', 'b']]) }
  // a, b, c, d with levels 5, 2.5, 5, 2.5: the even split is a+b v c+d (gap 0); a+c v b+d is gap 5
  const [a, b, c, d] = [unit('a', 5), unit('b', 2.5), unit('c', 5), unit('d', 2.5)]
  const heavy = { games: new Map<string, number>(), opp: new Map<string, number>(), partner: new Map<string, number>() }
  // a huge history: a+b and c+d have partnered 200 times, and a has faced c, b has faced d, 200 times
  heavy.partner.set('a|b', 200); heavy.partner.set('c|d', 200); heavy.opp.set('a|c', 200); heavy.opp.set('b|d', 200)

  it('a history of any size can never make a lopsided split cheaper than the even one', () => {
    const even = skillSplitCost(heavy, [a, b], [c, d], 'doubles', ctx)
    const lopsided = skillSplitCost(heavy, [a, c], [b, d], 'doubles', ctx)
    expect(lopsided).toBeGreaterThan(even)
    expect(lopsided - even).toBeGreaterThan(25 * 5 - MAX_VARIETY * 2) // 5 rating points apart: the gap alone is 125
  })
  it('variety is bounded: the most it can add to one split is under half a rating point', () => {
    const none = { games: new Map<string, number>(), opp: new Map<string, number>(), partner: new Map<string, number>() }
    const a1 = skillSplitCost(none, [a, b], [c, d], 'doubles', { ...ctx, prevPartner: new Map() })
    const a2 = skillSplitCost(heavy, [a, b], [c, d], 'doubles', ctx)
    expect(a2 - a1).toBeLessThan(25 / 2)
  })
  it('variety still ranks two equally balanced splits: the one that repeats less costs less', () => {
    // a=5 b=5 c=2.5 d=2.5: a+c v b+d and a+d v b+c are both gap 0. Make a+c a repeat and a+d fresh.
    const [p, q, r, t] = [unit('a', 5), unit('b', 5), unit('c', 2.5), unit('d', 2.5)]
    const history = { games: new Map<string, number>(), opp: new Map<string, number>(), partner: new Map<string, number>([['a|c', 6], ['b|d', 6]]) }
    const repeat = skillSplitCost(history, [p, r], [q, t], 'doubles', { ...ctx, prevPartner: new Map() })
    const fresh = skillSplitCost(history, [p, t], [q, r], 'doubles', { ...ctx, prevPartner: new Map() })
    expect(fresh).toBeLessThan(repeat)
  })
})

describe('a redraw pinned before a rating change', () => {
  /**
   * 8 players on 1 court, so four wait. The host redraws the next match (which pins those four), then changes their ratings so that the
   * pinned teams are as lopsided as possible. WHO plays must stay the pinned four (the redraw promised them the next game, and nobody who
   * is owed a game may be passed over); only Skill balanced re-splits them with the new ratings.
   */
  function scenario(mode: 'skill' | 'fair') {
    let s = S.createSession('t', { courts: 1, mode }, Array.from({ length: 8 }, (_, i) => ({ name: 'P' + (i + 1), level: 3.5 })))
    s = S.remixNext(s)
    const pin = { a: [...s.pinned!.a], b: [...s.pinned!.b] }
    expect(s.pinned, 'precondition: the redraw is pinned').toBeTruthy()
    // both strong players on side a, both weak players on side b: the worst possible teams once the ratings change
    s = S.setLevel(s, pin.a[0], 5.5); s = S.setLevel(s, pin.a[1], 5.5); s = S.setLevel(s, pin.b[0], 2); s = S.setLevel(s, pin.b[1], 2)
    s = S.finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    const m = s.courts[0].match!
    const games = (id: string) => s.matches.filter((x) => [...x.a, ...x.b].includes(id)).length
    return { s, pin, m, games, strong: pin.a }
  }

  it('Skill balanced: the pinned four still play, nobody owed a game is passed over, and the teams follow the new ratings', () => {
    const { pin, m, games, strong } = scenario('skill')
    expect([...m.a, ...m.b].sort()).toEqual([...pin.a, ...pin.b].sort())
    expect([...m.a, ...m.b].map(games), 'the four who start have not played yet').toEqual([0, 0, 0, 0])
    expect(m.a.filter((id) => strong.includes(id)).length, 'one strong player on each side').toBe(1)
    expect(m.b.filter((id) => strong.includes(id)).length, 'one strong player on each side').toBe(1)
  })
  it('Fair rotation: the pinned teams are replayed exactly, because ratings play no part there', () => {
    const { pin, m } = scenario('fair')
    expect([...m.a].sort()).toEqual([...pin.a].sort())
    expect([...m.b].sort()).toEqual([...pin.b].sort())
  })
})
