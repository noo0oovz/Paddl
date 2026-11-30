import { describe, expect, it } from 'vitest'
import * as S from './session'
import { placesOf, podiumOf, standings, tieNote } from './stats'
import type { Mode, Session } from './types'

/**
 * Stress test for the ranking with the head-to-head rule. Random nights across modes and formats, then rules that must always hold:
 * the order does not depend on how the players or games are stored, head-to-head only ever splits EXACTLY two level players, a split is
 * backed by real games where they opposed each other, and the table, podium and note agree.
 */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const MODES: Mode[] = ['fair', 'skill', 'robin', 'mystery', 'winners']

function play(seed: number, format: 'doubles' | 'singles' | 'teams'): Session {
  const r = rng(seed * 7919 + format.length)
  const n = 5 + Math.floor(r() * 10)
  let s: Session = format === 'teams'
    ? S.createSession('t', { courts: 1 + Math.floor(r() * 2), format }, [], Array.from({ length: 3 + Math.floor(r() * 4) }, (_, i) => [{ name: `A${i}` }, { name: `B${i}` }] as [{ name: string }, { name: string }]))
    : S.createSession('t', { courts: 1 + Math.floor(r() * 3), mode: MODES[Math.floor(r() * MODES.length)], format }, Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, level: 2.5 + (i % 6) * 0.5 })))
  const games = 6 + Math.floor(r() * 50)
  for (let i = 0; i < games; i++) {
    const live = s.courts.filter((c) => c.match)
    if (!live.length) break
    s = S.finishMatch(s, live[Math.floor(r() * live.length)].id, { winner: r() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null })
  }
  return s
}

/** Head-to-head of two units, recomputed independently of the engine. */
function h2h(s: Session, a: string[], b: string[]): number {
  let wa = 0, wb = 0
  for (const m of s.matches) {
    if (m.winner === null) continue
    const sa = m.a.some((x) => a.includes(x)) ? 'a' : m.b.some((x) => a.includes(x)) ? 'b' : null
    const sb = m.a.some((x) => b.includes(x)) ? 'a' : m.b.some((x) => b.includes(x)) ? 'b' : null
    if (!sa || !sb || sa === sb) continue
    if (m.winner === sa) wa++; else wb++
  }
  return Math.sign(wa - wb)
}

describe('ranking with head-to-head: random nights', () => {
  for (const format of ['doubles', 'singles', 'teams'] as const) {
    it(`${format}: 120 nights keep the ranking rules`, () => {
      let splits = 0
      for (let seed = 1; seed <= 120; seed++) {
        const s = play(seed, format)
        const where = `${format} seed ${seed}`
        const rows = standings(s), places = placesOf(rows)
        const idsOf = (r: { id: string }) => (format === 'teams' ? (s.teams.find((t) => t.id === r.id)?.playerIds ?? [r.id]) as string[] : [r.id])

        // 1. the order does not depend on how the players or the games are stored
        const shuffled = { ...s, players: [...s.players].reverse(), matches: [...s.matches].reverse(), teams: [...s.teams].reverse() }
        expect(standings(shuffled).map((r) => r.id), `${where}: order depends on storage`).toEqual(rows.map((r) => r.id))

        // 2. places: first is 1, never go down, a place number is the position of the first player who has it
        if (places.length) expect(places[0], where).toBe(1)
        places.forEach((p, i) => {
          if (i > 0) expect(p, `${where}: places go down`).toBeGreaterThanOrEqual(places[i - 1])
          if (i === 0 || places[i - 1] !== p) expect(p, `${where}: place number`).toBe(i + 1)
        })

        // 3. group the rows by (win rate, diff, wins). A group of exactly two with a decided h2h is split; anything else shares one place.
        const key = (r: typeof rows[number]) => `${r.wins}-${r.losses}-${r.diff}`
        const groups = new Map<string, number[]>()
        rows.forEach((r, i) => groups.set(key(r), [...(groups.get(key(r)) ?? []), i]))
        for (const idx of groups.values()) {
          if (idx.length === 1) continue
          const decided = rows[idx[0]].wins + rows[idx[0]].losses > 0
          if (idx.length === 2 && decided) {
            const d = h2h(s, idsOf(rows[idx[0]]), idsOf(rows[idx[1]]))
            if (d === 0) expect(places[idx[1]], `${where}: level pair with no edge must share a place`).toBe(places[idx[0]])
            else {
              splits++
              expect(places[idx[1]], `${where}: split pair must have different places`).toBeGreaterThan(places[idx[0]])
              // the one listed first must really be the one who won the head-to-head
              expect(d, `${where}: the wrong player was put ahead`).toBe(1)
            }
          } else {
            // three or more level (or nobody has played): one shared place
            for (const i of idx) expect(places[i], `${where}: a level group of ${idx.length} must share a place`).toBe(places[idx[0]])
          }
        }

        // 4. the podium agrees with the places, and the note appears exactly when someone is tied or split
        for (const x of podiumOf(rows)) expect(places[rows.indexOf(x.row)], `${where}: podium disagrees`).toBe(x.place)
        const note = tieNote(rows)
        const anyTie = places.some((p, i) => rows[i].wins + rows[i].losses > 0 && places.filter((q, j) => q === p && rows[j].wins + rows[j].losses > 0).length > 1)
        const anySplit = rows.some((r) => (r.h2h ?? 0) !== 0)
        expect(!!note, `${where}: note shown wrongly (tie ${anyTie}, split ${anySplit})`).toBe(anyTie || anySplit)
        if (anySplit) expect(note, where).toContain('head-to-head')
        else expect(note ?? '', where).not.toContain('head-to-head')
      }
      // the rule must actually have been exercised, or this test proves nothing
      expect(splits, `${format}: no night ever had a head-to-head split`).toBeGreaterThan(0)
    })
  }
})
