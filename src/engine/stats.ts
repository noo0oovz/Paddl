import type { Match, Player, Session } from './types'
import { compareKeys, distinctGames, rankUnits, unitsOf } from './ranking'

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

export interface Counts {
  games: Map<string, number>
  partner: Map<string, number>
  opp: Map<string, number>
}

export function countMatches(matches: Match[]): Counts {
  const games = new Map<string, number>()
  const partner = new Map<string, number>()
  const opp = new Map<string, number>()
  const inc = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
  for (const m of matches) {
    for (const id of [...m.a, ...m.b]) inc(games, id)
    for (const side of [m.a, m.b]) if (side.length === 2) inc(partner, pairKey(side[0], side[1]))
    for (const x of m.a) for (const y of m.b) inc(opp, pairKey(x, y))
  }
  return { games, partner, opp }
}

/** Games used to order the queue: games actually played plus any catch-up credit given to a late joiner or returner. */
export function gamesOf(p: Player, counts: Counts): number {
  return p.baseGames + (counts.games.get(p.id) ?? 0)
}

/** Games a player has really played. This is what people see; the catch-up credit above is only for ordering the queue. */
export function playedOf(p: Player, counts: Counts): number {
  return counts.games.get(p.id) ?? 0
}

/** Median games played among active players (places late joiners fairly). */
export function medianGames(s: Session, counts: Counts = countMatches(s.matches), excludeId?: string): number {
  const g = s.players
    .filter((p) => p.status === 'active' && p.id !== excludeId)
    .map((p) => gamesOf(p, counts))
    .sort((x, y) => x - y)
  if (!g.length) return 0
  return g[Math.floor((g.length - 1) / 2)]
}

export interface PlayerStat {
  id: string
  name: string
  status: Player['status']
  played: number
  wins: number
  losses: number
  pf: number
  pa: number
  diff: number
  winPct: number
  eligible: number // games finished while the player was active
  satOut: number
  longestStreak: number
  playMs: number // total time spent on court
  /** Rank key from ranking.ts (bigger is better; equal keys share a place). Set on rows returned by standings() and playerStandings(). */
  rank?: number[]
  /** True when head-to-head results were what put this row ahead of (or behind) someone who was level on wins and win %. */
  byH2h?: boolean
}

/**
 * Ranked results. In Fixed teams mode the unit that plays and wins is the team, so each team is ONE row named
 * "Josh & Daria" (a team's partners always share every game, so the row is just the partners' common record).
 * In every other mode it is one row per player.
 */
export function standings(s: Session): PlayerStat[] {
  const rows = playerStandings(s)
  if (s.config.format !== 'teams' || !s.teams.length) return rows
  const byId = new Map(rows.map((r) => [r.id, r]))
  const out: PlayerStat[] = []
  for (const team of s.teams) {
    const [a, b] = team.playerIds.map((id) => byId.get(id))
    if (!a || !b) continue
    // Partners share every game; if one joined later or left, the row reflects the shared record (the larger one).
    const lead = a.played >= b.played ? a : b
    out.push({
      ...lead,
      id: team.id,
      name: team.playerIds.map((id) => byId.get(id)!.name).join(' & '),
      status: a.status === 'active' || b.status === 'active' ? 'active' : a.status,
    })
  }
  return rankRows(out, s, unitsOf(s))
}

/**
 * Ranking is decided in ranking.ts (total wins, win %, head-to-head, and point steps when every game has a score). Here each row carries the
 * rank key it was given, equal keys are a shared place, and the list is sorted by key. Games played and name only fix the ORDER inside a shared
 * place so the list does not jump about; they never split a place.
 */
const sameRank = (x: PlayerStat, y: PlayerStat) => compareKeys(x.rank ?? [], y.rank ?? []) === 0

function rankRows(rows: PlayerStat[], s: Session, units: { id: string; members: string[] }[]): PlayerStat[] {
  const ranked = rankUnits(units, s.matches)
  const withKeys = rows.map((r) => ({ ...r, rank: ranked.keys.get(r.id) ?? [0, 0], byH2h: ranked.byHeadToHead.has(r.id) }))
  return withKeys.sort((x, y) => compareKeys(x.rank!, y.rank!) || y.played - x.played || x.name.localeCompare(y.name))
}

/**
 * The place of every row, for a list already sorted best first. Players who are level share a place, and the next place
 * skips the people before it: 1, 2, 2, 2, 2, 6 (four tied for 2nd, so the next player is 6th, not 3rd).
 */
export function placesOf(rows: PlayerStat[]): number[] {
  const out: number[] = []
  rows.forEach((r, i) => out.push(i > 0 && sameRank(rows[i - 1], r) ? out[i - 1] : i + 1))
  return out
}

/**
 * How many players share each row's place (1 = a place on its own, 2 or more = a tie: equal records, so nothing says who is
 * better). Standard competition ranking applies to the whole table: tied players share a number and the next number skips them.
 */
export function tieSizes(rows: PlayerStat[]): number[] {
  const places = placesOf(rows)
  return places.map((p) => places.filter((q) => q === p).length)
}

/** "1st", "2nd", "3rd", "4th" ... "11th", "12th", "21st". */
export function ordinal(n: number): string {
  const v = n % 100
  if (v >= 11 && v <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

/**
 * One sentence about any tie, or null when there is none. "1, 1, 3" or "4, 4, 6" looks like a mistake until it is explained, so it names
 * the shared places and says the numbers after them are skipped. Players with no decided game are left out.
 */
export function tieNote(rows: PlayerStat[]): string | null {
  const places = placesOf(rows.filter((r) => r.wins + r.losses > 0))
  const shared = [...new Set(places.filter((p) => places.filter((q) => q === p).length > 1))].sort((x, y) => x - y)
  const h2h = rows.some((r) => r.byH2h)
  const line = 'Level players are separated by their head-to-head result when they played each other.'
  if (!shared.length) return h2h ? line : null
  const shown = shared.slice(0, 3).map(ordinal)
  const who = shared.length > 3 ? shown.join(', ') + ' and more' : shown.length === 1 ? shown[0] : shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1]
  const base = `Players with the same record share a place (tied for ${who}), so the places right after are skipped.`
  return h2h ? `${base} ${line}` : base
}

/**
 * Plain-language reasons for the order of players who have the SAME wins and the SAME win %. A reader sees "2-4, 2-4, 2-4" and wonders why one is
 * above another: the answer is the game(s) they played against each other. Each line names a neighbouring pair and the game that put one ahead
 * ("Jian is ahead of Luigi: Jian and partner beat Luigi in game 16"). Neighbours that share a place get no line (nothing separates them). Only the
 * pairs who actually met on opposite sides are explained; an order that came from a head-to-head tally across several players says so in general.
 */
export function tieReasons(s: Session, rows: PlayerStat[]): string[] {
  if (s.config.format === 'teams') return []
  const places = placesOf(rows)
  const games = distinctGames(s.matches).filter((m) => m.winner !== null)
  const gameNo = new Map(games.map((m) => [m.id, m.seq]))
  const out: string[] = []
  for (let i = 0; i + 1 < rows.length; i++) {
    const hi = rows[i], lo = rows[i + 1]
    if (places[i] === places[i + 1]) continue
    if (hi.wins !== lo.wins || hi.wins + hi.losses !== lo.wins + lo.losses || hi.wins + hi.losses === 0) continue // not level on wins and win %
    if (!hi.byH2h) continue
    const met = games.filter((m) => (m.a.includes(hi.id) && m.b.includes(lo.id)) || (m.b.includes(hi.id) && m.a.includes(lo.id)))
    const beat = met.filter((m) => (m.winner === 'a') === m.a.includes(hi.id))
    const lost = met.filter((m) => !beat.includes(m))
    const nums = (g: Match[]) => g.map((m) => `game ${gameNo.get(m.id) ?? m.seq}`).join(', ')
    if (beat.length && !lost.length) out.push(`${hi.name} is ahead of ${lo.name}: ${hi.name} won when they played each other (${nums(beat)}).`)
    else if (met.length) out.push(`${hi.name} is ahead of ${lo.name}: head-to-head against the others on the same record (they met in ${nums(met)}).`)
    else out.push(`${hi.name} is ahead of ${lo.name}: they never played each other, so the head-to-head record against the others on the same record decided it.`)
  }
  return out
}

/**
 * Who stands on the podium: everyone in the top three PLACES who has won a game, so a tie for 2nd shows every player
 * tied for 2nd (and nobody is called 3rd). At most 5 are shown, so a big tie cannot take over the page.
 */
export function podiumOf(rows: PlayerStat[], max = 5): { row: PlayerStat; place: number }[] {
  const places = placesOf(rows)
  const out: { row: PlayerStat; place: number }[] = []
  rows.forEach((row, i) => { if (places[i] <= 3 && row.wins > 0 && out.length < max) out.push({ row, place: places[i] }) })
  return out
}

/** One row per individual player, ranked. */
export function playerStandings(s: Session): PlayerStat[] {
  const ordered = distinctGames(s.matches).sort((x, y) => x.seq - y.seq)
  const stats = new Map<string, PlayerStat>()
  const run = new Map<string, number>()
  for (const p of s.players) {
    stats.set(p.id, {
      id: p.id, name: p.name, status: p.status, played: 0, wins: 0, losses: 0,
      pf: 0, pa: 0, diff: 0, winPct: 0, eligible: 0, satOut: 0, longestStreak: 0, playMs: 0,
    })
    run.set(p.id, 0)
  }
  for (const m of ordered) {
    for (const side of ['a', 'b'] as const) {
      const mine = side === 'a' ? m.a : m.b
      const forPts = side === 'a' ? m.scoreA : m.scoreB
      const againstPts = side === 'a' ? m.scoreB : m.scoreA
      for (const id of mine) {
        const st = stats.get(id)
        if (!st) continue
        st.played++
        st.playMs += m.ms ?? 0
        if (m.winner === null) continue
        if (m.winner === side) {
          st.wins++
          const r = (run.get(id) ?? 0) + 1
          run.set(id, r)
          if (r > st.longestStreak) st.longestStreak = r
        } else {
          st.losses++
          run.set(id, 0)
        }
        if (forPts !== null && againstPts !== null) {
          st.pf += forPts
          st.pa += againstPts
        }
      }
    }
  }
  for (const p of s.players) {
    const st = stats.get(p.id)!
    const eligible = s.matches.filter((m) => p.intervals.some(([from, to]) => m.seq > from && (to === null || m.seq <= to))).length
    st.eligible = Math.max(eligible, st.played)
    st.satOut = st.eligible - st.played
    st.diff = st.pf - st.pa
    const decided = st.wins + st.losses
    st.winPct = decided ? st.wins / decided : 0
  }
  return rankRows([...stats.values()], s, s.players.map((p) => ({ id: p.id, members: [p.id] })))
}

export interface Duo {
  ids: [string, string]
  wins: number
  losses: number
}

export interface Summary {
  matches: number
  totalPoints: number
  durationMs: number
  biggestWin: Match | null
  bestDuo: Duo | null
  mostGames: PlayerStat | null
  hotStreak: PlayerStat | null
}

export function summarize(session: Session): Summary {
  // one game per id, the same as the table: a record stored twice must not be counted twice in the totals, the duos or the biggest win
  const s: Session = { ...session, matches: distinctGames(session.matches) }
  const st = standings(s)
  let biggest: Match | null = null
  let bigMargin = -1
  let totalPoints = 0
  for (const m of s.matches) {
    if (m.scoreA === null || m.scoreB === null || !m.winner) continue
    const margin = Math.abs(m.scoreA - m.scoreB)
    totalPoints += m.scoreA + m.scoreB
    if (margin > bigMargin) { bigMargin = margin; biggest = m }
  }
  const duos = new Map<string, Duo>()
  for (const m of s.matches) {
    if (!m.winner) continue
    for (const side of ['a', 'b'] as const) {
      const ids = side === 'a' ? m.a : m.b
      if (ids.length !== 2) continue
      const k = pairKey(ids[0], ids[1])
      const d = duos.get(k) ?? { ids: [ids[0], ids[1]] as [string, string], wins: 0, losses: 0 }
      if (m.winner === side) d.wins++
      else d.losses++
      duos.set(k, d)
    }
  }
  // In Fixed teams the partners never change, so a "best duo" would just repeat the top team.
  const bestDuo = s.config.format === 'teams' ? null :
    [...duos.values()]
      .filter((d) => d.wins + d.losses >= 2 && d.wins > 0)
      .sort((x, y) => y.wins / (y.wins + y.losses) - x.wins / (x.wins + x.losses) || y.wins - x.wins)[0] ?? null
  const mostGames = [...st].sort((x, y) => y.played - x.played)[0] ?? null
  const hot = [...st].sort((x, y) => y.longestStreak - x.longestStreak)[0] ?? null
  const end = s.endedAt ?? Date.now()
  return {
    matches: s.matches.length,
    totalPoints,
    durationMs: Math.max(0, end - s.createdAt),
    biggestWin: biggest,
    bestDuo,
    mostGames: mostGames && mostGames.played > 0 ? mostGames : null,
    hotStreak: hot && hot.longestStreak >= 2 ? hot : null,
  }
}

export function nameOf(s: Session, id: string): string {
  return s.players.find((p) => p.id === id)?.name ?? '?'
}
