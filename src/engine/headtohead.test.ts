import { describe, expect, it } from 'vitest'
import * as S from './session'
import { placesOf, standings, tieNote } from './stats'
import type { Session } from './types'

/**
 * Head-to-head splits a tie between EXACTLY two players who are level on win rate, diff and wins. It counts only games where the two
 * were on opposite sides; partners never count. With three or more level, it does nothing (a head-to-head can run in a circle).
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
    // the two really are level on win rate, diff and wins, so the head-to-head is what decides
    expect([h.wins, h.losses, h.diff]).toEqual([a.wins, a.losses, a.diff])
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
    expect(a.h2h ?? 0).toBe(0)
  })
})

describe('head-to-head never splits three or more', () => {
  it('a three-way level tie with a circular head-to-head stays tied', () => {
    // A beats B, B beats C, C beats A, and each has the same W-L and diff
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E', 'F'], [
      { a: ['A', 'D'], b: ['B', 'E'], winner: 'a' },
      { a: ['B', 'D'], b: ['C', 'E'], winner: 'a' },
      { a: ['C', 'D'], b: ['A', 'E'], winner: 'a' },
    ])
    const rows = standings(s)
    const trio = ['A', 'B', 'C'].map((n) => rows.find((r) => r.name === n)!)
    const p = trio.map((r) => placesOf(rows)[rows.indexOf(r)])
    expect(new Set(p).size).toBe(1)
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
    // Team A and Team B both finish 2-1. B beat A head-to-head. C is 1-2 and D is 0-2 so nobody else is level with them.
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
