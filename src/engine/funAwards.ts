import type { Match, Session } from './types'
import { pairKey, placesOf, standings } from './stats'
import { distinctGames } from './ranking'

/**
 * Extra, always-positive awards. They look at things that do NOT depend on where someone finished, so a player near the bottom of the table can
 * still be named. Each function returns the individual holders (player ids) and the numbers behind the award, or null when nobody has earned it.
 *
 * Nothing here reads a skill rating, and no text produced from these ever mentions losing: the wording lives in insights.ts.
 */

/** The smallest sample before an award means anything. Kept together so they are easy to read and to test. */
export const MIN = {
  comebackGames: 6, // games before "second half vs first half" is meaningful
  comebackGain: 2, // wins more in the second half than in the first
  giantWins: 1, // wins over players who finished above them
  partnerGames: 4,
  partnerPeople: 3, // different partners
  freshGames: 3, // games played after joining late
  steadyGames: 4,
  neverOutGames: 5,
  hotPairGames: 3,
  hotPairWins: 2,
  closeGames: 2,
} as const

export interface Holders {
  ids: string[]
  /** The number that decided it (used in the sentence). */
  value: number
  /** A second number for the sentence, when one is needed. */
  extra?: number
}

/** The finished games, once each, oldest first. */
function games(s: Session): Match[] {
  return distinctGames(s.matches).filter((m) => m.winner !== null).sort((a, b) => a.seq - b.seq)
}

const sideOf = (m: Match, id: string): 'a' | 'b' | null => (m.a.includes(id) ? 'a' : m.b.includes(id) ? 'b' : null)
const won = (m: Match, id: string) => m.winner === sideOf(m, id)

/** Each player's own games, oldest first. */
function gamesBy(s: Session): Map<string, Match[]> {
  const out = new Map<string, Match[]>()
  for (const p of s.players) out.set(p.id, [])
  for (const m of games(s)) for (const id of [...m.a, ...m.b]) out.get(id)?.push(m)
  return out
}

function best(map: Map<string, number>, atLeast: number): Holders | null {
  const top = Math.max(0, ...map.values())
  if (top < atLeast) return null
  return { ids: [...map].filter(([, v]) => v === top).map(([id]) => id), value: top }
}

/** Comeback Kid: the biggest swing between the first half of a player's games and the second half, in wins. */
export function comeback(s: Session): Holders | null {
  const swing = new Map<string, number>()
  for (const [id, mine] of gamesBy(s)) {
    if (mine.length < MIN.comebackGames) continue
    const half = Math.floor(mine.length / 2)
    const first = mine.slice(0, half).filter((m) => won(m, id)).length
    const second = mine.slice(mine.length - half).filter((m) => won(m, id)).length
    swing.set(id, second - first)
  }
  return best(swing, MIN.comebackGain)
}

/**
 * Giant Slayer: a player from the lower half of the table who beat the leaders. A game counts when the player won it, finished in the lower half
 * of the table, and the other side had someone who finished in the top third. The most such wins is the award. Fixed teams are skipped.
 */
export function giantSlayer(s: Session): Holders | null {
  if (s.config.format === 'teams') return null
  const rows = standings(s).filter((r) => r.wins + r.losses > 0)
  if (rows.length < 6) return null // with a handful of players there is no "lower half" or "leaders" worth naming
  const places = placesOf(rows)
  const place = new Map(rows.map((r, i) => [r.id, places[i]]))
  const lowerFrom = Math.floor(rows.length / 2) + 1 // a place from here down is the lower half
  const topTo = Math.max(1, Math.ceil(rows.length / 3)) // a place up to here is a leader
  const wins = new Map<string, number>()
  for (const m of games(s)) {
    const winners = m.winner === 'a' ? m.a : m.b
    const losers = m.winner === 'a' ? m.b : m.a
    if (!losers.some((l) => (place.get(l) ?? Infinity) <= topTo)) continue
    for (const w of winners) {
      if ((place.get(w) ?? 0) >= lowerFrom) wins.set(w, (wins.get(w) ?? 0) + 1)
    }
  }
  return best(wins, MIN.giantWins)
}

/**
 * Perfect Partner: the player whose partners did best when playing WITH them compared with how those same partners did in their other games.
 * It rewards lifting other people, so it does not depend on the player's own record or place. Needs enough games and different partners.
 * The value is how many percentage points better the partners won with this player than without.
 */
export function perfectPartner(s: Session): Holders | null {
  if (s.config.format !== 'doubles') return null
  const by = gamesBy(s)
  const lift = new Map<string, number>()
  for (const [id, mine] of by) {
    if (mine.length < MIN.partnerGames) continue
    const partners = new Set<string>()
    for (const m of mine) for (const x of (m.a.includes(id) ? m.a : m.b)) if (x !== id) partners.add(x)
    if (partners.size < MIN.partnerPeople) continue
    let withMe = 0, withMeN = 0, without = 0, withoutN = 0
    for (const p of partners) {
      for (const m of by.get(p) ?? []) {
        const together = (m.a.includes(id) && m.a.includes(p)) || (m.b.includes(id) && m.b.includes(p))
        if (together) { withMeN++; if (won(m, p)) withMe++ }
        else { withoutN++; if (won(m, p)) without++ }
      }
    }
    if (withMeN < MIN.partnerGames || withoutN === 0) continue
    lift.set(id, Math.round(100 * (withMe / withMeN - without / withoutN)))
  }
  return best(lift, 1)
}

/** Court Warrior: the most minutes on court, as its own award. The caller drops it when the same people already hold Iron Player. */
export function courtWarrior(s: Session): Holders | null {
  const ms = new Map<string, number>()
  for (const m of games(s)) for (const id of [...m.a, ...m.b]) ms.set(id, (ms.get(id) ?? 0) + (m.ms ?? 0))
  const top = Math.max(0, ...ms.values())
  if (top < 10 * 60_000) return null
  return { ids: [...ms].filter(([, v]) => v === top).map(([id]) => id), value: Math.round(top / 60_000) }
}

/** Fresh Legs: arrived after the first game and won more than they lost in the games they were there for. */
export function freshLegs(s: Session): Holders | null {
  const wins = new Map<string, number>()
  const played = new Map<string, number>()
  const by = gamesBy(s)
  for (const p of s.players) {
    const joined = p.intervals[0]?.[0] ?? 0
    if (joined <= 0) continue
    const mine = (by.get(p.id) ?? []).filter((m) => m.seq > joined)
    if (mine.length < MIN.freshGames) continue
    const w = mine.filter((m) => won(m, p.id)).length
    if (w * 2 <= mine.length) continue
    wins.set(p.id, w)
    played.set(p.id, mine.length)
  }
  const h = best(wins, 1)
  if (!h) return null
  // "won 4 of 7 games" is only true for a holder who played 7. Tied holders can have been here for different numbers of games, so the second number is given only when it
  // is the same for every one of them; otherwise the sentence says just what they share (the number of wins).
  const totals = new Set(h.ids.map((id) => played.get(id)))
  return totals.size === 1 ? { ...h, extra: played.get(h.ids[0]) } : h
}

/** Close Calls: the most games decided by 2 points or fewer, win or lose. Only when EVERY finished game has both scores. */
export function closeCalls(s: Session): Holders | null {
  const all = games(s)
  if (!all.length || !all.every((m) => m.scoreA !== null && m.scoreB !== null)) return null
  const n = new Map<string, number>()
  for (const m of all) {
    if (Math.abs((m.scoreA ?? 0) - (m.scoreB ?? 0)) > 2) continue
    for (const id of [...m.a, ...m.b]) n.set(id, (n.get(id) ?? 0) + 1)
  }
  return best(n, MIN.closeGames)
}

/** Everyone's Favourite: the most different PARTNERS (not opponents). The caller drops it when it names the same people as Social Butterfly. */
export function favourite(s: Session): Holders | null {
  if (s.config.format !== 'doubles') return null
  const n = new Map<string, number>()
  for (const [id, mine] of gamesBy(s)) {
    const partners = new Set<string>()
    for (const m of mine) for (const x of (m.a.includes(id) ? m.a : m.b)) if (x !== id) partners.add(x)
    n.set(id, partners.size)
  }
  return best(n, 3)
}

/** Steady Hand: the fewest games the player sat out between their own games, on average (a player who is always in the flow). */
export function steady(s: Session): Holders | null {
  const all = games(s)
  const avgGap = new Map<string, number>()
  for (const [id, mine] of gamesBy(s)) {
    if (mine.length < MIN.steadyGames) continue
    const seqs = mine.map((m) => all.findIndex((g) => g.id === m.id))
    let gaps = 0
    for (let i = 1; i < seqs.length; i++) gaps += seqs[i] - seqs[i - 1] - 1
    avgGap.set(id, gaps / (seqs.length - 1))
  }
  if (!avgGap.size) return null
  const low = Math.min(...avgGap.values())
  const ids = [...avgGap].filter(([, v]) => Math.abs(v - low) < 1e-9).map(([id]) => id)
  return { ids, value: Math.round(low * 10) / 10 }
}

/**
 * Never Out of It: a real turnaround. A player with a sub-.500 night who lost their two games before the last one and then WON the last one.
 * Plain "ended on a win" is true of half of everyone, so it would say nothing.
 */
export function neverOutOfIt(s: Session): Holders | null {
  const out: string[] = []
  for (const [id, mine] of gamesBy(s)) {
    if (mine.length < MIN.neverOutGames) continue
    const w = mine.filter((m) => won(m, id)).length
    if (w * 2 >= mine.length) continue
    const n = mine.length
    if (won(mine[n - 1], id) && !won(mine[n - 2], id) && !won(mine[n - 3], id)) out.push(id)
  }
  return out.length ? { ids: out, value: out.length } : null
}

/** Hot Pair: the partnership with the most wins together, which is not the pair Dynamic Duo already names. */
export function hotPair(s: Session, skip: string[]): { ids: [string, string]; wins: number; games: number } | null {
  if (s.config.format !== 'doubles') return null
  const duo = new Map<string, { ids: [string, string]; w: number; n: number }>()
  for (const m of games(s)) {
    for (const side of ['a', 'b'] as const) {
      const ids = side === 'a' ? m.a : m.b
      if (ids.length !== 2) continue
      const k = pairKey(ids[0], ids[1])
      const d = duo.get(k) ?? { ids: [ids[0], ids[1]] as [string, string], w: 0, n: 0 }
      d.n++
      if (m.winner === side) d.w++
      duo.set(k, d)
    }
  }
  // skip any pair made up of two of the players Dynamic Duo already names
  const named = new Set(skip)
  const pool = [...duo.values()].filter((d) => !(named.has(d.ids[0]) && named.has(d.ids[1])) && d.n >= MIN.hotPairGames && d.w >= MIN.hotPairWins).map((d) => [pairKey(d.ids[0], d.ids[1]), d] as const)
  if (!pool.length) return null
  const topWins = Math.max(...pool.map(([, d]) => d.w))
  // the pairs with the most wins; if several, the one with the best share of its games; if still level, none is named (never pick by name)
  const top = pool.filter(([, d]) => d.w === topWins)
  const bestShare = Math.max(...top.map(([, d]) => d.w / d.n))
  const final = top.filter(([, d]) => d.w / d.n === bestShare)
  if (final.length !== 1) return null
  const d = final[0][1]
  return { ids: d.ids, wins: d.w, games: d.n }
}
