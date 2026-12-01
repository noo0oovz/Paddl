import { describe, expect, it } from 'vitest'
import * as S from './session'
import { podiumOf, standings, tieNote } from './stats'
import { checkRanking } from './rankoracle.testkit'
import type { Mode, Session } from './types'

/**
 * Stress test for the ranking rules (total wins, win %, head-to-head among the units still level, and points only when EVERY game is scored).
 * Random nights across modes and formats, unscored (Mode A), fully scored (Mode B) and half scored (ranked as Mode A), then rules that must always
 * hold: the order does not depend on how the players or games are stored, level wins AND win % with nothing to separate them share a place, units the
 * engine separated differ in something allowed to separate them, the places equal an independent recomputation (rankoracle.testkit.ts, which reads
 * only the recorded games), and the table, podium and note agree.
 */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const MODES: Mode[] = ['fair', 'skill', 'robin', 'mystery', 'winners']

type Scoring = 'none' | 'all' | 'some'
function play(seed: number, format: 'doubles' | 'singles' | 'teams', scoring: Scoring = 'none'): Session {
  const r = rng(seed * 7919 + format.length)
  const n = 5 + Math.floor(r() * 10)
  let s: Session = format === 'teams'
    ? S.createSession('t', { courts: 1 + Math.floor(r() * 2), format }, [], Array.from({ length: 3 + Math.floor(r() * 4) }, (_, i) => [{ name: `A${i}` }, { name: `B${i}` }] as [{ name: string }, { name: string }]))
    : S.createSession('t', { courts: 1 + Math.floor(r() * 3), mode: MODES[Math.floor(r() * MODES.length)], format }, Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, level: 2.5 + (i % 6) * 0.5 })))
  const games = 6 + Math.floor(r() * 50)
  for (let i = 0; i < games; i++) {
    const live = s.courts.filter((c) => c.match)
    if (!live.length) break
    const winner = r() < 0.5 ? 'a' : 'b'
    // a score is a small margin on purpose, so several players end level on points difference and the later steps are exercised
    const margin = 1 + Math.floor(r() * 3)
    const scored = scoring === 'all' || (scoring === 'some' && r() < 0.6)
    s = S.finishMatch(s, live[Math.floor(r() * live.length)].id, { winner, scoreA: scored ? (winner === 'a' ? 11 : 11 - margin) : null, scoreB: scored ? (winner === 'a' ? 11 - margin : 11) : null })
  }
  // a few recorded games are taken back or changed, as a host does
  if (seed % 3 === 0 && s.matches.length > 3) s = S.deleteMatch(s, s.matches[1].id)
  if (seed % 4 === 0 && s.matches.length > 3) s = S.editMatch(s, s.matches[2].id, { winner: s.matches[2].winner === 'a' ? 'b' : 'a', scoreA: s.matches[2].scoreA, scoreB: s.matches[2].scoreB })
  return s
}

describe('ranking: random nights', () => {
  for (const format of ['doubles', 'singles', 'teams'] as const) {
    for (const scoring of ['none', 'all', 'some'] as const) {
      it(`${format} / ${scoring === 'none' ? 'no scores' : scoring === 'all' ? 'every game scored' : 'some games scored'}: 120 nights keep the ranking rules`, () => {
        let h2hSplits = 0, pointSplits = 0, circles = 0, scoredNights = 0
        for (let seed = 1; seed <= 120; seed++) {
          const s = play(seed, format, scoring)
          const where = `${format}/${scoring} seed ${seed}`

          // the whole rule set, against an independent recomputation from the recorded games
          const rk = checkRanking(s, where)
          const rows = rk.rows, places = rk.places
          h2hSplits += rk.h2hSplit; pointSplits += rk.pointSplit; if (rk.circle) circles++
          if (rk.o.scored) scoredNights++
          // a night with a missing score is ranked as Mode A, never as a scored night
          if (scoring === 'some' && s.matches.some((m) => m.winner !== null && m.scoreA === null)) expect(rk.o.scored, `${where}: a mixed night is not a scored night`).toBe(false)

          // 1. the order does not depend on how the players, teams or games are stored
          const shuffled = { ...s, players: [...s.players].reverse(), matches: [...s.matches].reverse(), teams: [...s.teams].reverse() }
          expect(standings(shuffled).map((r) => r.id), `${where}: order depends on storage`).toEqual(rows.map((r) => r.id))

          // 2. places: first is 1, never go down, a place number is the position of the first player who has it
          if (places.length) expect(places[0], where).toBe(1)
          places.forEach((p, i) => {
            if (i > 0) expect(p, `${where}: places go down`).toBeGreaterThanOrEqual(places[i - 1])
            if (i === 0 || places[i - 1] !== p) expect(p, `${where}: place number`).toBe(i + 1)
          })

          // 3. nobody who has not finished a game shares a place with someone who has
          rows.forEach((r, i) => rows.forEach((q, j) => { if (r.wins + r.losses > 0 && q.wins + q.losses === 0) expect(places[i], `${where}: idle player level with a player`).not.toBe(places[j]) }))

          // 4. the podium agrees with the places, and the note appears exactly when someone is tied or split by head-to-head
          for (const x of podiumOf(rows)) expect(places[rows.indexOf(x.row)], `${where}: podium disagrees`).toBe(x.place)
          const note = tieNote(rows)
          const anyTie = places.some((p, i) => rows[i].wins + rows[i].losses > 0 && places.filter((q, j) => q === p && rows[j].wins + rows[j].losses > 0).length > 1)
          const anySplit = rows.some((r) => r.byH2h)
          expect(!!note, `${where}: note shown wrongly (tie ${anyTie}, split ${anySplit})`).toBe(anyTie || anySplit)
          if (anySplit) expect(note, where).toContain('head-to-head')
          else expect(note ?? '', where).not.toContain('head-to-head')
        }
        // the rules must actually have been exercised, or this test proves nothing
        expect(h2hSplits, `${format}/${scoring}: no night ever had a head-to-head split`).toBeGreaterThan(0)
        if (scoring === 'all') {
          expect(scoredNights, `${format}: fully scored nights must be ranked as scored`).toBeGreaterThan(100)
          expect(pointSplits, `${format}: no night ever had a points split`).toBeGreaterThan(0)
        } else expect(scoredNights, `${format}/${scoring}: should never be a scored night`).toBeLessThan(scoring === 'none' ? 1 : 120)
      })
    }
  }
})
