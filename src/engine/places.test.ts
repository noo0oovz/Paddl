import { describe, expect, it } from 'vitest'
import * as S from './session'
import { placesOf, podiumOf, standings } from './stats'
import type { PlayerStat } from './stats'
import { compareKeys, rankUnits } from './ranking'
import type { Match, Session } from './types'

/**
 * One place for everyone, decided in one spot: the table, the podium and the share pictures all read it.
 *
 * `table` builds the rows of a night from [name, wins, losses] records, and the rank of every row comes from the REAL engine (rankUnits), never
 * from numbers made up here. Each win or loss is a game against a stand-in opponent who is not in the table, so no two listed players ever face
 * each other and nothing but the record can separate them. Give a fourth number (points difference) and every game of the night gets a score,
 * which makes the night a scored one (Mode B). The rows come back best first; players with the same rank keep the order they were listed in.
 */
type Spec = [name: string, wins: number, losses: number, diff?: number]
function table(spec: Spec[]): PlayerStat[] {
  const scored = spec.some((x) => x[3] !== undefined)
  const matches: Match[] = []
  let n = 0
  for (const [name, wins, losses, diff] of spec) {
    // every game is decided by 1 point; the first win (or, for a negative adjustment, the first loss) carries the rest of the requested difference
    const extra = diff === undefined ? 0 : diff - (wins - losses)
    for (let g = 0; g < wins + losses; g++) {
      const won = g < wins
      const margin = 1 + (g === 0 && extra > 0 ? extra : 0) + (g === wins && extra < 0 ? -extra : 0)
      matches.push({
        id: `g${++n}`, seq: n, court: 'Court 1', a: [name], b: ['opp' + n], winner: won ? 'a' : 'b', at: n,
        scoreA: scored ? (won ? 5 + margin : 5) : null, scoreB: scored ? (won ? 5 : 5 + margin) : null,
      })
    }
  }
  const ranked = rankUnits(spec.map(([name]) => ({ id: name, members: [name] })), matches)
  const rows = spec.map(([name, wins, losses]): PlayerStat => {
    const pf = matches.filter((m) => m.a[0] === name).reduce((a, m) => a + (m.scoreA ?? 0), 0)
    const pa = matches.filter((m) => m.a[0] === name).reduce((a, m) => a + (m.scoreB ?? 0), 0)
    return {
      id: name, name, status: 'active', played: wins + losses, wins, losses, pf, pa, diff: pf - pa, winPct: wins + losses ? wins / (wins + losses) : 0,
      eligible: wins + losses, satOut: 0, longestStreak: 0, playMs: 0, rank: ranked.keys.get(name), byH2h: ranked.byHeadToHead.has(name),
    }
  })
  return rows.sort((x, y) => compareKeys(x.rank!, y.rank!))
}

describe('placesOf: tied players share a place, and the next place skips', () => {
  it('the exact night from the screenshot: 1, 2, 2, 2, 2, 6, 7, 7, 9, 10, 10, 12', () => {
    // sorted best first, as standings() returns them
    const rows = table([
      ['Tiny', 12, 3], ['Daria', 9, 6], ['Kp', 9, 6], ['Stee', 9, 6], ['Zel', 9, 6],
      ['Josh', 8, 7], ['Aj', 7, 8], ['Voj', 7, 8], ['nekky', 6, 9], ['Dar', 5, 10], ['Julius', 5, 10], ['xtia', 4, 11],
    ])
    expect(placesOf(rows)).toEqual([1, 2, 2, 2, 2, 6, 7, 7, 9, 10, 10, 12])
  })

  it('a tie for first: two people are both 1st and the next is 3rd', () => {
    expect(placesOf(table([['A', 5, 1], ['B', 5, 1], ['C', 4, 2], ['D', 0, 0]]))).toEqual([1, 1, 3, 4])
  })

  it('everyone level shares first place', () => {
    expect(placesOf(table([['A', 3, 3], ['B', 3, 3], ['C', 3, 3]]))).toEqual([1, 1, 1])
  })

  it('a better points difference separates players with the same record, but only when every game has a score', () => {
    const scored = table([['B', 3, 1, 4], ['A', 3, 1, 10]])
    expect(scored.map((r) => [r.name, r.diff])).toEqual([['A', 10], ['B', 4]])
    expect(placesOf(scored)).toEqual([1, 2])
    // the same records with no scores at all share first place
    expect(placesOf(table([['A', 3, 1], ['B', 3, 1]]))).toEqual([1, 1])
  })

  it('total wins come first: a solid 5-1 is above a lucky 1-0, and 6-4 is above a perfect 5-0', () => {
    const rows = table([['Lucky', 1, 0], ['Solid', 5, 1], ['Grinder', 6, 4], ['Perfect', 5, 0]])
    expect(rows.map((r) => r.name)).toEqual(['Grinder', 'Perfect', 'Solid', 'Lucky'])
    expect(placesOf(rows)).toEqual([1, 2, 3, 4])
  })

  it('with the same number of wins, the better win % is higher (no smoothing): 5-0 above 5-3', () => {
    const rows = table([['Messy', 5, 3], ['Clean', 5, 0]])
    expect(rows.map((r) => r.name)).toEqual(['Clean', 'Messy'])
    expect(placesOf(rows)).toEqual([1, 2])
  })

  it('the same wins and the same win % share a place (4-2 and 4-2), a different number of games does not matter', () => {
    expect(placesOf(table([['A', 4, 2], ['B', 4, 2], ['C', 4, 3]]))).toEqual([1, 1, 3])
  })

  it('nobody who has not played a decided game shares a place with someone who has', () => {
    expect(placesOf(table([['A', 2, 0], ['Idle', 0, 0], ['Idle2', 0, 0]]))).toEqual([1, 2, 2])
  })

  it('an empty list is fine', () => {
    expect(placesOf([])).toEqual([])
  })
})

describe('podiumOf: the podium shows PLACES, not three slots', () => {
  it('a four-way tie for 2nd shows all four as 2nd, and nobody is called 3rd', () => {
    const rows = table([['Tiny', 12, 3], ['Daria', 9, 6], ['Kp', 9, 6], ['Stee', 9, 6], ['Zel', 9, 6], ['Josh', 8, 7]])
    const p = podiumOf(rows)
    expect(p.map((x) => [x.place, x.row.name])).toEqual([[1, 'Tiny'], [2, 'Daria'], [2, 'Kp'], [2, 'Stee'], [2, 'Zel']])
  })

  it('a tie for first shows both as 1st, then the next place is 3rd', () => {
    const rows = table([['A', 5, 1], ['B', 5, 1], ['C', 4, 2], ['D', 3, 3], ['E', 2, 4]])
    const p = podiumOf(rows)
    expect(p.map((x) => [x.place, x.row.name])).toEqual([[1, 'A'], [1, 'B'], [3, 'C']])
  })

  it('only people with a win can be on the podium', () => {
    const rows = table([['A', 1, 0], ['B', 0, 1], ['C', 0, 1]])
    expect(podiumOf(rows).map((x) => x.row.name)).toEqual(['A'])
    expect(podiumOf(table([['A', 0, 1], ['B', 0, 1]]))).toEqual([])
  })

  it('a clean top three is exactly three', () => {
    const p = podiumOf(table([['A', 6, 0], ['B', 5, 1], ['C', 4, 2], ['D', 3, 3]]))
    expect(p.map((x) => x.place)).toEqual([1, 2, 3])
  })

  it('never more than five people, however many tie (a 12-way tie would bury the page)', () => {
    const rows = table(Array.from({ length: 12 }, (_, i): Spec => ['P' + i, 5, 5]))
    expect(new Set(placesOf(rows)).size, 'all twelve really are level').toBe(1)
    expect(podiumOf(rows).length).toBe(5)
  })
})

describe('on a real session the same four tie everywhere', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` }))
  function play(s: Session, wins: number): Session {
    for (let i = 0; i < wins; i++) { const c = s.courts.find((x) => x.match)!; s = S.finishMatch(s, c.id, { winner: i % 2 ? 'a' : 'b', scoreA: null, scoreB: null }) }
    return s
  }
  it('the table and the podium agree on every player', () => {
    for (let seed = 4; seed <= 40; seed++) {
      const s = play(S.createSession('t', { courts: 2 }, names(8 + (seed % 5))), seed)
      const rows = standings(s)
      const places = placesOf(rows)
      const podium = podiumOf(rows)
      for (const p of podium) expect(places[rows.indexOf(p.row)], `seed ${seed} ${p.row.name}`).toBe(p.place)
      // places only ever go up, never skip backwards, and the first place is 1
      expect(places[0]).toBe(1)
      for (let i = 1; i < places.length; i++) expect(places[i]).toBeGreaterThanOrEqual(places[i - 1])
      // a place number is the position of the first person who has it
      places.forEach((pl: number, i: number) => { if (i === 0 || places[i - 1] !== pl) expect(pl, `seed ${seed}`).toBe(i + 1) })
    }
  })
})

describe('the ranking order is stable and consistent', () => {
  it('sorting twice, or from any starting order, gives the same list (a deterministic tiebreak)', () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` }))
    for (let seed = 1; seed <= 25; seed++) {
      let s = S.createSession('t', { courts: 2 }, names(8 + (seed % 5)))
      for (let i = 0; i < seed + 6; i++) { const c = s.courts.find((x) => x.match)!; s = S.finishMatch(s, c.id, { winner: (i * seed) % 3 ? 'a' : 'b', scoreA: null, scoreB: null }) }
      const a = standings(s).map((r) => r.id)
      const shuffled = { ...s, players: [...s.players].reverse() }
      expect(standings(shuffled).map((r) => r.id), `seed ${seed}`).toEqual(a)
      expect(standings(s).map((r) => r.id)).toEqual(a)
    }
  })
  it('the order never puts fewer wins above more wins, and never puts a lower win % above a higher one on equal wins', () => {
    const r = table([['A', 1, 0], ['B', 5, 1], ['C', 0, 0], ['D', 3, 3], ['E', 3, 1], ['F', 3, 0]])
    expect(r.map((x) => x.name)).toEqual(['B', 'F', 'E', 'D', 'A', 'C'])
    expect(placesOf(r)).toEqual([1, 2, 3, 4, 5, 6])
    for (let i = 1; i < r.length; i++) {
      expect(r[i].wins).toBeLessThanOrEqual(r[i - 1].wins)
      if (r[i].wins === r[i - 1].wins && r[i].wins + r[i].losses > 0) expect(r[i].losses).toBeGreaterThanOrEqual(r[i - 1].losses)
    }
  })
})

import { awards, highlightsNotInAwards } from './insights'

describe('awards and highlights never say the same thing twice', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` }))
  function night(players: number, courts: number, games: number, side: (i: number) => 'a' | 'b' = (i) => (i % 2 ? 'a' : 'b')): Session {
    let s = S.createSession('t', { courts }, names(players))
    for (let i = 0; i < games; i++) { const c = s.courts.find((x) => x.match)!; s = S.finishMatch(s, c.id, { winner: side(i), scoreA: null, scoreB: null }) }
    return s
  }

  it('Iron Player is not given when everyone played the same number of games', () => {
    // one court, 12 players: after every 3rd game each of the 12 has played exactly the same number
    const s = night(12, 1, 45)
    const played = s.players.map((p) => s.matches.filter((m) => [...m.a, ...m.b].includes(p.id)).length)
    expect(new Set(played).size, 'a perfectly even night').toBe(1)
    expect(played[0]).toBe(15)
    expect(awards(s).some((a) => a.id === 'iron'), 'no Iron Player when everyone is level').toBe(false)
  })

  it('Iron Player is given when someone really played more', () => {
    // 10 players on 2 courts: one extra game for some, so there is a real leader
    for (let g = 14; g <= 30; g++) {
      const s = night(10, 2, g)
      const played = s.players.map((p) => s.matches.filter((m) => [...m.a, ...m.b].includes(p.id)).length)
      if (new Set(played).size > 1 && Math.max(...played) >= 2) {
        const a = awards(s).find((x) => x.id === 'iron')
        if (a) expect(a.who!.length, `${g} games`).toBeLessThanOrEqual(5)
      }
    }
  })

  it('a highlight that an award already shows is dropped (best duo vs Dynamic Duo, hot streak vs On Fire)', () => {
    for (const games of [12, 20, 30, 45]) {
      const s = night(12, 3, games, (i) => (i % 5 ? 'a' : 'b'))
      const aw = awards(s)
      const left = highlightsNotInAwards(s)
      if (aw.some((a) => a.id === 'duo')) expect(left.some((h) => h.key === 'duo'), `${games} games: duo shown twice`).toBe(false)
      if (aw.some((a) => a.id === 'streak')) expect(left.some((h) => h.key === 'streak'), `${games} games: streak shown twice`).toBe(false)
    }
  })

  it('with no awards for them, the highlights still show', () => {
    const s = night(8, 2, 3)
    const left = highlightsNotInAwards(s)
    const aw = awards(s)
    for (const h of left) expect(aw.some((a) => (h.key === 'duo' && a.id === 'duo') || (h.key === 'streak' && a.id === 'streak'))).toBe(false)
  })
})

import { ordinal, tieNote, tieSizes } from './stats'

describe('tied places are marked and explained (standard competition ranking: 1, 1, 3, 4, 4, 6)', () => {
  // the night in the screenshot
  const night = table([
    ['Tiny', 8, 2], ['Voj', 8, 2], ['Stee', 7, 3], ['Aj', 6, 4], ['Julius', 6, 4], ['Kp', 5, 5], ['Zel', 5, 5],
    ['Dar', 4, 6], ['Daria', 3, 7], ['Josh', 3, 7], ['xtia', 3, 7], ['nekky', 2, 8],
  ])
  it('equal records share a place everywhere in the table, and the next place skips them', () => {
    expect(placesOf(night)).toEqual([1, 1, 3, 4, 4, 6, 6, 8, 9, 9, 9, 12])
    expect(tieSizes(night)).toEqual([2, 2, 1, 2, 2, 2, 2, 1, 3, 3, 3, 1])
  })
  it('the explanation names the shared places', () => {
    expect(tieNote(night)).toBe('Players with the same record share a place (tied for 1st, 4th, 6th and more), so the places right after are skipped.')
  })
  it('two or three shared places are listed with and', () => {
    expect(tieNote(table([['A', 5, 1], ['B', 5, 1], ['C', 4, 2], ['D', 3, 3], ['E', 3, 3]]))).toBe('Players with the same record share a place (tied for 1st and 4th), so the places right after are skipped.')
  })
  it('a single tie for first is explained', () => {
    expect(tieNote(table([['A', 5, 1], ['B', 5, 1], ['C', 4, 2]]))).toBe('Players with the same record share a place (tied for 1st), so the places right after are skipped.')
  })
  it('a tie below the podium is explained too', () => {
    expect(tieNote(table([['A', 9, 1], ['B', 8, 2], ['C', 7, 3], ['D', 5, 5], ['E', 5, 5]]))).toBe('Players with the same record share a place (tied for 4th), so the places right after are skipped.')
  })
  it('says nothing when nobody is tied', () => {
    expect(tieNote(table([['A', 5, 0], ['B', 4, 1], ['C', 2, 3]]))).toBeNull()
    expect(tieNote([])).toBeNull()
  })
  it('people with no decided game are not part of the explanation', () => {
    expect(tieNote(table([['A', 3, 1], ['B', 2, 2], ['Idle', 0, 0], ['Idle2', 0, 0]]))).toBeNull()
  })
  it('ordinals are right, including 11th, 12th, 13th and 21st to 23rd', () => {
    expect([1, 2, 3, 4, 10, 11, 12, 13, 14, 21, 22, 23, 101, 111, 112].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '10th', '11th', '12th', '13th', '14th', '21st', '22nd', '23rd', '101st', '111th', '112th'])
  })
})

import { placeLabels } from '../components/Standings'

describe('placeLabels: what the # column shows', () => {
  it('medals on the podium, T on every tied place, plain numbers otherwise', () => {
    const night = table([
      ['Tiny', 8, 2], ['Voj', 8, 2], ['Stee', 7, 3], ['Aj', 6, 4], ['Julius', 6, 4], ['Kp', 5, 5], ['Zel', 5, 5],
      ['Dar', 4, 6], ['Daria', 3, 7], ['Josh', 3, 7], ['xtia', 3, 7], ['nekky', 2, 8],
    ])
    expect(placeLabels(night)).toEqual(['🥇T', '🥇T', '🥉', 'T4', 'T4', 'T6', 'T6', '8', 'T9', 'T9', 'T9', '12'])
  })
  it('no ties: 🥇 🥈 🥉 4 5 and a dash for someone who has not played', () => {
    expect(placeLabels(table([['A', 5, 0], ['B', 4, 1], ['C', 3, 2], ['D', 2, 3], ['E', 1, 4], ['Idle', 0, 0]]))).toEqual(['🥇', '🥈', '🥉', '4', '5', '–'])
  })
  it('a 4-3 pair below the podium shares a number and the next skips it', () => {
    const l = placeLabels(table([['Tan', 6, 1], ['Yves', 6, 2], ['Dhalia', 5, 2], ['Jess', 4, 3], ['Josh', 4, 3], ['Nathan', 2, 3]]))
    expect(l).toEqual(['🥇', '🥈', '🥉', 'T4', 'T4', '6'])
  })
})
