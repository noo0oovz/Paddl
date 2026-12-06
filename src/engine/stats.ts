import type { Match, Player, Session } from './types'
import { compareKeys, distinctGames, finishedGames, rankUnits, unitsOf, type Split, type StepName } from './ranking'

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

/** One line of explanation: why `hi` is placed above `lo`, with the facts behind the sentence so a test can check them against the games. */
export interface TieReason {
  hi: string
  lo: string
  /** The tie-break that really separated the two (see ranking.ts), never one guessed afterwards. */
  step: StepName
  /** The players (or teams) that were still equal when that step ran. */
  group: string[]
  /** What the step measured for each of the two; `hiValue` is always strictly better than `loValue`. */
  hiValue: number | null
  loValue: number | null
  text: string
}

const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const signed = (n: number) => (n > 0 ? `+${n}` : String(n))

/**
 * Why each pair of neighbours who finished with the SAME wins and win %, but in different places, is in that order. The reason is read from the
 * separation the ranking engine actually made (ranking.ts keeps a record of each one: which tie-break, who was still equal, what it measured), so the
 * sentence and the table can never disagree. A tie-break only ever puts the better number first, so the numbers quoted always favour the player placed
 * higher. Neighbours who share a place get no line (nothing separates them), and nor do pairs whose wins or win % differ (that is plain counting).
 */
export function explainTies(s: Session, rows: PlayerStat[]): TieReason[] {
  // The rows are either one per team (Fixed teams) or one per player: rank the same units the rows were ranked as, or the splits would not match them.
  let units = unitsOf(s)
  if (rows.some((r) => !units.some((u) => u.id === r.id))) units = s.players.map((p) => ({ id: p.id, members: [p.id] }))
  const members = new Map(units.map((u) => [u.id, u.members]))
  const { splits } = rankUnits(units, s.matches)
  const games = finishedGames(s.matches)
  const gameNo = new Map(games.map((m) => [m.id, m.seq]))
  const nums = (g: Match[]) => g.map((m) => `game ${gameNo.get(m.id) ?? m.seq}`).join(', ')
  const andList = (g: Match[]) => listOf(g.map((m) => `game ${gameNo.get(m.id) ?? m.seq}`))
  const places = placesOf(rows)
  const out: TieReason[] = []
  for (let i = 0; i + 1 < rows.length; i++) {
    if (places[i] === places[i + 1]) continue
    const hi = rows[i], lo = rows[i + 1]
    const partOf = (sp: Split, id: string) => sp.order.findIndex((p) => p.includes(id))
    const sp = splits.find((x) => x.group.includes(hi.id) && x.group.includes(lo.id) && partOf(x, hi.id) !== partOf(x, lo.id))
    if (!sp || partOf(sp, hi.id) > partOf(sp, lo.id)) continue
    const hv = sp.value.get(hi.id) ?? null, lv = sp.value.get(lo.id) ?? null

    const hiM = members.get(hi.id) ?? [], loM = members.get(lo.id) ?? []
    const side = (m: Match, ids: string[]) => m.a.some((x) => ids.includes(x)) ? 'a' : m.b.some((x) => ids.includes(x)) ? 'b' : null
    const met = games.filter((m) => { const x = side(m, hiM), y = side(m, loM); return x !== null && y !== null && x !== y })
    const wonAll = met.length > 0 && met.every((m) => m.winner === side(m, hiM))
    const groupRows = rows.filter((r) => sp.group.includes(r.id))
    const names = groupRows.map((r) => r.name)
    const who = names.length <= 4 ? listOf(names) : `${names.length} ${units.some((u) => u.members.length > 1) ? 'teams' : 'players'}`
    const records = new Set(groupRows.map((r) => `${r.wins}-${r.losses}`))
    const among = `among ${who}${records.size === 1 ? ` (all ${[...records][0]})` : ''}`
    const pair = sp.group.length === 2
    const A = hi.name, B = lo.name
    // In doubles, one game against two rivals from the group counts once for EACH of them (that is how the ranking counts), so a number can be bigger than the games played.
    const perRival = s.config.format === 'doubles' && !pair ? ' (a win over two of them counts for each)' : ''

    let body: string
    if (wonAll && (sp.step === 'h2hWins' || sp.step === 'h2hPct')) {
      // the plain case a reader understands at once: they met, and the player placed higher won every time
      body = met.length === 1 ? `${A} won when they played each other (${nums(met)}).` : `${A} won every time they played each other (${nums(met)}).`
    } else if (sp.step === 'h2hWins') {
      const a = hv as number, b = lv as number
      body = pair
        ? `${A} won ${a} of the ${a + b} games they played each other (${nums(met)}).`
        : `${among}, ${A} beat the others ${a} time${a === 1 ? '' : 's'} and ${B} ${b === 0 ? 'never' : `${b} time${b === 1 ? '' : 's'}`}${perRival}.${met.length ? ` They met in ${andList(met)}.` : ''}`
    } else if (sp.step === 'h2hPct') {
      const rec = (id: string) => { const x = sp.h2h?.get(id); return x && x.wins + x.losses > 0 ? `${x.wins}-${x.losses}` : null }
      body = `${among}, with the same number of head-to-head wins, ${A} lost fewer: ${A} went ${rec(hi.id)} against the others and ${B} ${rec(lo.id) ?? 'played none of them'}${perRival}.`
    } else if (sp.step === 'overallDiff') {
      body = `${met.length ? 'they were equal on head-to-head wins' : 'they did not play each other'}, so the points difference over the night decided it (${A} ${signed(hv as number)}, ${B} ${signed(lv as number)}).`
    } else if (sp.step === 'h2hDiff') {
      body = `they were equal on head-to-head wins and on the points difference over the night, so the points difference in ${pair ? 'the games between them' : 'their games against the others'} decided it (${A} ${signed(hv as number)}, ${B} ${signed(lv as number)}).`
    } else {
      body = `they were equal on everything else, so the points scored over the night decided it (${A} ${hv}, ${B} ${lv}).`
    }
    out.push({ hi: hi.id, lo: lo.id, step: sp.step, group: sp.group, hiValue: hv, loValue: lv, text: `${A} is ahead of ${B}: ${body}` })
  }
  return out
}

/** The sentences of explainTies, ready to print under the standings (on the screen and in the saved pictures). */
export function tieReasons(s: Session, rows: PlayerStat[]): string[] {
  return explainTies(s, rows).map((r) => r.text)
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
    // one game per id, like every other number here: a game stored twice (a restored backup) must not make a player look like they sat out more games
    const eligible = ordered.filter((m) => p.intervals.some(([from, to]) => m.seq > from && (to === null || m.seq <= to))).length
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
  /** Every pair level on top (empty when none). The first one is `bestDuo`. */
  bestDuos: Duo[]
  mostGames: PlayerStat | null
  hotStreak: PlayerStat | null
  /** Every player level on the longest streak (at least 2), in table order. The first one is `hotStreak`. */
  hotStreaks: PlayerStat[]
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
  // Every pair level at the top is returned (bestDuos); `bestDuo` is the first of them for callers that want one. The order the games were recorded in must
  // never decide who is named, so the pairs are listed in the table's own order of their players, not in the order they happened to appear.
  const place = new Map(st.map((r, i) => [r.id, i]))
  const rate = (d: Duo) => d.wins / (d.wins + d.losses)
  const eligibleDuos = s.config.format === 'teams' ? [] : [...duos.values()].filter((d) => d.wins + d.losses >= 2 && d.wins > 0)
  const topDuo = eligibleDuos.reduce<Duo | null>((best, d) => (!best || rate(d) > rate(best) || (rate(d) === rate(best) && d.wins > best.wins) ? d : best), null)
  const bestDuos = topDuo ? eligibleDuos.filter((d) => rate(d) === rate(topDuo) && d.wins === topDuo.wins) : []
  const seat = (d: Duo) => Math.min(place.get(d.ids[0]) ?? 1e9, place.get(d.ids[1]) ?? 1e9) * 1e4 + Math.max(place.get(d.ids[0]) ?? 1e9, place.get(d.ids[1]) ?? 1e9)
  bestDuos.sort((x, y) => seat(x) - seat(y))
  const bestDuo = bestDuos[0] ?? null
  // `st` is already in table order, and sort is stable, so equal values stay in table order, never recording order.
  const mostGames = [...st].sort((x, y) => y.played - x.played)[0] ?? null
  const topStreak = Math.max(0, ...st.map((r) => r.longestStreak))
  const hotStreaks = topStreak >= 2 ? st.filter((r) => r.longestStreak === topStreak) : []
  const hot = hotStreaks[0] ?? null
  const end = s.endedAt ?? Date.now()
  return {
    matches: s.matches.length,
    totalPoints,
    durationMs: Math.max(0, end - s.createdAt),
    biggestWin: biggest,
    bestDuo,
    bestDuos,
    mostGames: mostGames && mostGames.played > 0 ? mostGames : null,
    hotStreak: hot,
    hotStreaks,
  }
}

export function nameOf(s: Session, id: string): string {
  return s.players.find((p) => p.id === id)?.name ?? '?'
}
