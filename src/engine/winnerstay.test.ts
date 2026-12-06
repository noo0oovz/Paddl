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
// (the import above is used by the tests below and by the random reshuffle check)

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
  // Reshuffling a court that is being held used to drop the per-player streaks: the fallback in finishMatch then gave the NEWCOMER paired with the
  // winner the winner's whole run, so they were announced, crowned and sent off the court for wins they never had.
  it('a reshuffle on a held court keeps every player on their OWN streak', () => {
    let s: Session = S.createSession('t', { courts: 1, mode: 'winners', maxStreak: 3, winnersSplit: true }, Array.from({ length: 12 }, (_, i) => ({ name: 'P' + i })))
    // an independent recount of each player's current run of wins from the recorded games
    const run = (id: string) => {
      let n = 0
      for (const m of s.matches) {
        const side = m.a.includes(id) ? 'a' : m.b.includes(id) ? 'b' : null
        if (side) n = m.winner === side ? n + 1 : 0
      }
      return n
    }
    s = S.finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    let reshuffled = 0
    for (let g = 0; g < 6; g++) {
      const before = s.courts[0].match!
      const r = S.remixCourt(s, s.courts[0].id)
      if (r !== s) reshuffled++
      s = r
      const m = s.courts[0].match!
      // every player credited with a streak on the court really has that run (never more)
      for (const id of m.a) expect(m.streaks?.[id] ?? 0, `streak of ${id} before game ${g + 2}`).toBe(run(id))
      void before
      s = S.finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
      const rec = s.matches[s.matches.length - 1]
      // the streak recorded on the game is the best real run among the winners, after counting this win
      expect(rec.streak ?? 0, `recorded streak of game ${g + 2}`).toBe(Math.max(...rec.a.map((id) => run(id))))
    }
    expect(reshuffled, 'the reshuffle must really have happened').toBeGreaterThan(0)
  })
  // The court's streak is a number about the whole court, and the announcement names the holders on side A. After a reshuffle (or a split that puts the longest run
  // on side B) the kept players must never be named or crowned for a run that is not theirs ("2-game win streak: P4 & P12" with P4 on 1 and P12 on 0).
  it('over many random split nights with reshuffles, every recorded run is real and nobody is named for a run they do not have', () => {
    let checked = 0
    for (let seed = 1; seed <= 300; seed++) {
      let x = seed * 2654435761 >>> 0
      const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296 }
      let s: Session = S.createSession('t', { courts: 2, mode: 'winners', maxStreak: 99, winnersSplit: true }, Array.from({ length: 10 }, (_, i) => ({ name: 'P' + i })))
      const run = (id: string) => { let n = 0; for (const m of s.matches) { const side = m.a.includes(id) ? 'a' : m.b.includes(id) ? 'b' : null; if (side) n = m.winner === side ? n + 1 : 0 } return n }
      for (let step = 0; step < 14; step++) {
        const court = s.courts[Math.floor(rnd() * s.courts.length)]
        if (!court.match) continue
        if (rnd() < 0.45) s = S.remixCourt(s, court.id)
        else s = S.finishMatch(s, court.id, { winner: rnd() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null })
        for (const c of s.courts) {
          const m = c.match
          if (!m || !m.streaks) continue
          // A recorded run is never INVENTED: it is never higher than the player's real run. (A run built on another court is not carried here: the record is per
          // court, so it can be lower than the real run, and that is a known limit of the model, not something a reshuffle may make worse.)
          for (const id of [...m.a, ...m.b]) if (m.streaks[id] !== undefined) expect(m.streaks[id], `seed ${seed} step ${step}: run of ${id}`).toBeLessThanOrEqual(run(id))
          // Nobody is NAMED for a run they do not have: a named holder's own recorded run equals the court's number, whenever any player on side A has one
          const named = streakHolders(m)
          const recorded = m.a.filter((id) => (m.streaks![id] ?? 0) === m.streak)
          if (recorded.length) expect([...named].sort(), `seed ${seed} step ${step}: holders`).toEqual([...recorded].sort())
          // and the court's number is never higher than the best recorded run on the court
          expect(m.streak, `seed ${seed} step ${step}: court streak`).toBeLessThanOrEqual(Math.max(0, ...[...m.a, ...m.b].map((id) => m.streaks![id] ?? 0)))
          checked++
        }
      }
    }
    expect(checked, 'the check must really have run on many held courts').toBeGreaterThan(200)
  })
  it('plain Winners stay (no split) still names both winners', () => {
    let s: Session = S.createSession('t', { courts: 1, mode: 'winners', maxStreak: 4 }, Array.from({ length: 8 }, (_, i) => ({ name: 'P' + (i + 1) })))
    for (let i = 0; i < 2; i++) s = S.finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    const m = s.courts[0].match!
    expect(streakHolders(m)).toEqual(m.a)
    expect(streakCall(s, s.courts[0].id)).toContain(m.a.map((id) => s.players.find((p) => p.id === id)!.name).join(' & '))
  })
})
