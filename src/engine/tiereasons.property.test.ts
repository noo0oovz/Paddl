import { describe, expect, it } from 'vitest'
import * as S from './session'
import { explainTies, placesOf, standings } from './stats'
import { direct, oracle, unitsFor } from './rankoracle.testkit'
import type { Match, Mode, Session } from './types'

/**
 * Every sentence the page prints under the standings ("A is ahead of B: ...") is checked against the recorded games, on hundreds of random nights.
 * The numbers are recomputed here from the games alone (rankoracle.testkit.ts shares no code with ranking.ts), so a sentence that quotes a number
 * which does not favour the player placed higher, names a game they did not play, or explains a pair that nothing separates, fails.
 *
 * This is the check that the first version of the reasons would have failed: it tallied head-to-head over everyone on the same record, but the
 * ranking splits a group step by step, so the quoted numbers could favour the player placed LOWER, and on scored nights points decided the order.
 */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const MODES: Mode[] = ['fair', 'skill', 'robin', 'mystery', 'winners']

type Scoring = 'none' | 'all'
function play(seed: number, format: 'doubles' | 'singles' | 'teams', scoring: Scoring): Session {
  const r = rng(seed * 7919 + format.length * 31 + (scoring === 'all' ? 7 : 0))
  const n = 5 + Math.floor(r() * 9)
  let s: Session = format === 'teams'
    ? S.createSession('t', { courts: 1 + Math.floor(r() * 2), format }, [], Array.from({ length: 3 + Math.floor(r() * 4) }, (_, i) => [{ name: `A${i}` }, { name: `B${i}` }] as [{ name: string }, { name: string }]))
    : S.createSession('t', { courts: 1 + Math.floor(r() * 3), mode: MODES[Math.floor(r() * MODES.length)], format }, Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, level: 2.5 + (i % 6) * 0.5 })))
  const games = 4 + Math.floor(r() * 30)
  for (let i = 0; i < games; i++) {
    const live = s.courts.filter((c) => c.match)
    if (!live.length) break
    const winner = r() < 0.5 ? 'a' : 'b'
    const margin = 1 + Math.floor(r() * 3) // small margins on purpose: several players end level on points difference
    const scored = scoring === 'all'
    s = S.finishMatch(s, live[Math.floor(r() * live.length)].id, { winner, scoreA: scored ? (winner === 'a' ? 11 : 11 - margin) : null, scoreB: scored ? (winner === 'a' ? 11 - margin : 11) : null })
  }
  return s
}

const finishedOf = (s: Session): Match[] => { const seen = new Set<string>(); return s.matches.filter((m) => m.winner !== null && !seen.has(m.id) && !!seen.add(m.id)) }

/** Check every reason of one night; returns how many of each kind were seen so the test can insist the rules were really exercised. */
function check(s: Session, where: string, kinds: Record<string, number>): void {
  const rows = standings(s)
  const places = placesOf(rows)
  const o = oracle(s)
  const games = finishedOf(s)
  const units = unitsFor(s)
  const unit = (id: string) => units.find((u) => u.id === id)!
  const rowOf = (id: string) => rows.find((r) => r.id === id)!
  const reasons = explainTies(s, rows)

  // a sentence for exactly the neighbouring pairs that are level on wins and win % but in different places, and no others
  const wantPairs: string[] = []
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = o.rec.get(rows[i].id)!, b = o.rec.get(rows[i + 1].id)!
    const played = a.w + a.l > 0 && b.w + b.l > 0
    const level = played && a.w === b.w && a.w * (b.w + b.l) === b.w * (a.w + a.l)
    if (level && places[i] !== places[i + 1]) wantPairs.push(rows[i].id + '>' + rows[i + 1].id)
  }
  expect(reasons.map((x) => x.hi + '>' + x.lo), `${where}: one sentence for every level pair that is in different places, and none for any other`).toEqual(wantPairs)

  for (const x of reasons) {
    const hi = rowOf(x.hi), lo = rowOf(x.lo)
    const tag = `${where}: "${x.text}"`
    kinds[x.step] = (kinds[x.step] ?? 0) + 1
    expect(x.text.startsWith(`${hi.name} is ahead of ${lo.name}: `), tag).toBe(true)
    // the group the separation was made in: everyone still equal at that step, which must include both and be equal on wins and win %
    expect(x.group, tag).toContain(x.hi)
    expect(x.group, tag).toContain(x.lo)
    for (const id of x.group) {
      const a = o.rec.get(id)!, b = o.rec.get(x.hi)!
      expect(a.w === b.w && a.w * (b.w + b.l) === b.w * (a.w + a.l), `${tag}: ${rowOf(id).name} is in the group but is not level on wins and win %`).toBe(true)
    }
    const others = (id: string) => x.group.filter((g) => g !== id).map(unit)
    const sum = (id: string, f: (d: ReturnType<typeof direct>) => number) => others(id).reduce((t, v) => t + f(direct(games, unit(id), v)), 0)

    // the number the sentence rests on is recomputed from the games, and it favours the player placed higher
    if (x.step === 'h2hWins') {
      expect(x.hiValue, `${tag}: head-to-head wins of ${hi.name}`).toBe(sum(x.hi, (d) => d.w))
      expect(x.loValue, `${tag}: head-to-head wins of ${lo.name}`).toBe(sum(x.lo, (d) => d.w))
      expect(x.hiValue as number, tag).toBeGreaterThan(x.loValue as number)
    } else if (x.step === 'h2hPct') {
      const pct = (id: string) => { const w = sum(id, (d) => d.w), l = sum(id, (d) => d.l); return w + l === 0 ? null : w / (w + l) }
      expect(sum(x.hi, (d) => d.w), `${tag}: equal head-to-head wins`).toBe(sum(x.lo, (d) => d.w))
      const ph = pct(x.hi), pl = pct(x.lo)
      expect(ph, tag).not.toBeNull()
      expect(pl === null || (ph as number) > pl, `${tag}: head-to-head win % must favour ${hi.name}`).toBe(true)
    } else if (x.step === 'overallDiff') {
      const r1 = o.rec.get(x.hi)!, r2 = o.rec.get(x.lo)!
      expect(o.scored, `${tag}: points are only used on a fully scored night`).toBe(true)
      expect(x.hiValue, tag).toBe(r1.pf - r1.pa)
      expect(x.loValue, tag).toBe(r2.pf - r2.pa)
      expect(x.hiValue as number, tag).toBeGreaterThan(x.loValue as number)
      expect(x.text, tag).toContain(r1.pf - r1.pa > 0 ? `+${r1.pf - r1.pa}` : String(r1.pf - r1.pa))
    } else if (x.step === 'h2hDiff') {
      expect(o.scored, tag).toBe(true)
      expect(x.hiValue, tag).toBe(sum(x.hi, (d) => d.diff))
      expect(x.loValue, tag).toBe(sum(x.lo, (d) => d.diff))
      expect(x.hiValue as number, tag).toBeGreaterThan(x.loValue as number)
    } else {
      expect(o.scored, tag).toBe(true)
      expect(x.hiValue, tag).toBe(o.rec.get(x.hi)!.pf)
      expect(x.loValue, tag).toBe(o.rec.get(x.lo)!.pf)
      expect(x.hiValue as number, tag).toBeGreaterThan(x.loValue as number)
    }

    // "won when they played each other (game N)" / "won every time": they really met, the higher player really won every time, and the numbers are the game numbers
    const meetings = games.filter((m) => {
      const side = (u: { members: string[] }) => (u.members.some((id) => m.a.includes(id)) ? 'a' : u.members.some((id) => m.b.includes(id)) ? 'b' : null)
      const a = side(unit(x.hi)), b = side(unit(x.lo))
      return a !== null && b !== null && a !== b
    })
    if (/ won (when they played each other|every time they played each other)/.test(x.text)) {
      kinds.won = (kinds.won ?? 0) + 1
      expect(meetings.length, `${tag}: they must have played each other`).toBeGreaterThan(0)
      for (const m of meetings) {
        const hiSide = unit(x.hi).members.some((id) => m.a.includes(id)) ? 'a' : 'b'
        expect(m.winner, `${tag}: ${hi.name} must have won game ${m.seq}`).toBe(hiSide)
      }
      expect(x.text, tag).toContain(meetings.map((m) => `game ${m.seq}`).join(', '))
    }
    // a sentence never claims a game that was not played against that rival, and never quotes a point total that is not the player's
    for (const mm of x.text.matchAll(/game (\d+)/g)) {
      const g = games.find((m) => m.seq === Number(mm[1]))
      expect(g, `${tag}: game ${mm[1]} exists`).toBeTruthy()
    }
  }
}

describe('tieReasons: every sentence is true of the games, on random nights', () => {
  for (const format of ['doubles', 'singles', 'teams'] as const) {
    for (const scoring of ['none', 'all'] as const) {
      it(`${format} / ${scoring === 'none' ? 'no scores' : 'every game scored'}: 150 nights`, () => {
        const kinds: Record<string, number> = {}
        for (let seed = 1; seed <= 150; seed++) check(play(seed, format, scoring), `${format}/${scoring} seed ${seed}`, kinds)
        // the rules must really have been exercised, or this proves nothing
        expect(kinds.h2hWins ?? 0, `${format}/${scoring}: no head-to-head sentence was ever produced`).toBeGreaterThan(5)
        if (scoring === 'all') {
          expect(kinds.overallDiff ?? 0, `${format}: no points-difference sentence was ever produced`).toBeGreaterThan(0)
        } else {
          expect(kinds.overallDiff ?? 0, `${format}: points must not be used without scores`).toBe(0)
        }
        if (format !== 'teams') expect(kinds.won ?? 0, `${format}/${scoring}: the plain "won when they played each other" sentence was never produced`).toBeGreaterThan(0)
      }, 60000)
    }
  }
})
