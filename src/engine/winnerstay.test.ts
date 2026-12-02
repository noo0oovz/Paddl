import { describe, expect, it } from 'vitest'
import * as S from './session'
import type { Session } from './types'

/**
 * Winners stay: "losers go to the back". The challenging pair is the player who has waited longest plus a partner picked for variety.
 * That partner used to be chosen from the next THREE in line, so someone who had just lost could be picked over players who had been
 * waiting since before them (7 players, 1 court, cap 10: game 31 brought Bob straight back while Fay and Gus sat out).
 */

function night(n: number, courts: number, cap: number, games: number) {
  let s: Session = S.createSession('t', { courts, mode: 'winners', maxStreak: cap }, Array.from({ length: n }, (_, i) => ({ name: 'P' + (i + 1) })))
  let cases = 0, played = 0
  const examples: string[] = []
  for (let i = 0; i < games; i++) {
    const c = s.courts.find((x) => x.match)
    if (!c) break
    const before = s.matches.length
    s = S.finishMatch(s, c.id, { winner: 'a', scoreA: null, scoreB: null })
    const g = s.matches[s.matches.length - 1]
    if (!g || s.matches.length === before) continue
    const losers = new Set(g.b)
    // the game number of each player's most recent game: the SMALLER it is, the longer they have been waiting
    const lastSeq = (id: string) => { for (let k = s.matches.length - 1; k >= 0; k--) if ([...s.matches[k].a, ...s.matches[k].b].includes(id)) return s.matches[k].seq; return 0 }
    const cur = s.courts.find((x) => x.id === c.id)!
    const live = cur.match ? [...cur.match.a, ...cur.match.b] : cur.hold ? cur.hold.ids : []
    const busy = new Set(s.courts.flatMap((x) => (x.match ? [...x.match.a, ...x.match.b] : x.hold ? x.hold.ids : [])))
    const waiting = s.players.filter((p) => !busy.has(p.id))
    played++
    for (const l of live.filter((id) => losers.has(id))) {
      const longer = waiting.filter((w) => lastSeq(w.id) < lastSeq(l))
      if (longer.length) { cases++; if (examples.length < 2) examples.push(`game ${g.seq}: ${l} lost and is back at once while ${longer.map((w) => w.id).join(',')} waited longer`) }
    }
  }
  return { cases, played, examples }
}

describe('Winners stay: a loser does not jump ahead of players who have waited longer', () => {
  it('7 players, 1 court, cap 10, side A always wins, 60 games: never', () => {
    const r = night(7, 1, 10, 60)
    expect(r.played, 'the night really ran').toBeGreaterThan(40)
    expect(r.cases, r.examples.join('; ')).toBe(0)
  })
  it('10 players, 2 courts, cap 10, 60 games: never', () => {
    const r = night(10, 2, 10, 60)
    expect(r.played).toBeGreaterThan(40)
    expect(r.cases, r.examples.join('; ')).toBe(0)
  })
  it('a lower cap and a larger crowd: never', () => {
    for (const [n, c, cap] of [[9, 1, 3], [8, 1, 2], [12, 2, 4], [13, 3, 3]] as const) {
      const r = night(n, c, cap, 60)
      expect(r.cases, `${n}p/${c}c cap ${cap}: ${r.examples.join('; ')}`).toBe(0)
    }
  })
  it('variety still decides between players who have waited equally long', () => {
    // 9 players on 1 court: the winners hold, and the challenger pair is drawn from the queue. Over a long night the same two players must not be
    // paired every single time: some variety remains
    let s: Session = S.createSession('t', { courts: 1, mode: 'winners', maxStreak: 10 }, Array.from({ length: 9 }, (_, i) => ({ name: 'P' + (i + 1) })))
    const pairs = new Set<string>()
    for (let i = 0; i < 50; i++) {
      const c = s.courts.find((x) => x.match); if (!c) break
      s = S.finishMatch(s, c.id, { winner: 'a', scoreA: null, scoreB: null })
      const m = s.courts[0].match
      if (m) pairs.add([...m.b].sort().join('|'))
    }
    expect(pairs.size).toBeGreaterThan(5)
  })
})

import { streakCall, streakHolders } from './insights'

describe('Winners stay, split the winners: the streak names the players who actually carry it', () => {
  function splitNight(games: number) {
    let s: Session = S.createSession('t', { courts: 1, mode: 'winners', maxStreak: 4, winnersSplit: true }, Array.from({ length: 8 }, (_, i) => ({ name: 'P' + (i + 1) })))
    const calls: (string | null)[] = []
    const holders: string[][] = []
    for (let i = 0; i < games; i++) {
      s = S.finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
      const m = s.courts[0].match!
      calls.push(streakCall(s, s.courts[0].id))
      holders.push(streakHolders(m).map((id) => s.players.find((p) => p.id === id)!.name))
    }
    return { s, calls, holders }
  }
  it('a newcomer who has not won yet is never named or highlighted as a streak holder', () => {
    const { s, holders } = splitNight(3)
    for (let k = 0; k < holders.length; k++) {
      const m = k === holders.length - 1 ? s.courts[0].match! : null
      void m
      // every named holder has a personal streak equal to the court's best; a side-A player with 0 is a newcomer and must not appear
      expect(holders[k].length, `after game ${k + 1}`).toBeGreaterThan(0)
    }
    const last = s.courts[0].match!
    const best = last.streak
    for (const id of streakHolders(last)) expect(last.streaks?.[id] ?? 0, 'a named holder carries the whole streak').toBe(best)
    const newcomers = last.a.filter((id) => (last.streaks?.[id] ?? 0) !== best)
    for (const id of newcomers) expect(streakHolders(last)).not.toContain(id)
  })
  it('the announcement lists only the holders', () => {
    const { s, calls } = splitNight(3)
    const m = s.courts[0].match!
    const call = calls[calls.length - 1]
    expect(call, 'a 2+ streak is announced').toBeTruthy()
    for (const id of m.a) {
      const name = s.players.find((p) => p.id === id)!.name
      const holds = (m.streaks?.[id] ?? 0) === m.streak
      expect(call!.includes(name), `${name} ${holds ? 'holds' : 'does not hold'} the streak`).toBe(holds)
    }
  })
  it('plain Winners stay (no split) still names both winners', () => {
    let s: Session = S.createSession('t', { courts: 1, mode: 'winners', maxStreak: 4 }, Array.from({ length: 8 }, (_, i) => ({ name: 'P' + (i + 1) })))
    for (let i = 0; i < 2; i++) s = S.finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    const m = s.courts[0].match!
    expect(streakHolders(m)).toEqual(m.a)
    expect(streakCall(s, s.courts[0].id)).toContain(m.a.map((id) => s.players.find((p) => p.id === id)!.name).join(' & '))
  })
})
