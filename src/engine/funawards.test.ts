import { describe, expect, it } from 'vitest'
import * as S from './session'
import { AWARD_PRIORITY, MAX_AWARDS, awards, highlightsNotInAwards, spread, type Award } from './insights'
import { MIN, closeCalls, comeback, courtWarrior, favourite, freshLegs, giantSlayer, hotPair, neverOutOfIt, perfectPartner, steady } from './funAwards'
import { standings, summarize } from './stats'
import type { Match, Session } from './types'

/**
 * The extra, always-positive awards. Every expected winner below is worked out by hand from a small list of games (the arithmetic is in the
 * comments); nothing is taken from the code under test. Each award has a night that earns it AND a near miss that must not.
 */

const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` }))
let counter = 0
/** `g(a, b, w)`: side a played side b, `w` is the winning side. Scores are optional. */
function g(a: string[], b: string[], w: 'a' | 'b', sc?: [number, number], ms = 600_000): Match {
  counter++
  return { id: `g${counter}`, seq: counter, court: 'Court 1', a, b, scoreA: sc ? sc[0] : null, scoreB: sc ? sc[1] : null, winner: w, at: counter, ms }
}
function night(n: number, games: (id: (i: number) => string) => Match[], cfg: { format?: 'doubles' | 'singles' } = {}): Session {
  counter = 0
  const s = S.createSession('t', { courts: 1, ...cfg }, names(n))
  const id = (i: number) => s.players[i - 1].id // P1 is id(1)
  s.matches = games(id).map((m, i) => ({ ...m, id: `g${i + 1}`, seq: i + 1, at: i + 1 }))
  s.seq = s.matches.length
  return s
}
const nameOf = (s: Session, ids: string[]) => ids.map((i) => s.players.find((p) => p.id === i)!.name).sort()

describe('Comeback Kid', () => {
  it('names the player whose second half was far better than their first', () => {
    // P1 plays 6 games against P2: loses the first 3, wins the last 3. First half 0 wins, second half 3 wins, swing +3 (needs +2).
    const s = night(4, (p) => [
      g([p(1), p(3)], [p(2), p(4)], 'b'), g([p(1), p(3)], [p(2), p(4)], 'b'), g([p(1), p(3)], [p(2), p(4)], 'b'),
      g([p(1), p(3)], [p(2), p(4)], 'a'), g([p(1), p(3)], [p(2), p(4)], 'a'), g([p(1), p(3)], [p(2), p(4)], 'a'),
    ])
    const h = comeback(s)!
    expect(nameOf(s, h.ids)).toEqual(['P1', 'P3'])
    expect(h.value).toBe(3)
  })
  it('a steady player is not named, and neither is a swing that is too small or a sample that is too short', () => {
    // 6 games alternating W L W L W L: first half W L W = 2 wins, second half L W L = 1 win, swing -1: not a comeback
    const steady6 = night(4, (p) => [0, 1, 0, 1, 0, 1].map((x) => g([p(1), p(3)], [p(2), p(4)], x ? 'b' : 'a')))
    expect(comeback(steady6)).toBeNull()
    // only 4 games, however good the swing: below the minimum
    const short = night(4, (p) => [g([p(1), p(3)], [p(2), p(4)], 'b'), g([p(1), p(3)], [p(2), p(4)], 'b'), g([p(1), p(3)], [p(2), p(4)], 'a'), g([p(1), p(3)], [p(2), p(4)], 'a')])
    expect(short.matches.length).toBeLessThan(MIN.comebackGames)
    expect(comeback(short)).toBeNull()
  })
})

describe('Never Out of It', () => {
  it('needs a sub-.500 night, two losses before the last game, and a win in it', () => {
    // P1 plays 5 games: W L L L ... wait the last is W. Results for P1: L, L, W, L... build exactly: L L W L L W? Use 5 games: W, L, L, L? No:
    // games for P1 (side a with P3): L, L, L, L(no)... Keep it exact: [L, W, L, L, W] = 2 wins of 5 (sub-.500); the two before the last are L, L; the last is W.
    const res = ['b', 'a', 'b', 'b', 'a'] as const // 'a' = P1 wins
    const s = night(4, (p) => res.map((w) => g([p(1), p(3)], [p(2), p(4)], w)))
    const holders = neverOutOfIt(s)!
    expect(nameOf(s, holders.ids)).toEqual(['P1', 'P3'])
  })
  it('a winning night, or a win with no losing run before it, is not named', () => {
    const winning = night(4, (p) => ['a', 'a', 'b', 'a', 'a'].map((w) => g([p(1), p(3)], [p(2), p(4)], w as 'a' | 'b')))
    expect(neverOutOfIt(winning)).toBeNull() // 4 wins of 5: not a sub-.500 night
    const noRun = night(4, (p) => ['b', 'b', 'a', 'b', 'a'].map((w) => g([p(1), p(3)], [p(2), p(4)], w as 'a' | 'b')))
    // P1: L L W L W = 2 of 5. The two before the last are W then L, so the last win follows a win: not a turnaround.
    expect(nameOf(noRun, neverOutOfIt(noRun)?.ids ?? [])).not.toContain('P1')
  })
})

describe('Giant Slayer', () => {
  it('names a lower-half player who beat the leaders', () => {
    // 8 players in singles: P1 wins most, P8 loses most, but P8 beats P1 once.
    const s = night(8, (p) => {
      const out: Match[] = []
      for (let i = 1; i <= 7; i++) for (let j = i + 1; j <= 8; j++) out.push(g([p(i)], [p(j)], 'a')) // lower number always wins...
      out.push(g([p(8)], [p(1)], 'a')) // ...except one upset: P8 beats P1
      return out
    }, { format: 'singles' })
    const h = giantSlayer(s)!
    expect(nameOf(s, h.ids)).toEqual(['P8'])
    expect(h.value).toBe(1)
  })
  it('is not given with fewer than 6 players who played, even when a lower player clearly beat a leader', () => {
    // 5 singles players. P1 beats everyone, P5 loses to everyone except P1, whom P5 beats once: an upset, but only 5 played.
    const five = night(5, (p) => {
      const out: Match[] = []
      for (let i = 1; i <= 4; i++) for (let j = i + 1; j <= 5; j++) out.push(g([p(i)], [p(j)], 'a'))
      out.push(g([p(5)], [p(1)], 'a'))
      return out
    }, { format: 'singles' })
    expect(five.matches.length).toBe(11)
    expect(giantSlayer(five)).toBeNull()
    // the same night with a sixth player who also played IS enough, and the upset is named
    const six = night(6, (p) => {
      const out: Match[] = []
      for (let i = 1; i <= 5; i++) for (let j = i + 1; j <= 6; j++) out.push(g([p(i)], [p(j)], 'a'))
      out.push(g([p(6)], [p(1)], 'a'))
      return out
    }, { format: 'singles' })
    expect(nameOf(six, giantSlayer(six)!.ids)).toEqual(['P6'])
  })
  it('a leader who beats other leaders is not a giant slayer', () => {
    const s = night(6, (p) => {
      const out: Match[] = []
      for (let i = 1; i <= 5; i++) for (let j = i + 1; j <= 6; j++) out.push(g([p(i)], [p(j)], 'a'))
      return out
    }, { format: 'singles' })
    expect(giantSlayer(s)).toBeNull() // nobody in the lower half ever beat a leader
  })
})

describe('Perfect Partner', () => {
  it('names the player whose partners win more with them than without', () => {
    // 6 players. P1 partners P2, P3, P4 in turn and wins every one of those games (3 wins). P2, P3, P4 also play other games without P1 and lose them all.
    const s = night(6, (p) => [
      g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(3)], [p(5), p(6)], 'a'), g([p(1), p(4)], [p(5), p(6)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a'),
      g([p(2), p(3)], [p(4), p(5)], 'b'), g([p(3), p(4)], [p(2), p(6)], 'b'), g([p(2), p(4)], [p(3), p(6)], 'b'),
    ])
    const h = perfectPartner(s)!
    expect(nameOf(s, h.ids)).toContain('P1')
    expect(h.value).toBeGreaterThan(0)
  })
  it('two partners are not enough: three different people are needed, even with plenty of games and a big lift', () => {
    // P1 partners only P2 and P3, winning all 6 games with them. P2 and P3 lose every game without P1. A big lift, but only 2 partners.
    const s = night(6, (p) => [
      g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a'),
      g([p(1), p(3)], [p(5), p(6)], 'a'), g([p(1), p(3)], [p(5), p(6)], 'a'), g([p(1), p(3)], [p(5), p(6)], 'a'),
      g([p(2), p(3)], [p(5), p(6)], 'b'), g([p(2), p(3)], [p(5), p(6)], 'b'),
    ])
    expect(perfectPartner(s)).toBeNull()
  })
  it('needs enough games and enough different partners', () => {
    const few = night(6, (p) => [g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a')])
    // P1 has 4 games but only ONE partner (P2): below the 3 different partners needed
    expect(perfectPartner(few)).toBeNull()
  })
})

describe('Fresh Legs', () => {
  it('names someone who joined after the first game and mostly won', () => {
    const s = night(6, (p) => [
      g([p(1), p(2)], [p(3), p(4)], 'a'),
      g([p(1), p(2)], [p(3), p(4)], 'a'),
      g([p(5), p(2)], [p(3), p(4)], 'a'), g([p(5), p(1)], [p(3), p(4)], 'a'), g([p(5), p(2)], [p(1), p(4)], 'a'),
    ])
    s.players[4].intervals = [[2, null]] // P5 joined after the second game
    const h = freshLegs(s)!
    expect(nameOf(s, h.ids)).toEqual(['P5'])
    expect(h.extra).toBe(3)
  })
  it('someone who was there from the start, or lost most of their games, is not named', () => {
    const s = night(6, (p) => [
      g([p(5), p(2)], [p(3), p(4)], 'b'), g([p(5), p(1)], [p(3), p(4)], 'b'), g([p(5), p(2)], [p(1), p(4)], 'b'), g([p(1), p(2)], [p(3), p(4)], 'a'),
    ])
    s.players[4].intervals = [[0, null]]
    expect(freshLegs(s)).toBeNull() // P5 was there from the start
    s.players[4].intervals = [[1, null]]
    expect(freshLegs(s)).toBeNull() // P5 joined late but lost the games they played
  })
})

describe('Close Calls', () => {
  it('counts games decided by 2 or fewer, win or lose, when every game has a score', () => {
    const s = night(4, (p) => [
      g([p(1), p(3)], [p(2), p(4)], 'a', [11, 9]), g([p(1), p(3)], [p(2), p(4)], 'b', [10, 12]), g([p(1), p(2)], [p(3), p(4)], 'a', [11, 4]),
    ])
    const h = closeCalls(s)!
    expect(h.value).toBe(2)
    expect(nameOf(s, h.ids)).toEqual(['P1', 'P2', 'P3', 'P4'])
  })
  it('does nothing on a night without scores, or when even one game has no score', () => {
    expect(closeCalls(night(4, (p) => [g([p(1), p(3)], [p(2), p(4)], 'a'), g([p(1), p(3)], [p(2), p(4)], 'a')]))).toBeNull()
    const mixed = night(4, (p) => [g([p(1), p(3)], [p(2), p(4)], 'a', [11, 9]), g([p(1), p(3)], [p(2), p(4)], 'a', [12, 10]), g([p(1), p(3)], [p(2), p(4)], 'a')])
    expect(closeCalls(mixed)).toBeNull()
  })
})

describe('Everyone\'s Favourite', () => {
  it('names the player with the most different partners', () => {
    // P1 partners P2, P3, P4, P5 (4 people). Nobody else partners more than 3 different people.
    const s = night(6, (p) => [
      g([p(1), p(2)], [p(3), p(4)], 'a'), g([p(1), p(3)], [p(2), p(6)], 'a'), g([p(1), p(4)], [p(2), p(6)], 'a'), g([p(1), p(5)], [p(2), p(6)], 'a'),
    ])
    const h = favourite(s)!
    expect(nameOf(s, h.ids)).toEqual(['P1'])
    expect(h.value).toBe(4)
  })
})

describe('In the Flow (steady)', () => {
  it('names the player who sat out the fewest games between their own', () => {
    // 6 players, games in order. P1 plays games 1,2,3,4 (gap 0 each). P2 plays 1,3,5,7 (gap 1 each). Nobody else has 4 games.
    const s = night(6, (p) => [
      g([p(1), p(2)], [p(3), p(4)], 'a'), g([p(1), p(5)], [p(3), p(4)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(5)], [p(3), p(4)], 'a'),
      g([p(2), p(5)], [p(3), p(6)], 'a'), g([p(5), p(6)], [p(3), p(4)], 'a'), g([p(2), p(5)], [p(3), p(4)], 'a'),
    ])
    const h = steady(s)!
    expect(nameOf(s, h.ids)).toContain('P1')
    expect(h.value).toBe(0)
  })
})

describe('Court Warrior and Hot Pair', () => {
  it('Court Warrior needs at least 10 minutes on court', () => {
    const quick = night(4, (p) => [g([p(1), p(3)], [p(2), p(4)], 'a', undefined, 60_000)])
    expect(courtWarrior(quick)).toBeNull()
    const long = night(4, (p) => [g([p(1), p(3)], [p(2), p(4)], 'a', undefined, 20 * 60_000)])
    expect(courtWarrior(long)!.value).toBe(20)
  })
  it('Hot Pair skips the pair Dynamic Duo already names and never picks between two equal pairs', () => {
    const s = night(6, (p) => [
      g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a'), g([p(1), p(2)], [p(5), p(6)], 'a'),
      g([p(3), p(4)], [p(5), p(6)], 'a'), g([p(3), p(4)], [p(5), p(6)], 'a'), g([p(3), p(4)], [p(5), p(6)], 'a'),
    ])
    // P1+P2 and P3+P4 both won 3 of 3: with nobody skipped, the two are equal, so none is named
    expect(hotPair(s, [])).toBeNull()
    // once P1+P2 is skipped (Dynamic Duo has them), P3+P4 is the only one left and is named
    const hp = hotPair(s, [s.players[0].id, s.players[1].id])!
    expect(nameOf(s, hp.ids)).toEqual(['P3', 'P4'])
    expect(hp.wins).toBe(3)
  })
})

describe('Dynamic Duo no longer depends on the order the games were recorded', () => {
  it('ranks wins first: a 5-1 pair beats a 3-0 pair', () => {
    const s = night(8, (p) => [
      ...[0, 1, 2, 3, 4].map(() => g([p(1), p(2)], [p(7), p(8)], 'a')), g([p(1), p(2)], [p(7), p(8)], 'b'),
      g([p(3), p(4)], [p(7), p(8)], 'a'), g([p(3), p(4)], [p(7), p(8)], 'a'), g([p(3), p(4)], [p(7), p(8)], 'a'),
    ])
    const d = awards(s).find((a) => a.id === 'duo')!
    expect(d.winner).toBe('P1 & P2') // 5 wins beats 3 wins, even though 3-0 is 100% and 5-1 is 83%
    expect(d.detail).toBe('5–1 as partners')
  })
  it('names every pair that is level on wins and on share, whichever was recorded first', () => {
    const games = (p: (i: number) => string) => [
      g([p(1), p(2)], [p(7), p(8)], 'a'), g([p(1), p(2)], [p(7), p(8)], 'a'), g([p(1), p(2)], [p(7), p(8)], 'a'),
      g([p(3), p(4)], [p(7), p(8)], 'a'), g([p(3), p(4)], [p(7), p(8)], 'a'), g([p(3), p(4)], [p(7), p(8)], 'a'),
    ]
    const s = night(8, games)
    const flipped: Session = { ...s, matches: [...s.matches].reverse() }
    for (const x of [s, flipped]) {
      const d = awards(x).find((a) => a.id === 'duo')!
      expect([...d.who!].sort()).toEqual(['P1', 'P2', 'P3', 'P4'])
      expect(d.tied).toBe(2)
    }
    expect(awards(s).find((a) => a.id === 'duo')!.winner).toBe(awards(flipped).find((a) => a.id === 'duo')!.winner)
  })
})

describe('the awards list as a whole', () => {
  function randomNight(seed: number, n: number, games: number, scored: boolean): Session {
    let a = seed >>> 0
    const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    let s = S.createSession('t', { courts: 2 }, names(n))
    const order = s.courts.map((x) => x.id)
    for (let i = 0; i < games; i++) {
      const live = order.map((id) => s.courts.find((x) => x.id === id)!).filter((x) => x?.match)
      if (!live.length) break
      const c = live[0]; order.splice(order.indexOf(c.id), 1); order.push(c.id)
      const wa = r() < 0.5
      const lo = Math.floor(r() * 10)
      s = S.finishMatch(s, c.id, { winner: wa ? 'a' : 'b', scoreA: scored ? (wa ? 11 : lo) : null, scoreB: scored ? (wa ? lo : 11) : null })
    }
    return s
  }

  it('never says anything about losing: no award title or sentence uses a losing word', () => {
    const banned = /\b(loss|losses|lost|losing|worst|bottom|last place|fewest wins|loser)\b/i
    let checked = 0
    for (let seed = 1; seed <= 80; seed++) for (const scored of [false, true]) {
      for (const a of awards(randomNight(seed, 8 + (seed % 7), 40, scored))) {
        checked++
        expect(`${a.title} ${a.detail}`, `seed ${seed}: ${a.title}`).not.toMatch(banned)
      }
    }
    expect(checked).toBeGreaterThan(500)
  })

  it('never shows more than the cap, every award at most once, and every id is known', () => {
    for (let seed = 1; seed <= 80; seed++) {
      const list = awards(randomNight(seed, 14, 60, true))
      expect(list.length).toBeLessThanOrEqual(MAX_AWARDS)
      expect(new Set(list.map((a) => a.id)).size).toBe(list.length)
      for (const a of list) expect(AWARD_PRIORITY, a.id).toContain(a.id)
    }
  })

  it('names every holder it lists and nobody who has not played', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const s = randomNight(seed, 12, 36, false)
      const played = new Set(s.matches.flatMap((m) => [...m.a, ...m.b]).map((id) => s.players.find((p) => p.id === id)!.name))
      for (const a of awards(s)) for (const n of a.who ?? []) expect(played.has(n), `${a.title}: ${n} never played`).toBe(true)
    }
  })

  it('gives the same awards whatever order the players and games are stored in', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = randomNight(seed, 12, 40, seed % 2 === 0)
      const flipped: Session = { ...s, players: [...s.players].reverse(), matches: [...s.matches].reverse() }
      const key = (x: Session) => awards(x).map((a) => `${a.id}:${[...(a.who ?? [])].sort().join('+')}`).sort()
      expect(key(flipped), `seed ${seed}`).toEqual(key(s))
    }
  })

  it('no extra highlight repeats an award', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = randomNight(seed, 12, 40, false)
      const have = new Set(awards(s).map((a) => a.id))
      for (const h of highlightsNotInAwards(s)) expect(have.has(h.key), `seed ${seed}: ${h.label} repeats an award`).toBe(false)
    }
  })

  it('reaches people lower in the table: far more of the bottom third are named than by the original six awards', () => {
    const ORIGINAL = new Set(['iron', 'clutch', 'social', 'marathon', 'streak', 'duo'])
    let bottom = 0, withAll = 0, withOriginal = 0
    for (let seed = 1; seed <= 60; seed++) {
      const s = randomNight(seed, 12, 50, false)
      const rows = S_standings(s)
      const list = awards(s)
      const all = new Set(list.flatMap((a) => a.who ?? []))
      const orig = new Set(list.filter((a) => ORIGINAL.has(a.id)).flatMap((a) => a.who ?? []))
      for (const r of rows.slice(Math.ceil((rows.length * 2) / 3))) { bottom++; if (all.has(r.name)) withAll++; if (orig.has(r.name)) withOriginal++ }
    }
    // measured on this fixture set: about 66% vs about 25%. The test only asks for a clear gap, not the exact number.
    expect(withAll / bottom).toBeGreaterThan(0.45)
    expect(withAll).toBeGreaterThan(withOriginal * 1.5)
  })
})

import { standings as S_standings } from './stats'

describe('the cap (spread)', () => {
  const award = (id: string, who: string[]): Award => ({ id, emoji: 'x', title: id, winner: who.join(' & '), detail: 'd', who })

  it('keeps everything when the list is within the cap, in the same order', () => {
    const list = AWARD_PRIORITY.slice(0, 5).map((id, i) => award(id, ['P' + i]))
    expect(spread(list)).toEqual(list)
  })

  it('with 16 awards, drops exactly two and keeps the order of the rest', () => {
    const list = AWARD_PRIORITY.map((id, i) => award(id, ['P' + (i % 12)]))
    expect(list.length).toBe(16)
    const out = spread(list)
    expect(out.length).toBe(MAX_AWARDS)
    const order = out.map((a) => list.indexOf(a))
    expect([...order].sort((x, y) => x - y)).toEqual(order) // original reading order kept
  })

  it('drops an award held by someone who already holds many others before an award held by a person with only one', () => {
    // P0 holds 15 of the 16 awards. The 16th is held by a lone person P9. Dropping two must remove P0's awards, never the lone one.
    const list = AWARD_PRIORITY.map((id, i) => award(id, [i === 15 ? 'P9' : 'P0']))
    const out = spread(list)
    expect(out.map((a) => a.id)).toContain(AWARD_PRIORITY[15])
    expect(out.filter((a) => a.who![0] === 'P0').length).toBe(MAX_AWARDS - 1)
  })

  it('is deterministic: the same list always gives the same answer, however it is arranged in memory', () => {
    const list = AWARD_PRIORITY.map((id, i) => award(id, ['P' + (i % 5)]))
    expect(spread(list).map((a) => a.id)).toEqual(spread([...list]).map((a) => a.id))
  })
})

describe('a game stored twice under one id is one game in the awards and the totals', () => {
  // Ann+Bob beat Cat+Dan: that record is stored TWICE under the same id. One other game: Ann+Cat beat Bob+Dan. Counted once the night is
  // 2 games; Ann and Bob have played 1 game as partners and won it, and Ann and Cat 1 game.
  function dupNight(): Session {
    const s = night(4, (p) => [
      { ...g([p(1), p(2)], [p(3), p(4)], 'a', [11, 5]), id: 'dup' },
      { ...g([p(1), p(2)], [p(3), p(4)], 'a', [11, 5]), id: 'dup' },
      { ...g([p(1), p(3)], [p(2), p(4)], 'a', [11, 9]), id: 'other' },
    ])
    // night() renames ids, so put the duplicate ids back
    s.matches[0].id = 'dup'; s.matches[1].id = 'dup'; s.matches[2].id = 'other'
    return s
  }
  it('the summary counts the repeated record once', () => {
    const s = dupNight()
    expect(s.matches.length).toBe(3)
    expect(summarize(s).matches).toBe(2)
    expect(summarize(s).totalPoints).toBe(11 + 5 + 11 + 9)
  })
  it('no award is built from the repeat: a pair with only 2 real games together is not a Dynamic Duo', () => {
    // Ann & Bob really played 2 games together (ids g1 and g2) and won both; g2 is stored twice, so there are 3 RECORDS. Dynamic Duo needs
    // 3 games together: 3 records would wrongly give it, 2 real games must not.
    const s = night(4, (p) => [
      g([p(1), p(2)], [p(3), p(4)], 'a', [11, 5]),
      g([p(1), p(2)], [p(3), p(4)], 'a', [11, 6]),
      g([p(1), p(2)], [p(3), p(4)], 'a', [11, 6]),
    ])
    s.matches[0].id = 'g1'; s.matches[1].id = 'g2'; s.matches[2].id = 'g2'
    expect(s.matches.length).toBe(3)
    expect(awards(s).find((a) => a.id === 'duo'), 'two real games together is not enough').toBeUndefined()
    // control: with a genuine third game the same pair IS the duo
    s.matches[2].id = 'g3'
    expect(awards(s).find((a) => a.id === 'duo')?.winner).toBe('P1 & P2')
  })
  it('the table, the summary and the awards all agree on the number of games', () => {
    const s = dupNight()
    const rows = standings(s)
    const ann = rows.find((r) => r.name === 'P1')!
    expect(ann.played).toBe(2)
    expect(summarize(s).matches).toBe(2)
  })
})

describe('wording that fits the format', () => {
  it('singles: Social Butterfly never talks about partners', () => {
    // 6 singles players. P1 faces all 5 others; the rest only meet P1 and one neighbour, so P1 is the only one with 5 different opponents.
    const s = night(6, (p) => [
      g([p(1)], [p(2)], 'a'), g([p(1)], [p(3)], 'a'), g([p(1)], [p(4)], 'a'), g([p(1)], [p(5)], 'a'), g([p(1)], [p(6)], 'a'),
      g([p(2)], [p(3)], 'a'), g([p(4)], [p(5)], 'a'),
    ], { format: 'singles' })
    const social = awards(s).find((a) => a.id === 'social')
    expect(social, 'P1 met everyone, nobody else did').toBeTruthy()
    expect(social!.winner).toBe('P1')
    expect(social!.detail).not.toMatch(/partner/i)
    expect(social!.detail).toBe('faced 5 different opponents')
  })
  it('doubles: the Social Butterfly sentence says how many different people were met, partners and opponents together', () => {
    const s = night(6, (p) => [
      g([p(1), p(2)], [p(3), p(4)], 'a'), g([p(1), p(3)], [p(5), p(6)], 'a'), g([p(1), p(4)], [p(2), p(5)], 'a'), g([p(1), p(5)], [p(3), p(6)], 'a'),
    ])
    const social = awards(s).find((a) => a.id === 'social')
    // P1 played with 2, 3, 4 and 5 and against 3, 4, 5, 6 and 2: all five other players, whichever side they were on
    expect(social?.winner).toBe('P1')
    expect(social?.detail).toBe('met 5 different people (partners and opponents)')
  })
  it('a rematch of two single players says "leads", and of two pairs says "lead"', async () => {
    const { rivalryFor } = await import('./insights')
    const single = night(4, (p) => [g([p(1)], [p(2)], 'a'), g([p(1)], [p(2)], 'a')], { format: 'singles' })
    const a = single.players[0].id, b = single.players[1].id
    expect(rivalryFor(single, [a], [b])!.text).toBe('Rematch alert: P1 leads 2–0 tonight')
    expect(rivalryFor(single, [b], [a])!.text).toBe('Rematch alert: P1 leads 2–0 tonight')
    const dbl = night(4, (p) => [g([p(1), p(2)], [p(3), p(4)], 'a')])
    const [w, x, y, z] = dbl.players.map((q) => q.id)
    expect(rivalryFor(dbl, [w, x], [y, z])!.text).toBe('Rematch alert: P1 & P2 lead 1–0 tonight')
  })
})
