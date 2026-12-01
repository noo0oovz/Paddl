import { describe, expect, it } from 'vitest'
import * as S from './session'
import { placesOf, standings, tieNote } from './stats'
import type { Session } from './types'

/**
 * Head-to-head separates players who are level on total wins AND win %. It counts only games where the two were on opposite sides (partners never
 * count) and only among the players still tied at that step (a mini-league). Three or more tied players are split by their direct games; a circle
 * (A beat B, B beat C, C beat A) leaves them equal. When a step splits a group, each part is ranked again using only its own members.
 */

// Build a session where every game is a list of [a, b] winners/losers so the records are exact.
// games: each entry = { a: [ids], b: [ids], winner: 'a' | 'b' }
function sessionFrom(names: string[], games: { a: string[]; b: string[]; winner: 'a' | 'b' }[]): Session {
  let s = S.createSession('t', { courts: 1, format: 'doubles', mode: 'fair' }, names.map((name) => ({ name })))
  const ids = Object.fromEntries(s.players.map((p) => [p.name, p.id]))
  // write the finished matches directly (same shape the engine stores), so the test does not depend on the queue
  s = {
    ...s,
    matches: games.map((g, i) => ({
      id: 'm' + (i + 1), seq: i + 1, court: s.courts[0].name,
      a: g.a.map((n) => ids[n]), b: g.b.map((n) => ids[n]),
      scoreA: null, scoreB: null, winner: g.winner, at: 1000 + i, ms: 60000,
    })),
    seq: games.length,
  }
  return s
}


describe('head-to-head breaks a 2-way tie', () => {
  it('two level players: the one who beat the other head-to-head ranks first, and they do not share a place', () => {
    // H and A are both 2-1 with the same diff and nobody else has that record. H and A were opponents once (G+H beat A+F), so H is ahead.
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], [
      { a: ['A', 'C'], b: ['B', 'D'], winner: 'a' },
      { a: ['A', 'E'], b: ['F', 'G'], winner: 'a' },
      { a: ['B', 'E'], b: ['F', 'H'], winner: 'a' },
      { a: ['A', 'F'], b: ['G', 'H'], winner: 'b' },
      { a: ['B', 'G'], b: ['C', 'H'], winner: 'b' },
    ])
    const rows = standings(s)
    const h = rows.find((r) => r.name === 'H')!, a = rows.find((r) => r.name === 'A')!
    // the two really are level on wins and win %, so the head-to-head is what decides
    expect([h.wins, h.losses]).toEqual([a.wins, a.losses])
    expect(h.byH2h && a.byH2h, 'both rows are marked as settled by head-to-head').toBe(true)
    expect(rows.filter((r) => r.wins === h.wins && r.losses === h.losses).map((r) => r.name).sort()).toEqual(['A', 'H'])
    expect(rows.indexOf(h)).toBeLessThan(rows.indexOf(a))
    const p = placesOf(rows)
    expect(p[rows.indexOf(a)]).toBe(p[rows.indexOf(h)] + 1)
  })

  it('without the head-to-head game the same two players are tied', () => {
    // A and H are both 2-1 again, but A lost while partnering G+... and H's loss came in a game A was not in: they never faced each other
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], [
      { a: ['A', 'C'], b: ['B', 'D'], winner: 'a' }, // A W
      { a: ['A', 'E'], b: ['F', 'G'], winner: 'a' }, // A W
      { a: ['H', 'E'], b: ['F', 'B'], winner: 'a' }, // H W
      { a: ['H', 'C'], b: ['D', 'G'], winner: 'a' }, // H W
      { a: ['A', 'F'], b: ['D', 'B'], winner: 'b' }, // A L (H not in it)
      { a: ['H', 'G'], b: ['E', 'F'], winner: 'b' }, // H L (A not in it)
    ])
    const rows = standings(s)
    const lvl = rows.filter((r) => r.wins === 2 && r.losses === 1)
    const p = placesOf(rows)
    // exactly two are level, they were never opponents, so nothing splits them: they share a place
    expect(lvl.map((r) => r.name).sort()).toEqual(['A', 'H'])
    expect(p[rows.indexOf(lvl[0])]).toBe(p[rows.indexOf(lvl[1])])
  })

  it('a 1-1 head-to-head stays tied (nobody beat the other)', () => {
    const s = sessionFrom(['A', 'B', 'C', 'D'], [
      { a: ['A', 'C'], b: ['B', 'D'], winner: 'a' }, // A beats B
      { a: ['B', 'C'], b: ['A', 'D'], winner: 'a' }, // B beats A
    ])
    const rows = standings(s)
    const a = rows.find((r) => r.name === 'A')!, b = rows.find((r) => r.name === 'B')!
    expect(a.wins).toBe(b.wins)
    expect(placesOf(rows)[rows.indexOf(a)]).toBe(placesOf(rows)[rows.indexOf(b)])
  })

  it('partners never count: games where the two were on the SAME side do not separate them', () => {
    // A and B are 3-1 each and exactly level. Their only real meeting is 1-1 (each beat the other once), so they stay tied.
    // Two more games have them on the SAME side; those must not count, or the partner games would tip the tie.
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E', 'F'], [
      { a: ['A', 'C'], b: ['B', 'D'], winner: 'a' }, // opposed: A beats B
      { a: ['B', 'C'], b: ['A', 'D'], winner: 'a' }, // opposed: B beats A  -> 1-1
      { a: ['A', 'B'], b: ['E', 'F'], winner: 'a' }, // partners: both win
      { a: ['A', 'B'], b: ['C', 'D'], winner: 'a' }, // partners: both win again (a miscount would give A +2 here)
      { a: ['C', 'E'], b: ['D', 'F'], winner: 'b' }, // C loses here, so C is 2-2 and cannot join A and B
    ])
    const rows = standings(s)
    const a = rows.find((r) => r.name === 'A')!, b = rows.find((r) => r.name === 'B')!
    expect([a.wins, a.losses]).toEqual([b.wins, b.losses])
    expect(rows.filter((r) => r.wins === a.wins && r.losses === a.losses).map((r) => r.name).sort()).toEqual(['A', 'B'])
    expect(placesOf(rows)[rows.indexOf(a)]).toBe(placesOf(rows)[rows.indexOf(b)])
    expect(a.byH2h || b.byH2h, 'nothing was settled by head-to-head, so no row is marked').toBe(false)
  })
})

describe('head-to-head among three or more: a mini-league of their direct games', () => {
  it('a three-way tie with a circular head-to-head stays tied', () => {
    // A beats B, B beats C, C beats A: each of the three has one head-to-head win and one loss
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E', 'F'], [
      { a: ['A', 'D'], b: ['B', 'E'], winner: 'a' },
      { a: ['B', 'D'], b: ['C', 'E'], winner: 'a' },
      { a: ['C', 'D'], b: ['A', 'E'], winner: 'a' },
    ])
    const rows = standings(s)
    const trio = ['A', 'B', 'C'].map((n) => rows.find((r) => r.name === n)!)
    expect(trio.map((r) => [r.wins, r.losses])).toEqual([[1, 1], [1, 1], [1, 1]])
    const p = trio.map((r) => placesOf(rows)[rows.indexOf(r)])
    expect(new Set(p).size).toBe(1)
    expect(trio.some((r) => r.byH2h), 'a circle settles nobody').toBe(false)
  })

  it('three tied players with a clear order among their own games are split: A beat B and C, B beat C', () => {
    // singles games written directly. A, B and C are all 2-2; X and Y are outside opponents.
    const s = sessionFrom(['A', 'B', 'C', 'X', 'Y'], [
      { a: ['A'], b: ['B'], winner: 'a' }, { a: ['A'], b: ['C'], winner: 'a' }, { a: ['B'], b: ['C'], winner: 'a' },
      { a: ['X'], b: ['A'], winner: 'a' }, { a: ['Y'], b: ['A'], winner: 'a' },
      { a: ['B'], b: ['X'], winner: 'a' }, { a: ['Y'], b: ['B'], winner: 'a' },
      { a: ['C'], b: ['X'], winner: 'a' }, { a: ['C'], b: ['Y'], winner: 'a' },
    ])
    const rows = standings(s)
    const rec = (n: string) => { const r = rows.find((x) => x.name === n)!; return [r.wins, r.losses] }
    expect([rec('A'), rec('B'), rec('C')]).toEqual([[2, 2], [2, 2], [2, 2]])
    const order = rows.map((r) => r.name)
    expect(order.indexOf('A')).toBeLessThan(order.indexOf('B'))
    expect(order.indexOf('B')).toBeLessThan(order.indexOf('C'))
    const p = placesOf(rows), at = (n: string) => p[order.indexOf(n)]
    expect(at('B')).toBe(at('A') + 1)
    expect(at('C')).toBe(at('B') + 1)
    expect(['A', 'B', 'C'].every((n) => rows.find((r) => r.name === n)!.byH2h)).toBe(true)
  })

  it('after a step splits a group, each part is ranked again from the start using only its own members', () => {
    // A, B, C, D are all 3-3. Among the four: A beat B and C, B beat C and D, C beat D, D beat A. That is 2 head-to-head wins for A and B and
    // 1 for C and D, so the group splits into {A, B} and {C, D}. In the first part the only game left is A beat B, in the second C beat D.
    const s = sessionFrom(['A', 'B', 'C', 'D', 'X', 'Y', 'Z'], [
      { a: ['A'], b: ['B'], winner: 'a' }, { a: ['A'], b: ['C'], winner: 'a' }, { a: ['B'], b: ['C'], winner: 'a' },
      { a: ['B'], b: ['D'], winner: 'a' }, { a: ['C'], b: ['D'], winner: 'a' }, { a: ['D'], b: ['A'], winner: 'a' },
      // outside games make every one of the four 3-3
      { a: ['A'], b: ['X'], winner: 'a' }, { a: ['Y'], b: ['A'], winner: 'a' }, { a: ['Z'], b: ['A'], winner: 'a' },
      { a: ['B'], b: ['X'], winner: 'a' }, { a: ['Y'], b: ['B'], winner: 'a' }, { a: ['Z'], b: ['B'], winner: 'a' },
      { a: ['C'], b: ['X'], winner: 'a' }, { a: ['C'], b: ['Y'], winner: 'a' }, { a: ['Z'], b: ['C'], winner: 'a' },
      { a: ['D'], b: ['X'], winner: 'a' }, { a: ['D'], b: ['Y'], winner: 'a' }, { a: ['Z'], b: ['D'], winner: 'a' },
    ])
    const rows = standings(s)
    for (const n of ['A', 'B', 'C', 'D']) { const r = rows.find((x) => x.name === n)!; expect([n, r.wins, r.losses]).toEqual([n, 3, 3]) }
    const order = rows.map((r) => r.name)
    expect(order.filter((n) => 'ABCD'.includes(n))).toEqual(['A', 'B', 'C', 'D'])
    const p = placesOf(rows), at = (n: string) => p[order.indexOf(n)]
    expect(new Set(['A', 'B', 'C', 'D'].map(at)).size, 'four different places').toBe(4)
  })

  it('the result does not depend on the order the games were recorded or on the order of the names', () => {
    const games = [
      { a: ['A'], b: ['B'], winner: 'a' as const }, { a: ['A'], b: ['C'], winner: 'a' as const }, { a: ['B'], b: ['C'], winner: 'a' as const },
      { a: ['X'], b: ['A'], winner: 'a' as const }, { a: ['Y'], b: ['A'], winner: 'a' as const },
      { a: ['B'], b: ['X'], winner: 'a' as const }, { a: ['Y'], b: ['B'], winner: 'a' as const },
      { a: ['C'], b: ['X'], winner: 'a' as const }, { a: ['C'], b: ['Y'], winner: 'a' as const },
    ]
    const base = standings(sessionFrom(['A', 'B', 'C', 'X', 'Y'], games)).map((r) => r.name)
    expect(standings(sessionFrom(['A', 'B', 'C', 'X', 'Y'], [...games].reverse())).map((r) => r.name)).toEqual(base)
    expect(standings(sessionFrom(['Y', 'C', 'X', 'B', 'A'], games)).map((r) => r.name)).toEqual(base)
  })

  it('level on wins but not on win % is settled by win % alone, with no head-to-head step', () => {
    // B is 3-0 and A is 3-3 (A lost to B, and to Z twice). Both have 3 wins; B has the better win %, even though B also beat A head-to-head.
    const s = sessionFrom(['A', 'B', 'X', 'Y', 'Z'], [
      { a: ['B'], b: ['A'], winner: 'a' }, { a: ['B'], b: ['X'], winner: 'a' }, { a: ['B'], b: ['Y'], winner: 'a' },
      { a: ['A'], b: ['X'], winner: 'a' }, { a: ['A'], b: ['Y'], winner: 'a' }, { a: ['Z'], b: ['A'], winner: 'a' },
      { a: ['Z'], b: ['A'], winner: 'a' }, { a: ['A'], b: ['Z'], winner: 'a' },
    ])
    const rows = standings(s)
    const a = rows.find((r) => r.name === 'A')!, b = rows.find((r) => r.name === 'B')!
    expect([b.wins, a.wins]).toEqual([3, 3])
    expect(b.losses).toBeLessThan(a.losses)
    expect(rows.indexOf(b)).toBeLessThan(rows.indexOf(a))
    expect(b.byH2h).toBe(false)
  })
})

describe('head-to-head is decided by the games, in both orders', () => {
  it('the table is the same whichever order the games were recorded', () => {
    const games = [
      { a: ['A', 'C'], b: ['B', 'D'], winner: 'a' as const },
      { a: ['B', 'C'], b: ['A', 'D'], winner: 'a' as const },
      { a: ['A', 'D'], b: ['C', 'B'], winner: 'b' as const },
    ]
    const s1 = sessionFrom(['A', 'B', 'C', 'D'], games)
    const s2 = sessionFrom(['A', 'B', 'C', 'D'], [...games].reverse())
    expect(standings(s1).map((r) => r.name)).toEqual(standings(s2).map((r) => r.name))
  })
})

describe('head-to-head in fixed teams, and the tie note', () => {
  it('two level teams are split by the games where one team faced the other', () => {
    let s = S.createSession('t', { courts: 1, format: 'teams', mode: 'fair' }, [], [
      [{ name: 'A1' }, { name: 'A2' }], [{ name: 'B1' }, { name: 'B2' }], [{ name: 'C1' }, { name: 'C2' }], [{ name: 'D1' }, { name: 'D2' }],
    ])
    const id = Object.fromEntries(s.players.map((p) => [p.name, p.id]))
    const game = (a: string[], b: string[], winner: 'a' | 'b', i: number) => ({
      id: 'm' + i, seq: i, court: s.courts[0].name, a: a.map((n) => id[n]), b: b.map((n) => id[n]), scoreA: null, scoreB: null, winner, at: 1000 + i, ms: 60000,
    })
    // Team A and Team B both finish 2-1. B beat A head-to-head. C is 1-1 and D is 0-2 so nobody else is level with them.
    s = {
      ...s, seq: 5,
      matches: [
        game(['B1', 'B2'], ['A1', 'A2'], 'a', 1), // B beats A
        game(['A1', 'A2'], ['C1', 'C2'], 'a', 2), // A beats C
        game(['B1', 'B2'], ['D1', 'D2'], 'a', 3), // B beats D
        game(['A1', 'A2'], ['D1', 'D2'], 'a', 4), // A beats D
        game(['C1', 'C2'], ['B1', 'B2'], 'a', 5), // C beats B
      ],
    }
    const rows = standings(s)
    const a = rows.find((r) => r.name.startsWith('A1'))!, b = rows.find((r) => r.name.startsWith('B1'))!
    expect([a.wins, a.losses]).toEqual([b.wins, b.losses])
    expect(rows.indexOf(b)).toBeLessThan(rows.indexOf(a))
    const p = placesOf(rows)
    expect(p[rows.indexOf(a)]).toBe(p[rows.indexOf(b)] + 1)
  })

  it('the note mentions head-to-head only when it actually separated someone', () => {
    const base = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
    const split = sessionFrom(base, [
      { a: ['A', 'C'], b: ['B', 'D'], winner: 'a' }, { a: ['A', 'E'], b: ['F', 'G'], winner: 'a' }, { a: ['B', 'E'], b: ['F', 'H'], winner: 'a' },
      { a: ['A', 'F'], b: ['G', 'H'], winner: 'b' }, { a: ['B', 'G'], b: ['C', 'H'], winner: 'b' },
    ])
    expect(tieNote(standings(split))).toContain('head-to-head')
    const none = sessionFrom(['A', 'B', 'C', 'D'], [{ a: ['A', 'B'], b: ['C', 'D'], winner: 'a' }])
    expect(tieNote(standings(none)) ?? '').not.toContain('head-to-head')
  })
})
