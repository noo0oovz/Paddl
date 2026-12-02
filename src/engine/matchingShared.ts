import type { Mode, Session } from './types'

/** A schedulable unit: one player, or a fixed team. Shared by every matching strategy. */
export interface Unit {
  ids: string[]
  games: number
  /** Fairness debt: the median games of the active players minus this unit's games (catch-up credit included). Higher = owed more play. */
  debt: number
  /** Games per game-slot the player was active for. Lower = has played less for the time they have been here. 0 outside Fair rotation. */
  rate: number
  /** Games just played back to back, up to the session's limit (0 when the rule is off). */
  run: number
  last: number
  /** Skill rating. ONLY filled in for Skill balanced; it is 0 in every other mode, so no other strategy can read a rating by mistake. */
  level: number
  key: string
  pri: number // -1 = play next, 0 = normal, 1 = sent to back
  pAt: number
}

/** What a team-formation strategy may know about the draw. Deliberately holds no player data. */
export interface SplitContext {
  mode: Mode
  /** Seed for choices that stay the same between games (only Mystery mix draws fresh every game). */
  seed: number
  remix: number
  /** After a host remix, or in Mystery mix: a wider, noisier draw. */
  shuffly: boolean
  /** Each player's partner in their most recent doubles game (to avoid repeating it straight away). */
  prevPartner: Map<string, string>
}

export function hash(str: string): number {
  let x = 2166136261
  for (let i = 0; i < str.length; i++) {
    x ^= str.charCodeAt(i)
    x = Math.imul(x, 16777619)
  }
  return ((x >>> 0) % 1000) / 1000
}

export function seedOf(s: Session): number {
  return s.config.mode === 'mystery' ? Math.floor(s.seq) : 0
}

export function isShuffly(s: Session): boolean {
  return !!s.fresh || s.config.mode === 'mystery'
}

/**
 * Whether WHO plays may be drawn from a wider pool (people one game ahead as well as those owed a game). Only a host remix asks for that.
 * Mystery mix is surprising because of how the four are SPLIT, not because it lets someone who is owed a game be passed over: with the wide
 * pool its games-played gap reached 2 on most nights, while it promises to stay fair on games played.
 */
export function widePool(s: Session): boolean {
  return !!s.fresh
}

/** For each player, who they partnered in their latest doubles game. Uses only who played with whom, never results or ratings. */
export function lastPartners(s: Session): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of [...s.matches].sort((a, b) => a.seq - b.seq)) {
    for (const side of [m.a, m.b]) {
      if (side.length === 2) { out.set(side[0], side[1]); out.set(side[1], side[0]) }
    }
  }
  return out
}

/** How many of the two partnerships in a doubles split repeat the players' previous game. */
export function repeatedPartners(prev: Map<string, string>, A: Unit[], B: Unit[]): number {
  let n = 0
  for (const side of [A, B]) {
    if (side.length === 2 && prev.get(side[0].ids[0]) === side[1].ids[0]) n++
  }
  return n
}

/** Tiny deterministic jitter so equal options do not always pick the sign-up order. After a host remix it is strong enough to leave the "best" split. */
export function jitter(ctx: SplitContext, aIds: string[], bIds: string[]): number {
  return hash(aIds.join() + '/' + bIds.join() + ':' + ctx.seed + ':' + ctx.remix) * (ctx.shuffly ? 5 : 0.4)
}
