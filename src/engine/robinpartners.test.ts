import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as S from './session'
import type { Mode, Session } from './types'

/**
 * Round robin promises that everyone partners and faces everyone evenly. Before this fix it repeated partners MORE than Fair rotation:
 * it met fewer of the possible partners, one pair could partner 3 to 4 times while others never did, and the same two were put together
 * in their very next game in 4 to 9% of games. These are the measurements that showed it, on seeded nights with real game lengths on a fake clock.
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
const NAMES = ['Ana', 'Ben', 'Cara', 'Dan', 'Eli', 'Fay', 'Gus', 'Hana', 'Ivy', 'Jo', 'Kai', 'Lia', 'Mo', 'Ned', 'Oz', 'Pia']
const MIN = 60_000
const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1)
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T18:00:00Z')) })
afterEach(() => { vi.useRealTimers() })
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length

function night(n: number, courts: number, games: number, mode: Mode, seed: number) {
  const r = rng(seed)
  let s: Session = S.createSession('t', { courts, mode }, NAMES.slice(0, n).map((name) => ({ name })))
  const len = new Map<number, number>()
  const due = (c: { match: { gid?: number; startedAt: number } | null }) => {
    const k = c.match!.gid ?? 0
    if (!len.has(k)) len.set(k, (6 + r() * 10) * MIN)
    return c.match!.startedAt + len.get(k)!
  }
  for (let g = 0; g < games; g++) {
    const live = s.courts.filter((c) => c.match)
    let next = live[0]
    for (const c of live) if (due(c) < due(next)) next = c
    const end = due(next)
    if (end > Date.now()) vi.setSystemTime(end)
    s = S.finishMatch(s, next.id, { winner: r() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null })
  }
  const pairs = new Map<string, number>()
  const last = new Map<string, string>()
  let slots = 0, backToBack = 0
  for (const m of s.matches) {
    for (const t of [m.a, m.b]) {
      const k = [...t].sort().join()
      pairs.set(k, (pairs.get(k) ?? 0) + 1)
      slots++
      if (last.get(t[0]) === t[1]) backToBack++
      last.set(t[0], t[1]); last.set(t[1], t[0])
    }
  }
  const ids = s.players.map((p) => p.id)
  const all: number[] = []
  for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) all.push(pairs.get([ids[a], ids[b]].sort().join()) ?? 0)
  return { met: all.filter((c) => c > 0).length / all.length, spread: Math.max(...all) - Math.min(...all), backToBack: backToBack / slots }
}
const measure = (n: number, courts: number, games: number, mode: Mode) => {
  const rs = SEEDS.map((seed) => night(n, courts, games, mode, seed))
  return { met: avg(rs.map((x) => x.met)), spread: avg(rs.map((x) => x.spread)), backToBack: avg(rs.map((x) => x.backToBack)) }
}

describe('Round robin partner variety', () => {
  // Cases where the queue has a real choice (a whole spare group does not wait, which makes the draw forced and the same in every mode)
  const CASES: [number, number, number][] = [[9, 2, 40], [10, 2, 40], [11, 2, 40], [14, 3, 60], [10, 3, 40]]
  it('hardly ever puts the same two together in their very next game', () => {
    for (const [n, courts, games] of CASES) {
      const m = measure(n, courts, games, 'robin')
      expect(m.backToBack, `${n} players ${courts} courts`).toBeLessThan(0.03)
    }
  })
  it('meets nearly as many different partners as Fair rotation does, and no pair is stuck far above the rest', () => {
    for (const [n, courts, games] of CASES) {
      const robin = measure(n, courts, games, 'robin')
      const fair = measure(n, courts, games, 'fair')
      // measured gap with the fix: 0.00 to 0.05; before it: 0.08 to 0.16 (the 0.07 line lies between them)
      expect(robin.met, `${n}p ${courts}c met`).toBeGreaterThanOrEqual(fair.met - 0.07)
      expect(robin.spread, `${n}p ${courts}c spread`).toBeLessThanOrEqual(fair.spread + 0.8)
    }
  })
  it('still keeps the opponents more even than Fair does (that is what makes it Round robin)', () => {
    // maximum number of times one pair faced each other, averaged over the same nights
    const worst = (mode: Mode) => avg(SEEDS.map((seed) => {
      const r = rng(seed)
      let s: Session = S.createSession('t', { courts: 2, mode }, NAMES.slice(0, 10).map((name) => ({ name })))
      const len = new Map<number, number>()
      const due = (c: { match: { gid?: number; startedAt: number } | null }) => {
        const k = c.match!.gid ?? 0
        if (!len.has(k)) len.set(k, (6 + r() * 10) * MIN)
        return c.match!.startedAt + len.get(k)!
      }
      for (let g = 0; g < 40; g++) {
        const live = s.courts.filter((c) => c.match)
        let next = live[0]
        for (const c of live) if (due(c) < due(next)) next = c
        const end = due(next)
        if (end > Date.now()) vi.setSystemTime(end)
        s = S.finishMatch(s, next.id, { winner: r() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null })
      }
      const oc = new Map<string, number>()
      for (const m of s.matches) for (const x of m.a) for (const y of m.b) { const k = [x, y].sort().join(); oc.set(k, (oc.get(k) ?? 0) + 1) }
      return Math.max(...oc.values())
    }))
    expect(worst('robin')).toBeLessThan(worst('fair'))
  })
})
