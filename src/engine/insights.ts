import type { Match, Session } from './types'
import { pairKey, playerStandings, standings, summarize, type PlayerStat } from './stats'
import { previewQueue } from './queue'
import { distinctGames } from './ranking'
import { nameOf } from './stats'
import { closeCalls, comeback, courtWarrior, favourite, freshLegs, giantSlayer, hotPair, neverOutOfIt, perfectPartner, steady, type Holders } from './funAwards'

/* ---------------------------------------------------------------------------------------------
 * Queue ETA
 * ------------------------------------------------------------------------------------------- */

/** Typical game length in ms, from finished games (falls back to 12 min before enough data exists). */
export function avgGameMs(s: Session): number {
  const d = s.matches.map((m) => m.ms ?? 0).filter((ms) => ms >= 60_000)
  if (d.length < 2) return 12 * 60_000
  const recent = d.slice(-10).sort((a, b) => a - b)
  return recent[Math.floor(recent.length / 2)] // median: one marathon game should not skew it
}

/**
 * How long this player has been waiting for a court, in ms: since they last came off a court, or (if they have not played)
 * since they joined or came back from a break. Returns null for anyone who is not waiting (on a court, on a break, left).
 * Sessions saved before `joinedAt` existed fall back to the start of the session.
 */
export function waitMs(s: Session, playerId: string, now = Date.now()): number | null {
  const p = s.players.find((x) => x.id === playerId)
  if (!p || p.status !== 'active') return null
  if (s.courts.some((c) => (c.match && [...c.match.a, ...c.match.b].includes(playerId)) || c.hold?.ids.includes(playerId))) return null
  const joined = p.joinedAt ?? s.createdAt
  let last = joined
  for (const m of s.matches) if (m.at > last && (m.a.includes(playerId) || m.b.includes(playerId))) last = m.at
  return Math.max(0, now - last)
}

/** How long a pair (a fixed team) has been waiting: a team is only ready once BOTH are free, so it is the shorter of the two waits. */
export function groupWaitMs(s: Session, ids: string[], now = Date.now()): number | null {
  const w = ids.map((id) => waitMs(s, id, now)).filter((x): x is number => x !== null)
  return w.length ? Math.min(...w) : null
}

export interface Eta {
  games: number // how many court-turns until this player is on
  ms: number // rough minutes until then
}

/**
 * Rough wait for each waiting player: how many games must finish before they get a court.
 * The courts free up on average every (game length / courts), so the Nth upcoming match starts after
 * roughly N * length / courts. Courts already running count their remaining time.
 */
export function queueEta(s: Session, now = Date.now()): Map<string, Eta> {
  const out = new Map<string, Eta>()
  const courts = Math.max(1, s.courts.length)
  const len = avgGameMs(s)
  const remaining = s.courts
    .filter((c) => c.match)
    // A game running past its usual length is probably close to the end, but never promise "in 1 minute":
    // assume at least a quarter of a game (and 2 minutes) is still left.
    .map((c) => Math.max(len * 0.25, 2 * 60_000, len - (now - c.match!.startedAt)))
    .sort((a, b) => a - b)
  // An empty court only starts a game by itself when one CAN start there. In Winners stay (and on a Challenger court) the preview is a pair of challengers, and a court with
  // nobody holding it cannot start from challengers alone, so it is not "free": its waiting players really wait for a running game to end, and "up now" was wrong.
  const needsHolders = (c: (typeof s.courts)[number]) => !s.config.manualStart && (s.config.mode === 'winners' || !!c.tags?.includes('challenger')) // manual start never holds a court: any empty court starts a full game
  const free = s.courts.filter((c) => !c.match && (!needsHolders(c) || !!c.hold)).length
  const upcoming = previewQueue(s, 6)
  upcoming.forEach((m, i) => {
    // The first `free` matches start immediately; later ones wait for a running court to finish, then cycle.
    const slot = i - free
    let ms = 0
    if (slot >= 0) {
      const round = Math.floor(slot / courts)
      const idx = slot % Math.max(1, remaining.length || courts)
      ms = (remaining[idx] ?? len) + round * len
    }
    const games = slot < 0 ? 0 : Math.floor(slot / courts) + 1
    for (const id of [...m.a, ...(m.b ?? [])]) out.set(id, { games, ms })
  })
  return out
}

/**
 * `manual`: the host sends each game to its court, so "up now" would be a promise nobody keeps. A player whose game is ready is told so ("ready to send"), and
 * everyone else keeps the usual estimate.
 */
export function etaText(e: Eta | undefined, manual = false): string | null {
  if (!e) return null
  if (e.games === 0 && e.ms === 0) return manual ? 'ready to send' : 'up now'
  const mins = Math.max(1, Math.round(e.ms / 60000))
  const g = e.games <= 1 ? 'next game' : `~${e.games} games`
  return `${g} (~${mins} min)`
}

/** The same estimate for the sentence "Up in …" (the plain text reads "next game", which does not fit after "in"). */
export function etaIn(e: Eta | undefined, manual = false): string | null {
  if (!e) return null
  if (e.games === 0 && e.ms === 0) return manual ? 'as soon as you send them' : 'now'
  const mins = Math.max(1, Math.round(e.ms / 60000))
  return e.games <= 1 ? `about ${mins} min` : `about ${e.games} games (~${mins} min)`
}

/* ---------------------------------------------------------------------------------------------
 * Rivalry / nemesis
 * ------------------------------------------------------------------------------------------- */

export interface Rivalry {
  text: string
  kind: 'rematch' | 'record'
}

/** Series record of side `a` of a pairing against side `b`, counting every earlier game with the same two teams. */
function headToHead(matches: Match[], a: string[], b: string[]): { w: number; l: number } {
  const ka = [...a].sort().join('+')
  const kb = [...b].sort().join('+')
  let w = 0
  let l = 0
  for (const m of matches) {
    if (!m.winner) continue
    const ma = [...m.a].sort().join('+')
    const mb = [...m.b].sort().join('+')
    if (ma === ka && mb === kb) m.winner === 'a' ? w++ : l++
    else if (ma === kb && mb === ka) m.winner === 'a' ? l++ : w++
  }
  return { w, l }
}

/** Fun callouts for a match-up about to be (or being) played, based on the earlier games tonight. */
export function rivalryFor(s: Session, a: string[], b: string[]): Rivalry | null {
  const h = headToHead(s.matches, a, b)
  const nameA = a.map((id) => nameOf(s, id)).join(' & ')
  const nameB = b.map((id) => nameOf(s, id)).join(' & ')
  if (h.w + h.l >= 1) {
    // "Ana & Ben lead 2–0" but "Kp leads 2–0": a single player is one person
    const verb = (side: string[]) => (side.length === 1 ? 'leads' : 'lead')
    const lead = h.w === h.l ? `tied ${h.w}–${h.l}` : h.w > h.l ? `${nameA} ${verb(a)} ${h.w}–${h.l}` : `${nameB} ${verb(b)} ${h.l}–${h.w}`
    return { kind: 'rematch', text: `Rematch alert: ${lead} tonight` }
  }
  // Singles (or fixed teams are covered above): nemesis on an individual level.
  if (a.length === 1 && b.length === 1) return null
  // Doubles with new teams: spot a player who keeps beating one of the opponents.
  let best: { text: string; gap: number } | null = null
  for (const x of a) for (const y of b) {
    let w = 0
    let l = 0
    for (const m of s.matches) {
      if (!m.winner) continue
      const inA = m.a.includes(x)
      const inB = m.b.includes(x)
      if (!(inA || inB)) continue
      const against = inA ? m.b.includes(y) : m.a.includes(y)
      if (!against) continue
      const won = (inA && m.winner === 'a') || (inB && m.winner === 'b')
      won ? w++ : l++
    }
    const gap = Math.abs(w - l)
    if (w + l >= 3 && gap >= 2 && (!best || gap > best.gap)) {
      best = { gap, text: `${nameOf(s, w > l ? x : y)} is ${Math.max(w, l)}–${Math.min(w, l)} against ${nameOf(s, w > l ? y : x)} tonight` }
    }
  }
  return best ? { kind: 'record', text: best.text } : null
}

/* ---------------------------------------------------------------------------------------------
 * Streak announcements
 * ------------------------------------------------------------------------------------------- */

/**
 * The players on side A who actually carry the court's streak. In plain Winners stay both holders won every game together, so it is all of
 * side A. In "split the winners" each winner has their own count and a newcomer who has not won yet is on side A with a streak of 0, so only
 * the players whose own count equals the court's best are named (and shown as the holders).
 */
export function streakHolders(m: { a: string[]; streak: number; streaks?: Record<string, number> }): string[] {
  if (!m.streaks) return m.a
  const holders = m.a.filter((id) => (m.streaks![id] ?? 0) === m.streak)
  return holders.length ? holders : m.a
}

/** "3-game win streak on Court 2!" for the court's current winners, or null below 2 in a row. */
export function streakCall(s: Session, courtId: string): string | null {
  const c = s.courts.find((x) => x.id === courtId)
  const streak = c?.match?.streak ?? 0
  if (!c?.match || streak < 2) return null
  const names = streakHolders(c.match).map((id) => nameOf(s, id)).join(' & ')
  return `${streak}-game win streak on ${c.name}: ${names}!`
}

/* ---------------------------------------------------------------------------------------------
 * Session awards
 * ------------------------------------------------------------------------------------------- */

export interface Award {
  id: string
  emoji: string
  title: string
  winner: string // player or duo name(s); every tied name is listed
  detail: string // the stat behind it, in plain words (starts with "3-way tie" when shared)
  tied?: number // how many share the award (only set when more than one)
  who?: string[] // the individual names that hold it, so a standings row can show the badge
}

/** A game is "close" when the winner won by 2 or less and the score reached the target. */
function isClose(m: Match): boolean {
  return m.scoreA !== null && m.scoreB !== null && !!m.winner && Math.abs(m.scoreA - m.scoreB) <= 2
}

function fmtMin(ms: number): string {
  const m = Math.round(ms / 60000)
  return m < 60 ? `${Math.max(m, 1)} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

/** "Ana", "Ana & Ben", "Ana, Ben & Cara": every name, nothing hidden behind a "+2". */
function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  // Fixed teams are already written "Eli & Fay": joined with another "&" four people read as one group ("Eli & Fay & Cara & Dan"). Whole teams are separated by a dot instead.
  if (names.some((n) => n.includes(' & '))) return names.join(' · ')
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`
}

/**
 * Turn the people who share an award into its winner text, detail and tie count. Returns null when the tie is so
 * wide it means nothing (more than half of everyone shares it), so the award is skipped.
 */
function shared(names: string[], field: number, detail: string): { winner: string; detail: string; tied?: number; who: string[] } | null {
  if (names.length > 1 && names.length > field / 2 && field >= 4) return null
  return {
    winner: listNames(names),
    who: names,
    detail: names.length > 1 ? `${names.length}-way tie · ${detail}` : detail,
    ...(names.length > 1 ? { tied: names.length } : {}),
  }
}

/**
 * Playful end-of-session superlatives. Only awards that have real data behind them are returned,
 * and ties are named together instead of picking one arbitrarily.
 */
function coreAwards(session: Session): Award[] {
  // a game stored twice under one id is one game, here as in the table
  const s: Session = { ...session, matches: distinctGames(session.matches) }
  const teams = s.config.format === 'teams' && s.teams.length > 0
  // In Fixed teams the team is the unit that plays and wins, so rank and name teams. Otherwise rank players.
  const rows = standings(s)
  const players = playerStandings(s)
  const out: Award[] = []
  if (s.matches.length === 0) return out

  const byId = new Map<string, PlayerStat>(players.map((r) => [r.id, r]))
  /** The display name for a side of a game: the team in Fixed teams, otherwise the players. */
  const sideName = (ids: string[]) => ids.map((id) => byId.get(id)?.name ?? '?').join(' & ')
  /** A team named the same way as its standings row (the team's own player order), so badges find the row. */
  const teamName = (ids: string[]) => {
    const team = s.teams.find((t) => t.playerIds.length === ids.length && t.playerIds.every((id) => ids.includes(id)))
    return sideName(team ? team.playerIds : ids)
  }

  // Iron Man / Iron Woman: most games, then most time on court. Needs a real lead (at least 2 games played).
  const maxPlayed = Math.max(...rows.map((r) => r.played))
  const minPlayed = Math.min(...rows.map((r) => r.played))
  // When everyone played the same number of games there is no "most games" to award (it used to go to whoever happened to have a few
  // more seconds on court, and read as a tie of four).
  if (maxPlayed >= 2 && maxPlayed > minPlayed) {
    const top = rows.filter((r) => r.played === maxPlayed)
    const bestMs = Math.max(...top.map((r) => r.playMs))
    const tied = top.filter((r) => r.playMs === bestMs)
    const g = shared(tied.map((r) => r.name), rows.length, `${maxPlayed} games${bestMs > 0 ? ` · ${fmtMin(bestMs)} on court` : ''}`)
    if (g) out.push({ id: 'iron', emoji: '🦾', title: 'Iron Player', ...g })
  }

  // Clutch Closer: wins in close games (won by 2 or less), when scores were entered.
  const clutch = new Map<string, number>()
  for (const m of s.matches) {
    if (!isClose(m)) continue
    const side = m.winner === 'a' ? m.a : m.b
    if (teams) {
      const key = [...side].sort().join('+')
      clutch.set(key, (clutch.get(key) ?? 0) + 1)
    } else {
      for (const id of side) clutch.set(id, (clutch.get(id) ?? 0) + 1)
    }
  }
  if (clutch.size) {
    const best = Math.max(...clutch.values())
    const ids = [...clutch].filter(([, n]) => n === best).map(([id]) => id)
    const g = shared(
      ids.map((id) => (teams ? teamName(id.split('+')) : byId.get(id)?.name ?? '?')),
      rows.length,
      `${best} ${best === 1 ? 'win' : 'wins'} by 2 points or less`,
    )
    if (g) out.push({ id: 'clutch', emoji: '🧊', title: 'Clutch Closer', ...g })
  }

  // Social Butterfly: most different partners + opponents met. Needs at least 3 distinct people.
  const social = (teams ? [] : rows)
    .map((r) => ({ r, total: new Set([...partnersOf(s, r.id), ...opponentsOf(s, r.id)]).size }))
  const bestSocial = Math.max(0, ...social.map((x) => x.total))
  if (!teams && bestSocial >= 3) {
    const tied = social.filter((x) => x.total === bestSocial)
    // Tiebreak: more games played means the variety is more impressive, so keep only those with the max games.
    const maxGames = Math.max(...tied.map((x) => x.r.played))
    const final = tied.filter((x) => x.r.played === maxGames)
    // The sentence must be true of EVERYONE named. The ranking is by the number of different people met (bestSocial); two tied players can differ in
    // how that splits into partners and opponents, so quoting one player's split for the whole group was wrong. Quote the shared number instead.
    const g = shared(
      final.map((x) => x.r.name),
      rows.length,
      // in singles nobody has a partner, so the sentence is only about opponents
      s.config.format === 'singles'
        ? `faced ${bestSocial} different opponent${bestSocial === 1 ? '' : 's'}`
        : `met ${bestSocial} different people (partners and opponents)`,
    )
    if (g) out.push({ id: 'social', emoji: '🦋', title: 'Social Butterfly', ...g })
  }

  // Marathon Match: the longest recorded game.
  let longest: Match | null = null
  for (const m of s.matches) if ((m.ms ?? 0) > (longest?.ms ?? 0)) longest = m
  if (longest && (longest.ms ?? 0) >= 60_000) {
    out.push({
      id: 'marathon',
      emoji: '⏱️',
      title: 'Marathon Match',
      winner: `${longest.a.map((id) => nameOf(s, id)).join(' & ')} vs ${longest.b.map((id) => nameOf(s, id)).join(' & ')}`,
      detail: `${fmtMin(longest.ms!)} on ${longest.court}`,
    })
  }

  // Win streak: longest run of consecutive wins.
  const streakTop = Math.max(...rows.map((r) => r.longestStreak))
  if (streakTop >= 3) {
    const tied = rows.filter((r) => r.longestStreak === streakTop)
    const g = shared(tied.map((r) => r.name), rows.length, `${streakTop} wins in a row`)
    if (g) out.push({ id: 'streak', emoji: '🔥', title: 'On Fire', ...g })
  }

  // Dynamic Duo: best partnership (min 3 games together).
  const duos = new Map<string, { ids: [string, string]; w: number; l: number }>()
  for (const m of s.matches) {
    if (!m.winner) continue
    for (const side of ['a', 'b'] as const) {
      const ids = side === 'a' ? m.a : m.b
      if (ids.length !== 2) continue
      const k = pairKey(ids[0], ids[1])
      const d = duos.get(k) ?? { ids: [ids[0], ids[1]] as [string, string], w: 0, l: 0 }
      m.winner === side ? d.w++ : d.l++
      duos.set(k, d)
    }
  }
  // Wins come first (as in the table), then the share of games won. Pairs level on both are ALL named: which of them was recorded first must never decide.
  const eligible = [...duos.values()].filter((d) => d.w + d.l >= 3 && d.w > d.l)
  const topW = Math.max(0, ...eligible.map((d) => d.w))
  const byWins = eligible.filter((d) => d.w === topW)
  const topShare = Math.max(0, ...byWins.map((d) => d.w / (d.w + d.l)))
  const best = byWins.filter((d) => Math.abs(d.w / (d.w + d.l) - topShare) < 1e-9)
  if (best.length && !teams) {
    const nameOfId = (id: string) => byId.get(id)?.name ?? '?'
    out.push({
      id: 'duo',
      emoji: '🤝',
      title: 'Dynamic Duo',
      winner: best.map((d) => d.ids.map(nameOfId).sort((x, y) => x.localeCompare(y)).join(' & ')).sort((x, y) => x.localeCompare(y)).join(' · '),
      detail: `${best[0].w}–${best[0].l} as partners`,
      who: [...new Set(best.flatMap((d) => d.ids.map(nameOfId)))],
      ...(best.length > 1 ? { tied: best.length } : {}),
    })
  }

  return out
}

/** The most awards ever shown. Awards beyond it are dropped in a fixed order (see AWARD_PRIORITY), never at random. */
export const MAX_AWARDS = 14

/**
 * Which award to keep first when there are more than MAX_AWARDS. A fixed list, so the same night always gives the same answer. The
 * lower down an award is, the sooner it is dropped. The headline awards are first; the extra ones are ordered so that the ones that
 * can name someone further down the table are not the first to go.
 */
export const AWARD_PRIORITY = [
  'iron', 'streak', 'duo', 'social', 'clutch', 'marathon',
  'giant', 'comeback', 'partner', 'fresh', 'never', 'steady', 'close', 'favourite', 'warrior', 'hotpair',
]

/** A player holds an award when their name is in it (a duo or a team lists both names). */
const holdersOf = (a: Award): string[] => a.who ?? []

/**
 * Keep at most MAX_AWARDS. When something has to go, go first the award whose holders already hold the most OTHER awards, so the list that
 * stays reaches as many different people as possible. Ties in that count are broken by AWARD_PRIORITY.
 */
export function spread(list: Award[]): Award[] {
  if (list.length <= MAX_AWARDS) return list
  const kept = [...list]
  const rank = (a: Award) => { const i = AWARD_PRIORITY.indexOf(a.id); return i < 0 ? AWARD_PRIORITY.length : i }
  while (kept.length > MAX_AWARDS) {
    const held = new Map<string, number>()
    for (const a of kept) for (const n of holdersOf(a)) held.set(n, (held.get(n) ?? 0) + 1)
    // how crowded an award's holders are: the most awards held by any one of them, besides this one
    const crowd = (a: Award) => Math.max(0, ...holdersOf(a).map((n) => (held.get(n) ?? 1) - 1))
    let drop = kept[0]
    for (const a of kept) {
      if (crowd(a) > crowd(drop) || (crowd(a) === crowd(drop) && rank(a) > rank(drop))) drop = a
    }
    kept.splice(kept.indexOf(drop), 1)
  }
  // keep the original reading order of the list
  return list.filter((a) => kept.includes(a))
}

const nm = (s: Session, id: string) => nameOf(s, id)
const names = (s: Session, h: Holders) => h.ids.map((id) => nm(s, id))

/**
 * Playful end-of-session superlatives. Only awards with real data behind them are returned, ties are named together instead of picking one
 * arbitrarily, and the extra awards look at things that do not depend on where someone finished, so people lower in the table are named too.
 * Every sentence is written to be kind: it says what someone DID (wins, games, minutes, partners), never a losing count.
 */
export function awards(s: Session): Award[] {
  const out = coreAwards(s)
  if (s.matches.length === 0) return out
  const teams = s.config.format === 'teams' && s.teams.length > 0
  if (teams) return spread(out) // the extra awards are about individual players; Fixed teams keep today's awards
  const field = standings(s).length
  const add = (id: string, emoji: string, title: string, h: Holders | null, detail: (h: Holders) => string) => {
    if (!h) return
    const g = shared(names(s, h), field, detail(h))
    if (g) out.push({ id, emoji, title, ...g })
  }
  const have = (id: string) => out.find((a) => a.id === id)
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

  add('comeback', '🚀', 'Comeback Kid', comeback(s), (h) => `won ${h.value} more games in the second half of the night than in the first`)
  add('giant', '🗡️', 'Giant Slayer', giantSlayer(s), (h) => `${h.value} ${h.value === 1 ? 'win' : 'wins'} over the leaders from the lower half of the table`)
  add('partner', '🧩', 'Perfect Partner', perfectPartner(s), (h) => `partners won ${h.value}% more often when playing together`)
  add('fresh', '⚡', 'Fresh Legs', freshLegs(s), (h) => (h.extra === undefined ? `joined late and won ${h.value} ${h.value === 1 ? 'game' : 'games'}` : `joined late and won ${h.value} of ${h.extra} games`))
  add('never', '🌟', 'Never Out of It', neverOutOfIt(s), () => 'turned a rough stretch around and finished with a win')
  add('steady', '🎯', 'In the Flow', steady(s), (h) => (h.value === 0 ? 'back on court every time, no sitting out between games' : `only ${h.value} ${h.value === 1 ? 'game' : 'games'} between their own games, on average`))
  add('close', '😮', 'Close Calls', closeCalls(s), (h) => `was in ${h.value} games decided by 2 points or fewer`)

  // Everyone's Favourite repeats Social Butterfly when it names the same people: skip it then.
  const fav = favourite(s)
  const soc = have('social')
  if (fav && !(soc && same(soc.who ?? [], names(s, fav)))) add('favourite', '🤗', "Everyone's Favourite", fav, (h) => `partnered ${h.value} different people`)

  // Court Warrior repeats Iron Player when it names the same people: skip it then.
  const war = courtWarrior(s)
  const iron = have('iron')
  if (war && !(iron && same(iron.who ?? [], names(s, war)))) add('warrior', '🛡️', 'Court Warrior', war, (h) => `${h.value} minutes on court`)

  // Hot Pair is a second duo: it must not be the pair Dynamic Duo already names.
  const duo = have('duo')
  const duoIds = (duo?.who ?? []).map((n) => s.players.find((p) => p.name === n)?.id).filter((x): x is string => !!x)
  const hp = hotPair(s, duoIds)
  if (hp) {
    const who = hp.ids.map((id) => nm(s, id))
    out.push({ id: 'hotpair', emoji: '🤜', title: 'Hot Pair', winner: who.join(' & '), who, detail: `${hp.wins} wins from ${hp.games} games together` })
  }
  return spread(out)
}

/** The awards each player or team holds, by name, for the standings tables. */
export function awardsByName(s: Session): Map<string, Award[]> {
  const map = new Map<string, Award[]>()
  for (const a of awards(s)) for (const n of a.who ?? []) map.set(n, [...(map.get(n) ?? []), a])
  return map
}

function partnersOf(s: Session, id: string): string[] {
  const out: string[] = []
  for (const m of distinctGames(s.matches)) {
    const mine = m.a.includes(id) ? m.a : m.b.includes(id) ? m.b : null
    if (mine) out.push(...mine.filter((x) => x !== id))
  }
  return out
}

function opponentsOf(s: Session, id: string): string[] {
  const out: string[] = []
  for (const m of distinctGames(s.matches)) {
    if (m.a.includes(id)) out.push(...m.b)
    else if (m.b.includes(id)) out.push(...m.a)
  }
  return out
}

/** "waited 8 min" for the waiting line. Nothing under a minute (it would flicker on every game), and hours past an hour. */
export function waitText(ms: number | null): string | null {
  if (ms === null) return null
  const m = Math.floor(ms / 60_000)
  if (m < 1) return null
  if (m < 60) return `waited ${m} min`
  return `waited ${Math.floor(m / 60)} h ${m % 60} min`
}

/** Who has waited longest among these units, and whether it is worth pointing out (a real gap, not a tie in the first minutes). */
export function longestWait(s: Session, groups: string[][], now = Date.now()): { index: number; ms: number } | null {
  let best: { index: number; ms: number } | null = null
  groups.forEach((ids, index) => {
    const ms = groupWaitMs(s, ids, now)
    if (ms !== null && (!best || ms > best.ms)) best = { index, ms }
  })
  const b = best as { index: number; ms: number } | null
  return b && b.ms >= 3 * 60_000 ? b : null // under 3 minutes nobody has really waited: no highlight
}

/** The numbers shown across the top of the big-screen Board: how the night is going, readable from across the gym. */
export interface BoardStats {
  games: number
  playing: number
  waiting: number
  /** Longest current wait in ms, only when it is a real wait (3+ minutes). */
  longestWaitMs: number | null
}

export function boardStats(s: Session, now = Date.now()): BoardStats {
  const waitingIds = s.players.filter((p) => p.status === 'active' && waitMs(s, p.id, now) !== null).map((p) => p.id)
  // Normally the courts are always full, so "playing" is everyone who is here (it has always been that number). With manual start courts sit empty while the host
  // decides, so "12 playing, 12 waiting" would be wrong: count the people really on a court.
  const playing = s.config.manualStart
    ? s.courts.reduce((n, c) => n + (c.match ? c.match.a.length + c.match.b.length : 0), 0)
    : s.players.filter((p) => p.status === 'active').length
  const longest = longestWait(s, waitingIds.map((id) => [id]), now)
  return { games: s.matches.length, playing, waiting: waitingIds.length, longestWaitMs: longest ? longest.ms : null }
}

/**
 * The "highlight" tiles (best duo, hot streak) that are NOT already said by an award. The awards list has Dynamic Duo and On Fire,
 * so showing both told the same thing twice on the results page and on the share pictures.
 */
export interface Highlight { key: 'duo' | 'streak'; label: string; value: string; sub: string }
export function highlightsNotInAwards(s: Session): Highlight[] {
  const sum = summarize(s)
  const have = new Set(awards(s).map((a) => a.id))
  const out: Highlight[] = []
  // When several pairs (or players) are level on top, name them all: which one was recorded first must never decide who gets the tile.
  if (sum.bestDuo && !have.has('duo')) {
    const duos = sum.bestDuos
    out.push({
      key: 'duo',
      label: duos.length > 1 ? 'Best duos' : 'Best duo',
      value: duos.map((d) => d.ids.map((id) => nameOf(s, id)).join(' & ')).join(', '),
      sub: `${sum.bestDuo.wins}–${sum.bestDuo.losses} together${duos.length > 1 ? ' (tied)' : ''}`,
    })
  }
  if (sum.hotStreak && !have.has('streak')) {
    const hot = sum.hotStreaks
    out.push({ key: 'streak', label: 'Hot streak', value: hot.map((r) => r.name).join(', '), sub: `${sum.hotStreak.longestStreak} in a row${hot.length > 1 ? ' (tied)' : ''}` })
  }
  return out
}
