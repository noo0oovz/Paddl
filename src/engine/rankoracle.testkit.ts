import { expect } from 'vitest'
import { placesOf, standings } from './stats'
import type { Match, Session } from './types'

/**
 * A SECOND, independent statement of the ranking rules, written from the user's rules and NOT sharing any code with ranking.ts or stats.ts
 * (it reads only s.matches, s.players, s.teams). The random-night tests compare the engine with it, and also check the weaker rules that
 * must hold whatever the details: tied players share a place, separated players differ in something that is allowed to separate them.
 *
 * Mode A: 1 total wins, 2 win %, 3 head-to-head wins, 4 head-to-head win %, 5 shared place.
 * Mode B (every finished game has both scores): 1 wins, 2 win %, 3 h2h wins, 4 overall point difference, 5 h2h point difference, 6 points scored.
 * Head-to-head: only games with the two on OPPOSITE sides, only among the units tied at that step; a split group is ranked again from the first
 * head-to-head step using only its own members; no head-to-head game among them skips the step.
 */

interface U { id: string; members: string[] }
type Frac = { n: number; d: number } | null

const finished = (matches: Match[]): Match[] => {
  const seen = new Set<string>()
  return matches.filter((m) => m.winner !== null && !seen.has(m.id) && !!seen.add(m.id))
}
const sideIn = (m: Match, u: U): 'a' | 'b' | null => (u.members.some((x) => m.a.includes(x)) ? 'a' : u.members.some((x) => m.b.includes(x)) ? 'b' : null)

/** `expect` is slow in a hot loop, so only reach for it once a rule has actually failed (it then throws with the message). */
function must(ok: boolean, msg: string): void { if (!ok) expect(ok, msg).toBe(true) }

export function unitsFor(s: Session): U[] {
  return s.config.format === 'teams' && s.teams.length
    ? s.teams.map((t) => ({ id: t.id, members: [...t.playerIds] }))
    : s.players.map((p) => ({ id: p.id, members: [p.id] }))
}

/** What `u` did against `v` only: games with the two on opposite sides. */
export function direct(games: Match[], u: U, v: U): { w: number; l: number; diff: number; games: number } {
  const out = { w: 0, l: 0, diff: 0, games: 0 }
  for (const m of games) {
    const su = sideIn(m, u), sv = sideIn(m, v)
    if (!su || !sv || su === sv) continue
    out.games++
    if (m.winner === su) out.w++
    else out.l++
    if (m.scoreA !== null && m.scoreB !== null) out.diff += su === 'a' ? m.scoreA - m.scoreB : m.scoreB - m.scoreA
  }
  return out
}

export interface Record3 { w: number; l: number; pf: number; pa: number }
export interface Oracle {
  scored: boolean
  units: U[]
  rec: Map<string, Record3>
  /** Competition place of every unit (units with no finished game share the last place). */
  place: Map<string, number>
  /** Units whose group was split by a head-to-head step at some point. */
  byH2h: Set<string>
}

export function oracle(s: Session): Oracle {
  const games = finished(s.matches)
  const units = unitsFor(s)
  const scored = games.length > 0 && games.every((m) => m.scoreA !== null && m.scoreB !== null)
  const rec = new Map<string, Record3>()
  for (const u of units) {
    const r = { w: 0, l: 0, pf: 0, pa: 0 }
    for (const m of games) {
      const sd = sideIn(m, u)
      if (!sd) continue
      if (m.winner === sd) r.w++
      else r.l++
      if (m.scoreA !== null && m.scoreB !== null) { r.pf += sd === 'a' ? m.scoreA : m.scoreB; r.pa += sd === 'a' ? m.scoreB : m.scoreA }
    }
    rec.set(u.id, r)
  }
  const R = (u: U) => rec.get(u.id)!
  const cmp = (x: Frac, y: Frac): number => (x === null ? (y === null ? 0 : -1) : y === null ? 1 : x.n * y.d - y.n * x.d)
  const int = (n: number): Frac => ({ n, d: 1 })

  // measures inside a group (bigger is better), as exact fractions so a win % is never rounded
  const h2hWins = (u: U, g: U[]): Frac => int(g.filter((v) => v !== u).reduce((a, v) => a + direct(games, u, v).w, 0))
  const h2hPct = (u: U, g: U[]): Frac => {
    const t = g.filter((v) => v !== u).reduce((a, v) => { const d = direct(games, u, v); return { w: a.w + d.w, n: a.n + d.w + d.l } }, { w: 0, n: 0 })
    return t.n === 0 ? null : { n: t.w, d: t.n }
  }
  const h2hDiff = (u: U, g: U[]): Frac => int(g.filter((v) => v !== u).reduce((a, v) => a + direct(games, u, v).diff, 0))
  const overall = (u: U): Frac => int(R(u).pf - R(u).pa)
  const points = (u: U): Frac => int(R(u).pf)
  const steps: Array<{ h2h: boolean; f: (u: U, g: U[]) => Frac }> = scored
    ? [{ h2h: true, f: h2hWins }, { h2h: false, f: overall }, { h2h: true, f: h2hDiff }, { h2h: false, f: points }]
    : [{ h2h: true, f: h2hWins }, { h2h: true, f: h2hPct }]

  const byH2h = new Set<string>()
  const refine = (g: U[]): U[][] => {
    if (g.length < 2) return [g]
    for (const st of steps) {
      const vals = g.map((u) => st.f(u, g))
      if (vals.every((v) => v === null)) continue
      const order = g.map((_, i) => i).sort((i, j) => cmp(vals[j], vals[i]))
      const buckets: U[][] = []
      order.forEach((i, k) => { if (k > 0 && cmp(vals[order[k - 1]], vals[i]) === 0) buckets[buckets.length - 1].push(g[i]); else buckets.push([g[i]]) })
      if (buckets.length < 2) continue
      if (st.h2h) g.forEach((u) => byH2h.add(u.id))
      return buckets.flatMap(refine)
    }
    return [g]
  }

  const played = units.filter((u) => R(u).w + R(u).l > 0)
  const idle = units.filter((u) => R(u).w + R(u).l === 0)
  const pct = (u: U): Frac => ({ n: R(u).w, d: R(u).w + R(u).l })
  const byRecord = [...played].sort((x, y) => R(y).w - R(x).w || cmp(pct(y), pct(x)))
  const classes: U[][] = []
  byRecord.forEach((u, k) => { if (k > 0 && R(byRecord[k - 1]).w === R(u).w && cmp(pct(byRecord[k - 1]), pct(u)) === 0) classes[classes.length - 1].push(u); else classes.push([u]) })
  const ordered = classes.flatMap(refine)
  if (idle.length) ordered.push(idle)

  const place = new Map<string, number>()
  let above = 0
  for (const g of ordered) { for (const u of g) place.set(u.id, above + 1); above += g.length }
  return { scored, units, rec, place, byH2h }
}

export interface RankCheck {
  rows: ReturnType<typeof standings>
  places: number[]
  o: Oracle
  /** how many rows were separated from a tied-record player by a head-to-head step / by a point step */
  h2hSplit: number
  pointSplit: number
  circle: boolean
}

/**
 * Everything that must be true of the ranking of this session, checked against the independent oracle and against the weaker rules.
 * Returns the standings and how much of the rule set the night exercised.
 */
export function checkRanking(s: Session, where: string): RankCheck {
  const rows = standings(s)
  const places = placesOf(rows)
  const o = oracle(s)
  const games = finished(s.matches)
  const unit = (id: string) => o.units.find((u) => u.id === id)!

  // the table has one row per unit, and the records on the rows are the records in the games
  expect(rows.map((r) => r.id).sort(), `${where}: one row per unit`).toEqual(o.units.map((u) => u.id).sort())
  for (const r of rows) {
    const x = o.rec.get(r.id)!
    expect([r.wins, r.losses], `${where}: ${r.name} record`).toEqual([x.w, x.l])
    if (o.scored) expect(r.diff, `${where}: ${r.name} points difference`).toBe(x.pf - x.pa)
  }

  // the places are exactly the independent places, and the list is sorted by them
  rows.forEach((r, i) => must(places[i] === o.place.get(r.id), `${where}: place of ${r.name} (${o.rec.get(r.id)!.w}-${o.rec.get(r.id)!.l}, ${o.scored ? 'scored' : 'unscored'}) is ${places[i]}, the independent ranking says ${o.place.get(r.id)}`))
  must(rows.every((r) => !!r.byH2h === o.byH2h.has(r.id)), `${where}: head-to-head marks differ from the independent ranking`)

  // weaker rules, pair by pair: no sharing a place across different wins / win %; separated players differ in something allowed
  const rec = (r: { id: string }) => o.rec.get(r.id)!
  const playedRow = (r: { id: string }) => rec(r).w + rec(r).l > 0
  const sameClass = (a: { id: string }, b: { id: string }) =>
    playedRow(a) === playedRow(b) && rec(a).w === rec(b).w && rec(a).w * (rec(b).w + rec(b).l) === rec(b).w * (rec(a).w + rec(a).l)
  const evidence = (cls: typeof rows): boolean => {
    for (const a of cls) for (const b of cls) if (a !== b && direct(games, unit(a.id), unit(b.id)).games > 0) return true
    if (o.scored) return new Set(cls.map((r) => rec(r).pf - rec(r).pa)).size > 1 || new Set(cls.map((r) => rec(r).pf)).size > 1
    return false
  }
  let h2hSplit = 0, pointSplit = 0
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i], b = rows[j]
      // listed earlier means at least as many wins, and (equal on wins) at least as good a win %
      must(rec(a).w >= rec(b).w, `${where}: ${a.name} listed above ${b.name} with fewer wins`)
      if (places[i] === places[j]) {
        must(sameClass(a, b), `${where}: ${a.name} and ${b.name} share a place but differ in wins or win %`)
      } else if (sameClass(a, b)) {
        const cls = rows.filter((r) => sameClass(r, a))
        must(evidence(cls), `${where}: ${a.name} and ${b.name} are equal on wins and win % with nothing to separate them, yet have places ${places[i]} and ${places[j]}`)
      } else {
        must(places[j] > places[i], `${where}: different wins / win % must be different places`)
      }
    }
  }
  // count how the night exercised the rules: classes of equal wins and win % that were split, by head-to-head or by points, or stayed together
  const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x)
  const classes = new Map<string, typeof rows>()
  for (const r of rows) {
    if (!playedRow(r)) continue
    const n = rec(r).w, d = rec(r).w + rec(r).l, g = gcd(n, d)
    const key = `${n / g}/${d / g}/${rec(r).w}`
    classes.set(key, [...(classes.get(key) ?? []), r])
  }
  let circle = false
  for (const cls of classes.values()) {
    if (cls.length < 2) continue
    const distinct = new Set(cls.map((r) => places[rows.indexOf(r)]))
    if (distinct.size > 1) { if (cls.some((r) => o.byH2h.has(r.id))) h2hSplit++; else pointSplit++ }
    // three or more equal on record who all share one place although they did play each other: the head-to-head ran in a circle (or was tied)
    if (cls.length >= 3 && distinct.size === 1 && evidence(cls)) circle = true
  }
  return { rows, places, o, h2hSplit, pointSplit, circle }
}
