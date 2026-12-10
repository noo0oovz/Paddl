import type { Format, Mode, Player, Session } from './types'
import { countMatches, gamesOf, medianGames, pairKey, type Counts } from './stats'
import { hash, isShuffly, lastPartners, seedOf, widePool, type SplitContext, type Unit } from './matchingShared'
import { fairParticipationGap, fairSplitCost } from './fairPlay'
import { skillGroupPenalty, skillSplitCost } from './skillBalanced'

export type { Unit } from './matchingShared'

function priOf(ps: Player[]): { pri: number; pAt: number } {
  const pri = ps.some((p) => p.prio === 'front') ? -1 : ps.some((p) => p.prio === 'back') ? 1 : 0
  return { pri, pAt: Math.max(0, ...ps.map((p) => p.prioAt ?? 0)) }
}

export interface Proposal {
  a: string[]
  b: string[]
}

/** Ratings are used by Skill balanced and by nothing else. Every place that may read a player's rating asks this one question. */
const ratingsInUse = (s: Session): boolean => s.config.mode === 'skill'

/**
 * A fingerprint of who can be picked: everyone active, with their priority overrides. A redraw is pinned together with this, so
 * if anyone joins, leaves, takes a break, comes back, or is moved with Play next or Send to back, the pin is void: the line it
 * was chosen from no longer exists. (Games finishing change who is FREE, not who is in the line, and are handled by the free check.)
 */
export function lineKey(s: Session): string {
  // Ratings are NOT part of the key. A rating change must never void a pin: the pin names WHO plays, and dropping it would send the draw
  // down the wide "redraw" path, which can pass over people who are owed a game. A rating change re-splits the pinned four instead.
  return s.players.filter((p) => p.status === 'active').map((p) => `${p.id}${p.prio ? ':' + p.prio : ''}`).sort().join(',')
}

export function unitsNeeded(f: Format): number {
  return f === 'doubles' ? 4 : 2
}

/** Players currently on a court or holding one (not available to the queue). */
export function busyIds(s: Session): Set<string> {
  const set = new Set<string>()
  for (const c of s.courts) {
    if (c.match) for (const id of [...c.match.a, ...c.match.b]) set.add(id)
    if (c.hold) for (const id of c.hold.ids) set.add(id)
  }
  return set
}

/** For each player: how many of the most recent finished games they played in a row (looking back at most `limit`). */
function runsOf(s: Session, limit: number): Map<string, number> {
  const out = new Map<string, number>()
  if (limit <= 0) return out
  const recent = [...s.matches].sort((a, b) => b.seq - a.seq)
  const alive = new Set(s.players.map((p) => p.id))
  for (const id of alive) {
    let n = 0
    for (const m of recent) {
      if (n >= limit) break
      if ([...m.a, ...m.b].includes(id)) n++
      else break
    }
    if (n) out.set(id, n)
  }
  return out
}

/** Games per game-slot a player has been active for: lower means they have played less for the time they have been here. */
function participationRate(s: Session, p: Player, counts: Counts): number {
  const slots = s.matches.filter((m) => p.intervals.some(([from, to]) => m.seq > from && (to === null || m.seq <= to))).length
  return slots === 0 ? 0 : gamesOf(p, counts) / slots
}

export function availableUnits(s: Session, exclude: Set<string>, counts: Counts): Unit[] {
  const limit = s.config.maxInRow ?? 0
  const runs = runsOf(s, limit)
  // Skill ratings are handed to the queue ONLY in Skill balanced. Every other mode gets level 0 here, so a strategy outside
  // skillBalanced.ts has no rating to read, even by accident.
  const rated = ratingsInUse(s)
  const median = medianGames(s, counts)
  const ok = (p: Player | undefined): p is Player => !!p && p.status === 'active' && !exclude.has(p.id)
  const byId = new Map(s.players.map((p) => [p.id, p]))
  if (s.config.format === 'teams') {
    const out: Unit[] = []
    for (const t of s.teams) {
      const ps = t.playerIds.map((id) => byId.get(id))
      if (!ps.every(ok)) continue
      const live = ps as Player[]
      out.push({
        ids: [...t.playerIds],
        games: Math.max(...live.map((p) => gamesOf(p, counts))),
        debt: median - Math.max(...live.map((p) => gamesOf(p, counts))),
        rate: Math.max(...live.map((p) => participationRate(s, p, counts))),
        run: Math.min(...live.map((p) => runs.get(p.id) ?? 0)),
        last: Math.max(...live.map((p) => p.lastPlayed)),
        level: rated ? live[0].level + live[1].level : 0,
        key: t.id,
        ...priOf(live),
      })
    }
    return out
  }
  return s.players
    .filter((p) => ok(p))
    .map((p) => ({ ids: [p.id], games: gamesOf(p, counts), debt: median - gamesOf(p, counts), rate: participationRate(s, p, counts), run: runs.get(p.id) ?? 0, last: p.lastPlayed, level: rated ? p.level : 0, key: p.id, ...priOf([p]) }))
}

/**
 * Back-to-back limit: among players on the SAME number of games, someone who has just played the limit in a row goes
 * behind someone who sat out the last game. It never reorders people with different games (fewest games always
 * first) and it only moves them down the line, so if there is nobody else a court is never left empty.
 */
function capGap(s: Session, x: Unit, y: Unit): number {
  const limit = s.config.maxInRow ?? 0
  if (limit <= 0) return 0
  return Number(x.run >= limit) - Number(y.run >= limit)
}

/** Queue order: winners-stay is first-come-first-served; the rest favour fewest games, then longest wait. */
export function sortUnits(s: Session, units: Unit[], mode: Mode): Unit[] {
  // Stable between games: if this changed whenever a game finished, the order of the line (and so the match shown
  // as "on deck") would reshuffle at the very moment it was supposed to start.
  const salt = `${s.config.mode === 'mystery' ? Math.floor(s.seq) : 0}:${s.remix ?? 0}`
  const tie = (x: Unit, y: Unit) => hash(x.key + salt) - hash(y.key + salt)
  return [...units].sort(
    (x, y) =>
      x.pri - y.pri ||
      (x.pri !== 0 ? x.pAt - y.pAt : 0) ||
      (mode === 'winners'
        ? x.last - y.last || x.games - y.games || tie(x, y)
        : y.debt - x.debt || capGap(s, x, y) || (mode === 'fair' ? fairParticipationGap(x, y) : x.last - y.last) || tie(x, y)),
  )
}

/** The waiting line, in the order players will be picked. */
export function waitingUnits(s: Session): Unit[] {
  const counts = countMatches(s.matches)
  return sortUnits(s, availableUnits(s, busyIds(s), counts), s.config.mode)
}

function combos<T>(arr: T[], k: number): T[][] {
  if (k === 0) return [[]]
  if (arr.length < k) return []
  const out: T[][] = []
  const rec = (start: number, cur: T[]) => {
    if (cur.length === k) { out.push([...cur]); return }
    for (let i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop() }
  }
  rec(0, [])
  return out
}

/** What a strategy may know about the draw: the mode and seeds, and who last partnered whom. Never a player. */
function contextOf(s: Session): SplitContext {
  return { mode: s.config.mode, seed: seedOf(s), remix: s.remix ?? 0, shuffly: isShuffly(s), prevPartner: lastPartners(s) }
}

/** Skill balanced balances ratings; every other mode uses Fair Play, which never sees a rating. */
function splitCost(s: Session, counts: Counts, A: Unit[], B: Unit[], ctx: SplitContext, withRepeat: boolean): number {
  return s.config.mode === 'skill' ? skillSplitCost(counts, A, B, s.config.format, ctx) : fairSplitCost(counts, A, B, s.config.format, ctx, withRepeat)
}

function splitsOf<T>(set: T[], format: Format): [T[], T[]][] {
  if (format === 'doubles') {
    return [
      [[set[0], set[1]], [set[2], set[3]]],
      [[set[0], set[2]], [set[1], set[3]]],
      [[set[0], set[3]], [set[1], set[2]]],
    ]
  }
  return [[[set[0]], [set[1]]]]
}

/** Pick the next full match from the available units, or null if there are not enough. */
export function proposeMatch(s: Session, exclude: Set<string>, counts = countMatches(s.matches)): Proposal | null {
  const need = unitsNeeded(s.config.format)
  const units = sortUnits(s, availableUnits(s, exclude, counts), s.config.mode)
  if (units.length < need) return null
  const ctx = contextOf(s)

  // The host asked for a redraw and was shown a match. Use exactly that, as long as every player in it is still free.
  // (Drawing again later, once the finishers are back in the pool, picked a different match and let people with more
  // games jump the line.) If anyone in it is no longer available, the pin is ignored and the normal rule applies.
  if (s.pinned) {
    // every PLAYER who is free (a fixed team is a unit of two players)
    const free = new Set(units.flatMap((u) => u.ids))
    const all = [...s.pinned.a, ...s.pinned.b]
    const sizeOk = s.pinned.a.length === s.pinned.b.length && all.length === (s.config.format === 'singles' ? 2 : 4)
    if (sizeOk && s.pinned.line === lineKey(s) && new Set(all).size === all.length && all.every((id) => free.has(id))) {
      if (ratingsInUse(s) && s.config.format === 'doubles') {
        // The four who play were chosen with the redraw, but their ratings may have changed since: split THESE four again, fairest first.
        const four = all.map((id) => units.find((u) => u.ids[0] === id)!)
        const best = splitsOf(four, 'doubles').map(([A, B]) => ({ A, B, cost: splitCost(s, counts, A, B, ctx, true) })).sort((x, y) => x.cost - y.cost)[0]
        return { a: best.A.flatMap((u) => u.ids), b: best.B.flatMap((u) => u.ids) }
      }
      return { a: [...s.pinned.a], b: [...s.pinned.b] }
    }
  }

  // Manual overrides: "play next" players are forced in, "sent to back" players only fill leftover spots.
  const front = units.filter((u) => u.pri < 0).slice(0, need)
  const normal = units.filter((u) => u.pri === 0)
  const back = units.filter((u) => u.pri > 0)
  const r = need - front.length
  let candidates: Unit[][]
  let rankOf = (_: Unit) => 0
  if (r === 0) {
    candidates = [front]
  } else if (s.config.mode === 'winners' || normal.length < r) {
    candidates = [[...front, ...[...normal, ...back].slice(0, r)]]
  } else {
    // Everyone owed more than the cut-off (a higher fairness debt) is guaranteed a spot; the rest is chosen among those equally owed.
    // Debt is the median minus games, the same for everyone in one draw, so this is the same line as ordering by games.
    const cutoff = normal[r - 1].debt
    const must = normal.filter((u) => u.debt > cutoff)
    let needed = r - must.length
    let forced: Unit[] = []
    let tied = normal.filter((u) => u.debt <= cutoff && (widePool(s) ? u.debt >= cutoff - 1 : u.debt === cutoff))
    // Manual start: the host sends each game, so a court that finished earlier is NOT waiting for its own four to come back. Everyone owed the same number of games
    // is a candidate, and the split cost (fewest repeated partners and opponents) decides, so a night with several courts really mixes the whole pool.
    if (!widePool(s) && !s.config.manualStart) {
      // The back-to-back limit is a rule here, not just a place in the line: among players on the same number of games, someone who has just played the limit in a row is not
      // drawn while enough others who sat out can fill the match. As only a place in the line (one point of rank) it lost to the split cost below (a repeated partner costs 10
      // to 40), so with the limit on a capped player still went back on ahead of a rested one in about a third of the games (11 players on 2 courts, limit 1: 699 of 1830
      // starts; now a handful). With too few others left, ALL of the others play and the capped ones fill the rest, so a court is never left idle.
      const limit = s.config.maxInRow ?? 0
      if (limit > 0) {
        const free = tied.filter((u) => u.run < limit)
        if (free.length >= needed) tied = free
        else if (free.length > 0) {
          forced = free
          needed -= free.length
          tied = tied.filter((u) => u.run >= limit)
        }
      }
      // Waiting longer beats variety. Among players on the same number of games, only those who have waited at least
      // as long as the last person who would get in are eligible, so someone who has just come off court can never
      // be picked ahead of someone who was already waiting (that is what made the "on deck" match change).
      const lastIn = tied[needed - 1]
      if (lastIn) {
        const kept = tied.filter((u) => u.last <= lastIn.last)
        // This is only a preference. The line is ordered by games, then the back-to-back limit, then wait, so it is not
        // always ordered by wait: with the limit on, someone who is capped can sort BEFORE someone who waited less, and a
        // deleted game can lower a wait. The filter could then drop people until fewer than `needed` were left, so no
        // match could be made and a court sat idle with four people waiting. Never let it leave too few.
        tied = kept.length >= needed ? kept : tied.slice(0, Math.max(needed, kept.length))
      }
    }
    tied = tied.slice(0, 9)
    rankOf = (u) => (widePool(s) ? 0 : tied.indexOf(u))
    candidates = combos(tied, needed).map((c) => [...front, ...must, ...forced, ...c])
  }

  // Step 1 chooses WHO plays; step 2 chooses how to split them. In Fair Play these never mix: a wish to avoid a repeated partner
  // is applied only inside the four already chosen, so it can never push a player who is owed a game out of the match.
  // (Skill balanced scores the group and the split together, as before.)
  const split = (set: Unit[], withRepeat: boolean) => {
    let top: { cost: number; a: Unit[]; b: Unit[] } | null = null
    for (const [A, B] of splitsOf(set, s.config.format)) {
      const cost = splitCost(s, counts, A, B, ctx, withRepeat)
      if (!top || cost < top.cost) top = { cost, a: A, b: B }
    }
    return top
  }
  let chosen: Unit[] | null = null
  let bestGroup = Infinity
  for (const set of candidates) {
    const rank = set.reduce((n, u) => n + Math.max(0, rankOf(u)), 0) + (s.config.mode === 'skill' ? skillGroupPenalty(set) : 0)
    const sp = split(set, s.config.mode === 'skill')
    if (!sp) continue
    if (rank + sp.cost < bestGroup) { bestGroup = rank + sp.cost; chosen = set }
  }
  if (!chosen) return null
  const final = split(chosen, true)
  if (!final) return null
  return { a: final.a.flatMap((u) => u.ids), b: final.b.flatMap((u) => u.ids) }
}

/** Winners stay: the next challengers (one team) for a holding side. */
export function proposeChallengers(s: Session, exclude: Set<string>, counts = countMatches(s.matches)): string[] | null {
  const units = sortUnits(s, availableUnits(s, exclude, counts), 'winners')
  if (s.config.format !== 'doubles') return units.length ? units[0].ids : null
  if (units.length < 2) return null
  const first = units[0]
  // Losers go to the back: the partner is picked for variety ONLY among players who have waited exactly as long as the second in line. Taking the
  // next three in line let someone who had just lost be chosen over players who had been waiting since before them.
  const second = units[1]
  const pool = units.slice(1, 4).filter((u) => u.last === second.last && u.pri === second.pri)
  let best = pool[0]
  let bestN = Infinity
  for (const u of pool) {
    const n = (counts.partner.get(pairKey(first.ids[0], u.ids[0])) ?? 0) + (isShuffly(s) ? hash(u.key + ':' + (s.remix ?? 0) + ':' + seedOf(s)) * 3 : 0)
    if (n < bestN) { bestN = n; best = u }
  }
  return [first.ids[0], best.ids[0]]
}

/**
 * Winners stay & split: the two winners go to opposite sides, and each is paired with one incoming player.
 * Returns the new teams, or null when fewer than two people are waiting. The challengers are the two who have waited
 * longest; between the two possible pairings the one with fewer repeated partnerships wins.
 */
export function splitWinners(s: Session, winners: string[], exclude: Set<string>, counts = countMatches(s.matches)): { a: string[]; b: string[] } | null {
  if (s.config.format !== 'doubles' || winners.length !== 2) return null
  const units = sortUnits(s, availableUnits(s, exclude, counts), 'winners')
  if (units.length < 2) return null
  const [c1, c2] = [units[0].ids[0], units[1].ids[0]]
  const [w1, w2] = winners
  const cost = (p: string, q: string) => counts.partner.get(pairKey(p, q)) ?? 0
  const straight = cost(w1, c1) + cost(w2, c2)
  const crossed = cost(w1, c2) + cost(w2, c1)
  return crossed < straight ? { a: [w1, c2], b: [w2, c1] } : { a: [w1, c1], b: [w2, c2] }
}

/** Order-independent fingerprint of a match-up, used to tell whether a remix actually changed anything. */
export function matchSig(a: string[], b: string[] | null): string {
  return [a, b ?? []].map((x) => [...x].sort().join('+')).sort().join('/')
}

export interface Preview {
  a: string[]
  b: string[] | null // null = challengers only (winners stay)
}

/** What the next few matches will look like once courts free up. */
export function previewQueue(s: Session, count: number): Preview[] {
  const counts = countMatches(s.matches)
  const excl = busyIds(s)
  const out: Preview[] = []
  while (out.length < count) {
    if (s.config.mode === 'winners') {
      const ch = proposeChallengers(s, excl, counts)
      if (!ch) break
      out.push({ a: ch, b: null })
      ch.forEach((id) => excl.add(id))
    } else {
      const m = proposeMatch(s, excl, counts)
      if (!m) break
      out.push(m)
      for (const id of [...m.a, ...m.b]) excl.add(id)
    }
  }
  return out
}
