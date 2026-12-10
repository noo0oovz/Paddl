import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as S from './session'
import type { Session } from './types'

/**
 * "Limit games in a row" is a rule: among players on the SAME number of games, someone who has just played the limit in a row is not drawn while enough others who sat out can
 * fill the match. It used to be only a place in the line (one point of rank) that the split cost (a repeated partner costs 10 to 40) outweighed, so with the limit on a capped
 * player went straight back on ahead of a rested one with the same games: 699 of 1830 starts at 11 players on 2 courts with the limit at 1. Found by the fifth end-to-end pass.
 */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const MIN = 60_000
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T18:00:00Z')) })
afterEach(() => { vi.useRealTimers() })

/** Plays a night with real game lengths; returns how many games started with a capped player while a rested player with the same number of games waited, and how often a court sat idle with four waiting. */
function night(n: number, courts: number, games: number, limit: number, seed: number) {
  const r = rng(seed)
  let s: Session = S.createSession('t', { courts, maxInRow: limit }, Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` })))
  const len = new Map<number, number>()
  const due = (c: { match: { gid?: number; startedAt: number } | null }) => {
    const k = c.match!.gid ?? 0
    if (!len.has(k)) len.set(k, (6 + r() * 10) * MIN)
    return c.match!.startedAt + len.get(k)!
  }
  let violations = 0, starts = 0, idle = 0
  const seen = new Set<number>()
  for (let g = 0; g < games; g++) {
    const live = s.courts.filter((c) => c.match)
    if (!live.length) break
    let next = live[0]
    for (const c of live) if (due(c) < due(next)) next = c
    const end = due(next)
    if (end > Date.now()) vi.setSystemTime(end)
    s = S.finishMatch(s, next.id, { winner: r() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null })
    const fin = [...s.matches].sort((a, b) => b.seq - a.seq)
    const run = (id: string) => { let k = 0; for (const m of fin) { if (k >= limit) break; if ([...m.a, ...m.b].includes(id)) k++; else break } return k }
    const gamesOf = (id: string) => s.matches.filter((m) => [...m.a, ...m.b].includes(id)).length
    const onCourt = new Set(s.courts.flatMap((c) => (c.match ? [...c.match.a, ...c.match.b] : [])))
    for (const c of s.courts) {
      if (!c.match || seen.has(c.match.gid ?? -1)) continue
      seen.add(c.match.gid ?? -1)
      starts++
      const inM = new Set([...c.match.a, ...c.match.b])
      const waiting = s.players.filter((p) => p.status === 'active' && !onCourt.has(p.id))
      if ([...inM].some((id) => run(id) >= limit && waiting.some((w) => gamesOf(w.id) === gamesOf(id) && run(w.id) < limit))) violations++
    }
    if (s.courts.some((c) => !c.match) && s.players.length - onCourt.size >= 4) idle++
  }
  return { violations, starts, idle }
}

describe('Limit games in a row', () => {
  const CASES: [number, number][] = [[9, 2], [10, 2], [11, 2], [13, 3], [14, 3]]
  it('a capped player is not drawn ahead of a rested one with the same number of games (limit 1 and 2, 30 nights each)', () => {
    for (const limit of [1, 2]) {
      for (const [n, courts] of CASES) {
        let v = 0, st = 0
        for (let seed = 1; seed <= 30; seed++) { const x = night(n, courts, 60, limit, seed); v += x.violations; st += x.starts }
        // measured 0 in every case after the fix, and 8 to 699 of about 1800 starts before it: no allowance
        expect(v, `${n} players ${courts} courts, limit ${limit}: ${v} of ${st} starts`).toBe(0)
      }
    }
  })
  it('never leaves a court idle with four people waiting, even when most of the line is capped', () => {
    for (const limit of [1, 2]) for (const [n, courts] of CASES) for (let seed = 1; seed <= 15; seed++) expect(night(n, courts, 60, limit, seed).idle, `${n}p ${courts}c limit ${limit} seed ${seed}`).toBe(0)
  })
  it('with the limit off nothing changes: the very same games are drawn as before the rule existed', () => {
    // Three seeded nights of 40 games, played with the code as it was BEFORE the limit became a rule. The fingerprint of each is a hash of every game in order (who played with and
    // against whom). If this fails, the draw for everybody who does NOT use the limit has changed: that must be a decision, not a side effect.
    const EXPECTED: Record<string, string> = { '9p2c': '6a0117d409ad169e', '11p2c': 'e4aee5dc7dd2c41d', '14p3c': '1ca0d5681e4b2d75' }
    for (const [n, courts] of [[9, 2], [11, 2], [14, 3]] as const) {
      const r = rng(n * 7)
      let s = S.createSession('t', { courts, maxInRow: 0 }, Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` })))
      const len = new Map<number, number>()
      const due = (c: { match: { gid?: number; startedAt: number } | null }) => { const k = c.match!.gid ?? 0; if (!len.has(k)) len.set(k, (6 + r() * 10) * MIN); return c.match!.startedAt + len.get(k)! }
      for (let g = 0; g < 40; g++) {
        const live = s.courts.filter((c) => c.match)
        if (!live.length) break
        let next = live[0]
        for (const c of live) if (due(c) < due(next)) next = c
        if (due(next) > Date.now()) vi.setSystemTime(due(next))
        s = S.finishMatch(s, next.id, { winner: r() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null })
      }
      const name = (id: string) => s.players.find((p) => p.id === id)!.name
      const fingerprint = `${n}p${courts}c:` + s.matches.map((m) => [...m.a, ...m.b].map(name).join('+')).join('|')
      expect(s.matches.length, `${n}p${courts}c games`).toBe(40)
      expect(createHash('sha1').update(fingerprint).digest('hex').slice(0, 16), `${n}p${courts}c`).toBe(EXPECTED[`${n}p${courts}c`])
    }
  })
  it('with only four players and the limit on, the same four still play (capped players fill the court when nobody else is left)', () => {
    let s = S.createSession('t', { courts: 1, maxInRow: 1 }, Array.from({ length: 4 }, (_, i) => ({ name: `P${i + 1}` })))
    for (let i = 0; i < 4; i++) { s = S.finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null }); expect(s.courts[0].match, `game ${i + 2}`).not.toBeNull() }
  })
})
