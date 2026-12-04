import type { Match, Session } from './types'

/**
 * THE RANKING ENGINE. Pure functions of a session's recorded games; nothing here reads the screen.
 *
 * A "unit" is whoever plays and wins: one player, or (in Fixed teams) one team of two. Each unit gets a RANK KEY, a short array of numbers where
 * a bigger number is better. Two units share a place exactly when their keys are equal, and the list is sorted by key, so the table, the podium,
 * the CSV and the share pictures all read one answer.
 *
 * Mode A (no scores, e.g. the Board): 1 total wins, 2 win %, 3 head-to-head wins, 4 head-to-head win %, then a shared place.
 * Mode B (EVERY finished game has both scores): 1 total wins, 2 win %, 3 head-to-head wins, 4 overall point difference,
 *   5 head-to-head point difference, 6 total points scored, then a shared place.
 * A night where only some games have scores is ranked as Mode A: a missing score is never invented.
 *
 * Head-to-head counts only games in which two units were on OPPOSITE sides (partners never count) and only among the units that are still equal at
 * that step (a mini-league). Whenever a step splits an equal group into smaller groups, each smaller group is ranked AGAIN from the first
 * head-to-head step using only its own members. A circle (A beat B, B beat C, C beat A) leaves all three equal, so the result can never depend
 * on which pair is looked at first.
 * Names, ids, sign-up order, games played and the time a game ended are never used to separate two units.
 */

export interface Unit {
  /** Stable id of the unit (a player id, or a team id). */
  id: string
  /** The player ids that make up the unit (one player, or the two players of a team). */
  members: string[]
}

export interface UnitRecord {
  wins: number
  losses: number
  pf: number
  pa: number
}

/**
 * Every game once: a game stored twice under the same id is one game. If one copy is finished and the other is not, the finished copy is
 * kept. Used by the table's records and by the ranking, so what a row shows and how it is ranked can never disagree.
 */
export function distinctGames(matches: Match[]): Match[] {
  const byId = new Map<string, Match>()
  for (const m of matches) {
    const have = byId.get(m.id)
    if (!have || (have.winner === null && m.winner !== null)) byId.set(m.id, m)
  }
  return [...byId.values()]
}

/** Finished games, each game id once. A game with no winner is unfinished and is left out; a repeated id (a duplicate record) counts once. */
export function finishedGames(matches: Match[]): Match[] {
  return distinctGames(matches).filter((m) => m.winner !== null)
}

/** The session is scored when there is at least one finished game and EVERY finished game has both scores. */
export function isScoredSession(matches: Match[]): boolean {
  const games = finishedGames(matches)
  return games.length > 0 && games.every((m) => m.scoreA !== null && m.scoreB !== null)
}

const sideOf = (m: Match, members: string[]): 'a' | 'b' | null =>
  m.a.some((id) => members.includes(id)) ? 'a' : m.b.some((id) => members.includes(id)) ? 'b' : null

/** Each unit's overall record from the finished games. Points are only added for games that have both scores. */
export function recordsOf(units: Unit[], games: Match[]): Map<string, UnitRecord> {
  const out = new Map<string, UnitRecord>()
  for (const u of units) out.set(u.id, { wins: 0, losses: 0, pf: 0, pa: 0 })
  for (const m of games) {
    for (const u of units) {
      const side = sideOf(m, u.members)
      if (!side) continue
      const r = out.get(u.id)!
      if (m.winner === side) r.wins++
      else r.losses++
      if (m.scoreA !== null && m.scoreB !== null) {
        r.pf += side === 'a' ? m.scoreA : m.scoreB
        r.pa += side === 'a' ? m.scoreB : m.scoreA
      }
    }
  }
  return out
}

export interface HeadToHead {
  wins: number
  losses: number
  diff: number
}

/**
 * Each member of `group` against the OTHER members of `group`, over games where the two were on opposite sides. Every opposing pair counts
 * on its own, so a game against two equal rivals is one result against each. A unit that met nobody has no games (and no percentage).
 */
export function miniLeague(group: Unit[], games: Match[]): Map<string, HeadToHead> {
  const out = new Map<string, HeadToHead>()
  for (const u of group) out.set(u.id, { wins: 0, losses: 0, diff: 0 })
  for (const m of games) {
    for (const u of group) {
      const side = sideOf(m, u.members)
      if (!side) continue
      const foes = group.filter((o) => o.id !== u.id && sideOf(m, o.members) === (side === 'a' ? 'b' : 'a')).length
      if (!foes) continue
      const h = out.get(u.id)!
      if (m.winner === side) h.wins += foes
      else h.losses += foes
      if (m.scoreA !== null && m.scoreB !== null) h.diff += foes * (side === 'a' ? m.scoreA - m.scoreB : m.scoreB - m.scoreA)
    }
  }
  return out
}

interface Ctx {
  games: Match[]
  recs: Map<string, UnitRecord>
}
export type StepName = 'h2hWins' | 'h2hPct' | 'overallDiff' | 'h2hDiff' | 'pointsScored'
/** One tie-break: a number per unit of the group (bigger is better), or null when that unit has nothing to measure. `h2h` marks head-to-head steps. */
interface Step {
  name: StepName
  h2h: boolean
  measure: (group: Unit[], c: Ctx) => Array<number | null>
}

const h2hWins: Step = { name: 'h2hWins', h2h: true, measure: (g, c) => { const l = miniLeague(g, c.games); return g.map((u) => l.get(u.id)!.wins) } }
const h2hPct: Step = { name: 'h2hPct', h2h: true, measure: (g, c) => { const l = miniLeague(g, c.games); return g.map((u) => { const h = l.get(u.id)!; return h.wins + h.losses === 0 ? null : h.wins / (h.wins + h.losses) }) } }
const h2hDiff: Step = { name: 'h2hDiff', h2h: true, measure: (g, c) => { const l = miniLeague(g, c.games); return g.map((u) => l.get(u.id)!.diff) } }
const overallDiff: Step = { name: 'overallDiff', h2h: false, measure: (g, c) => g.map((u) => { const r = c.recs.get(u.id)!; return r.pf - r.pa }) }
const pointsScored: Step = { name: 'pointsScored', h2h: false, measure: (g, c) => g.map((u) => c.recs.get(u.id)!.pf) }

const STEPS_A: Step[] = [h2hWins, h2hPct]
const STEPS_B: Step[] = [h2hWins, overallDiff, h2hDiff, pointsScored]

/**
 * One time a tie-break separated a group, kept so the page can say WHY one player is above another using the numbers that REALLY decided it
 * (not a tally made up afterwards: a group is split step by step and every smaller group is ranked again among its own members only).
 */
export interface Split {
  step: StepName
  /** The units that were equal when this step was applied: the group it measured. */
  group: string[]
  /** The sub-groups it produced, best first. Two units are in different places because of the split where they landed in different sub-groups. */
  order: string[][]
  /** What the step measured for each unit of the group (wins against the others, win %, points difference or points scored). */
  value: Map<string, number | null>
  /** For head-to-head steps: each unit's results against the OTHER units of this group (one result per opposing unit, as the ranking counts them). */
  h2h?: Map<string, HeadToHead>
}

/**
 * Split an equal group into ordered sub-groups (best first). The first step that can tell the units apart is used, then every sub-group starts
 * again from the first step with only its own members. A group nothing can split comes back whole (they share a place).
 */
function rankGroup(group: Unit[], steps: Step[], c: Ctx, byH2h: Set<string>, splits: Split[]): Unit[][] {
  if (group.length < 2) return [group]
  for (const step of steps) {
    const raw = step.measure(group, c)
    // nobody has anything to measure (no head-to-head game was played among them): this step is skipped
    if (raw.every((v) => v === null)) continue
    // a unit with no result on a percentage sits below those who have one; with wins first this cannot happen between units equal on wins
    const values = raw.map((v) => (v === null ? -Infinity : v))
    const distinct = [...new Set(values)]
    if (distinct.length < 2) continue
    distinct.sort((x, y) => y - x)
    if (step.h2h) for (const u of group) byH2h.add(u.id)
    const parts = distinct.map((v) => group.filter((_u, i) => values[i] === v))
    splits.push({
      step: step.name,
      group: group.map((u) => u.id),
      order: parts.map((p) => p.map((u) => u.id)),
      value: new Map(group.map((u, i) => [u.id, raw[i]])),
      h2h: step.h2h ? miniLeague(group, c.games) : undefined,
    })
    return parts.flatMap((p) => rankGroup(p, steps, c, byH2h, splits))
  }
  return [group]
}

export interface Ranked {
  /** Rank key per unit id: bigger is better, equal means a shared place. */
  keys: Map<string, number[]>
  /** Units whose place was settled by a head-to-head step (so the page can say so). */
  byHeadToHead: Set<string>
  /** Every separation that happened inside a group equal on wins and win %, in the order it was made. */
  splits: Split[]
  scored: boolean
}

/**
 * Rank the units. A unit with no finished game gets the lowest key, so everyone who has played is above everyone who has not.
 */
export function rankUnits(units: Unit[], matches: Match[]): Ranked {
  const games = finishedGames(matches)
  const scored = isScoredSession(matches)
  const recs = recordsOf(units, games)
  const c: Ctx = { games, recs }
  const played = units.filter((u) => { const r = recs.get(u.id)!; return r.wins + r.losses > 0 })
  const idle = units.filter((u) => !played.includes(u))

  // 1 total wins, then 2 win % (wins first, so equal wins and a higher percentage means fewer losses)
  const rate = (u: Unit) => { const r = recs.get(u.id)!; return r.wins / (r.wins + r.losses) }
  const sorted = [...played].sort((a, b) => recs.get(b.id)!.wins - recs.get(a.id)!.wins || rate(b) - rate(a))
  const tiedOnWins: Unit[][] = []
  for (const u of sorted) {
    const last = tiedOnWins[tiedOnWins.length - 1]
    if (last && recs.get(last[0].id)!.wins === recs.get(u.id)!.wins && rate(last[0]) === rate(u)) last.push(u)
    else tiedOnWins.push([u])
  }

  // 3.. head-to-head and (scored) point steps, inside each group equal on wins
  const byHeadToHead = new Set<string>()
  const splits: Split[] = []
  const ordered: Unit[][] = tiedOnWins.flatMap((g) => rankGroup(g, scored ? STEPS_B : STEPS_A, c, byHeadToHead, splits))
  if (idle.length) ordered.push(idle)

  const keys = new Map<string, number[]>()
  ordered.forEach((group, i) => {
    for (const u of group) keys.set(u.id, [group === idle ? 0 : 1, ordered.length - i])
  })
  return { keys, byHeadToHead, splits, scored }
}

/** The units of a session: the players, or the teams in Fixed teams. */
export function unitsOf(s: Session): Unit[] {
  if (s.config.format === 'teams' && s.teams.length) {
    return s.teams
      .filter((t) => t.playerIds.every((id) => s.players.some((p) => p.id === id)))
      .map((t) => ({ id: t.id, members: [...t.playerIds] }))
  }
  return s.players.map((p) => ({ id: p.id, members: [p.id] }))
}

/** Compare two rank keys: negative when `a` ranks higher. */
export function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}
