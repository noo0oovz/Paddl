import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as S from './session'
import { availableUnits, busyIds, matchSig, previewQueue, waitingUnits } from './queue'
import { countMatches, gamesOf, playerStandings } from './stats'
import type { Format, Mode, Session } from './types'

/**
 * The two matching strategies.
 *
 *  FAIR PLAY (mode 'fair', and the non-skill modes winners / robin / mystery) never reads a skill rating (Player.level), a win, a loss or a score
 *  to choose players or to form teams. SKILL BALANCED (mode 'skill') is the only mode that reads Player.level. Both share the same fairness rules
 *  (fairness debt = median games minus own games, catch-up credit, waiting time) that decide WHO plays.
 *
 * Every expectation below is computed on its own (from the recorded matches or from the levels the test set), never by asking the code under test
 * to grade itself, and each scenario asserts its precondition (the ratings really differ, a different split really exists...) so it can fail.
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

type Fmt = Format
const FAIR_MODES: Mode[] = ['fair', 'winners', 'robin', 'mystery']
const NON_SKILL_MODES: Mode[] = ['fair', 'winners', 'robin', 'mystery']

// ---------- small helpers (independent of the engine's own queue code) ----------

const onCourtIds = (s: Session) => s.courts.flatMap((c) => (c.match ? [...c.match.a, ...c.match.b] : []))
const needOf = (f: Fmt) => (f === 'singles' ? 2 : 4)
const byId = (s: Session, id: string) => s.players.find((p) => p.id === id)!

/** Games a player has, counted straight from the recorded matches plus the catch-up credit. */
const gamesIndep = (s: Session, id: string) => byId(s, id).baseGames + s.matches.filter((m) => m.a.includes(id) || m.b.includes(id)).length
const playedIndep = (s: Session, id: string) => s.matches.filter((m) => m.a.includes(id) || m.b.includes(id)).length
const winsIndep = (s: Session, id: string) => s.matches.filter((m) => (m.winner === 'a' && m.a.includes(id)) || (m.winner === 'b' && m.b.includes(id))).length
/** Active players who are not on a court (and not holding one). */
const waitingIndep = (s: Session) => {
  const busy = new Set([...onCourtIds(s), ...s.courts.flatMap((c) => c.hold?.ids ?? [])])
  return s.players.filter((p) => p.status === 'active' && !busy.has(p.id)).map((p) => p.id)
}
const lowerMedian = (xs: number[]) => { const g = [...xs].sort((a, b) => a - b); return g.length ? g[Math.floor((g.length - 1) / 2)] : 0 }

/** The three ways to split four players into two doubles teams. */
const splits3 = <T,>(q: T[]): [T[], T[]][] => [[[q[0], q[1]], [q[2], q[3]]], [[q[0], q[2]], [q[1], q[3]]], [[q[0], q[3]], [q[1], q[2]]]]

function noDuplicates(s: Session, where: string) {
  const ids = onCourtIds(s)
  expect(new Set(ids).size, `${where}: a player is on two courts (or twice in a game)`).toBe(ids.length)
  for (const id of ids) {
    const p = s.players.find((x) => x.id === id)
    expect(p, `${where}: ${id} is on a court but is not a player`).toBeTruthy()
    expect(p!.status, `${where}: ${p!.name} is on a court but is ${p!.status}`).toBe('active')
  }
  for (const c of s.courts) {
    if (c.match) expect(c.match.a.length, `${where}: unequal sides`).toBe(c.match.b.length)
    for (const id of c.hold?.ids ?? []) expect(ids.includes(id), `${where}: ${id} holds ${c.name} and plays`).toBe(false)
  }
}

interface Mk { mode: Mode; format?: Fmt; courts: number; n: number; level?: (i: number) => number | undefined; cfg?: Partial<S.Result> & Record<string, unknown> }
function make(o: Mk): Session {
  const format = o.format ?? 'doubles'
  const config = { mode: o.mode, format, courts: o.courts, ...(o.cfg ?? {}) } as never
  if (format === 'teams') {
    const pairs = Array.from({ length: o.n }, (_, i) => [{ name: `A${i}`, level: o.level?.(2 * i) }, { name: `B${i}`, level: o.level?.(2 * i + 1) }] as [S.NewPlayer, S.NewPlayer])
    return S.createSession('t', config, [], pairs)
  }
  return S.createSession('t', config, Array.from({ length: o.n }, (_, i) => ({ name: `P${i + 1}`, level: o.level?.(i) })))
}

/** Finish games in turn across the live courts. */
function play(s: Session, games: number, result: (i: number) => 'a' | 'b' | null = () => 'a', each?: (s: Session, i: number) => void): Session {
  for (let i = 0; i < games; i++) {
    const live = s.courts.filter((c) => c.match)
    if (!live.length) break
    s = S.finishMatch(s, live[i % live.length].id, { winner: result(i), scoreA: null, scoreB: null })
    each?.(s, i)
  }
  return s
}

// ---------- 3: the scripted night ----------

interface NightCfg { mode: Mode; format: Fmt; courts: number; n: number; seed: number }

/** Everything an observer could see after one action: what is on every court, the next three matches, and the order of the line. */
const snap = (s: Session) => JSON.stringify({
  courts: s.courts.map((c) => [c.match ? [c.match.a, c.match.b] : null, c.hold ? c.hold.ids : null]),
  preview: previewQueue(s, 3),
  line: waitingUnits(s).map((u) => u.ids.join('+')),
  done: s.matches.length,
})

const EXTREMES = [1, 7, 2, 5.5, 3.5, 1, 7, 4.25]

/**
 * One scripted night. The script (which action, on which court, which result) is drawn from a generator seeded only by the night's seed,
 * so two runs differ ONLY in the ratings. `churn` also changes random players' ratings (to 1 or 7, ...) after every single action.
 */
function runNight(c: NightCfg, levelOf: (i: number) => number | undefined, churn: boolean): { log: string[]; levels: number[]; games: number } {
  const r = rng(c.seed * 977 + 1)
  const lv = rng(c.seed * 131 + 7)
  let s = make({ mode: c.mode, format: c.format, courts: c.courts, n: c.n, level: levelOf })
  const log = [snap(s)]
  for (let step = 0; step < 70; step++) {
    const x = r(), pick = r(), win = r()
    const live = s.courts.filter((k) => k.match)
    const who = s.players[Math.floor(pick * s.players.length)].id
    if (x < 0.55 && live.length) s = S.finishMatch(s, live[Math.floor(pick * live.length)].id, { winner: win < 0.45 ? 'a' : win < 0.9 ? 'b' : null, scoreA: null, scoreB: null })
    else if (x < 0.62) s = c.format === 'teams' ? S.addTeam(s, { name: `X${step}`, level: levelOf(100 + step) }, { name: `Y${step}` }) : S.addPlayer(s, `L${step}`, levelOf(100 + step))
    else if (x < 0.72) s = S.setStatus(s, who, byId(s, who).status === 'active' ? 'resting' : 'active')
    else if (x < 0.78) s = S.remixNext(s)
    else if (x < 0.83 && live.length) s = S.remixCourt(s, live[Math.floor(pick * live.length)].id)
    else if (x < 0.89) s = S.playNext(s, who)
    else if (x < 0.94) s = S.sendBack(s, who)
    else if (x < 0.97) s = S.swapOutOfNext(s, who)
    else if (live.length) s = S.pullOut(s, live[0].match!.a[0])
    // the rating churn always draws the same number of numbers, whatever else happens
    const a = lv(), b = lv()
    if (churn) s = S.setLevel(s, s.players[Math.floor(a * s.players.length)].id, EXTREMES[Math.floor(b * EXTREMES.length)])
    log.push(snap(s))
  }
  return { log, levels: s.players.map((p) => p.level), games: s.matches.length }
}

// ===========================================================================================================================================

describe('1. Fair Play works with no ratings at all', () => {
  const variants: [string, (i: number) => number | undefined][] = [
    ['players created without a level', () => undefined],
    ['every level is NaN (a rating that is simply missing)', () => NaN],
  ]
  for (const [label, level] of variants) {
    it(`${label}: 40 games in every Fair Play mode on 1 to 4 courts, doubles / singles / fixed teams, nobody twice on a court`, () => {
      let nights = 0
      for (const mode of FAIR_MODES) {
        for (const format of ['doubles', 'singles', 'teams'] as Fmt[]) {
          for (let courts = 1; courts <= 4; courts++) {
            const n = format === 'teams' ? courts * 2 + 2 : format === 'singles' ? courts * 2 + 3 : courts * 4 + 3
            let s = make({ mode, format, courts, n, level })
            // precondition: there really is no usable rating on any player
            for (const p of s.players) expect(label.startsWith('every') ? Number.isNaN(p.level) : p.level === 3.5, `${mode}/${format}: unexpected level ${p.level}`).toBe(true)
            const where = `${mode}/${format}/${courts} courts`
            noDuplicates(s, where)
            expect(() => { s = play(s, 40, (i) => (i % 3 ? 'a' : 'b'), (t, i) => noDuplicates(t, `${where} game ${i}`)) }, where).not.toThrow()
            expect(s.matches.length, `${where}: games played`).toBe(40)
            for (const m of s.matches) expect(new Set([...m.a, ...m.b]).size, `${where}: a player twice in one game`).toBe(m.a.length + m.b.length)
            nights++
          }
        }
      }
      expect(nights).toBe(FAIR_MODES.length * 3 * 4)
    })
  }

  it('missing ratings give exactly the same night as rated players (same matches, same line)', () => {
    const none = runNight({ mode: 'fair', format: 'doubles', courts: 2, n: 10, seed: 5 }, () => undefined, false)
    const nan = runNight({ mode: 'fair', format: 'doubles', courts: 2, n: 10, seed: 5 }, () => NaN, false)
    const rated = runNight({ mode: 'fair', format: 'doubles', courts: 2, n: 10, seed: 5 }, (i) => 2 + (i % 7) * 0.5, false)
    expect(none.games).toBeGreaterThan(10)
    expect(nan.log).toEqual(none.log)
    expect(rated.log).toEqual(none.log)
  })
})

describe('2. Fair Play works when every rating is identical', () => {
  for (const level of [2, 3.5, 5.5]) {
    for (const mode of ['fair', 'skill'] as Mode[]) {
      it(`${mode}: all ${level}-rated, 9 players on 2 courts, 36 games, nobody twice on court, games stay within one`, () => {
        let s = make({ mode, courts: 2, n: 9, level: () => level })
        expect(new Set(s.players.map((p) => p.level)).size, 'precondition: one single rating').toBe(1)
        s = play(s, 36, (i) => (i % 2 ? 'a' : 'b'), (t, i) => noDuplicates(t, `${mode} ${level} game ${i}`))
        const g = s.players.map((p) => playedIndep(s, p.id))
        expect(s.matches.length).toBe(36)
        expect(Math.max(...g) - Math.min(...g)).toBeLessThanOrEqual(1)
      })
    }
  }

  it('Fair Play with identical ratings is the same night as with wildly different ratings', () => {
    const c: NightCfg = { mode: 'fair', format: 'doubles', courts: 2, n: 11, seed: 9 }
    const same = runNight(c, () => 4, false)
    const spread = runNight(c, (i) => (i % 2 ? 1 : 7), false)
    expect(new Set(spread.levels).size, 'precondition: ratings do differ in the second night').toBeGreaterThan(1)
    expect(spread.log).toEqual(same.log)
  })
})

describe('3. Changing a rating never changes Fair Play', () => {
  const FORMATS: Fmt[] = ['doubles', 'singles']
  const nights: NightCfg[] = []
  for (const mode of NON_SKILL_MODES) for (const format of FORMATS) for (let courts = 1; courts <= 3; courts++) for (let k = 1; k <= 3; k++) {
    nights.push({ mode, format, courts, n: 5 + ((k + courts * 3) % 9), seed: k * 17 + courts })
  }
  for (let courts = 1; courts <= 3; courts++) for (let k = 1; k <= 2; k++) nights.push({ mode: 'fair', format: 'teams', courts, n: 4 + k + courts, seed: 200 + k * 7 + courts })

  it('has at least 25 scripted nights (single and multi court; doubles, singles and fixed teams)', () => {
    expect(nights.length).toBeGreaterThanOrEqual(25)
    expect(new Set(nights.map((n) => n.courts)).size).toBe(3)
  })

  const assignments: [string, (i: number) => number | undefined, boolean][] = [
    ['alternating 1 / 7 (clamped to the 2 to 5.5 scale), re-rated at random after every action', (i) => (i % 2 ? 1 : 7), true],
    ['distinct ratings in a random order, re-rated after every action', (i) => 2 + ((i * 7 + 3) % 8) * 0.5, true],
  ]
  for (const [label, level, churn] of assignments) {
    it(`every started match, the next three matches and the order of the line stay identical: ${label}`, () => {
      let compared = 0
      for (const c of nights) {
        const base = runNight(c, () => undefined, false)
        const rated = runNight(c, level, churn)
        const where = `${c.mode}/${c.format}/${c.courts} courts/${c.n} players/seed ${c.seed}`
        // preconditions: the night was real, and the ratings really did differ from the default night
        expect(base.games, `${where}: the night played games`).toBeGreaterThan(8)
        expect(rated.levels.some((v) => v !== 3.5), `${where}: ratings differ`).toBe(true)
        expect(new Set(rated.levels).size, `${where}: ratings are varied`).toBeGreaterThanOrEqual(2)
        expect(rated.log.length).toBe(base.log.length)
        for (let i = 0; i < base.log.length; i++) if (rated.log[i] !== base.log[i]) expect.fail(`${where}: step ${i} differs\n  default: ${base.log[i]}\n  rated:   ${rated.log[i]}`)
        compared++
      }
      expect(compared).toBe(nights.length)
    })
  }

  it('control: the same scripted nights in Skill balanced DO change when ratings change (so this comparison can fail)', () => {
    let differing = 0
    for (let courts = 1; courts <= 3; courts++) for (let k = 1; k <= 4; k++) {
      const c: NightCfg = { mode: 'skill', format: 'doubles', courts, n: 6 + k + courts, seed: k * 17 + courts }
      const a = runNight(c, () => 3.5, false)
      const b = runNight(c, (i) => (i % 2 ? 2 : 5.5), false)
      if (a.log.some((x, i) => x !== b.log[i])) differing++
    }
    expect(differing).toBeGreaterThanOrEqual(6)
  })

  it('setLevel to 1 or 7 on the waiting players leaves the line and the next match exactly as they were (Fair rotation, 12 players, 1 court)', () => {
    let s = make({ mode: 'fair', courts: 1, n: 12, level: () => 3.5 })
    s = play(s, 5)
    const before = snap(s)
    const line = waitingUnits(s).map((u) => u.ids[0])
    expect(line.length).toBeGreaterThanOrEqual(8)
    line.forEach((id, i) => { s = S.setLevel(s, id, i % 2 ? 1 : 7) })
    expect(s.players.filter((p) => p.level === 2).length, 'precondition: low extremes applied').toBeGreaterThan(2)
    expect(s.players.filter((p) => p.level === 5.5).length, 'precondition: high extremes applied').toBeGreaterThan(2)
    expect(snap(s)).toBe(before)
  })
})

describe('4. Fair Play does not use wins or losses', () => {
  const cases: { mode: Mode; format: Fmt; courts: number; n: number }[] = []
  for (const mode of ['fair', 'robin', 'mystery'] as Mode[]) for (const format of ['doubles', 'singles'] as Fmt[]) for (let courts = 1; courts <= 3; courts++) cases.push({ mode, format, courts, n: 7 + courts * 2 })

  const record = (c: (typeof cases)[number], result: (i: number) => 'a' | 'b' | null) => {
    let s = make({ ...c, level: (i) => 2 + (i % 7) * 0.5 })
    const log = [snap(s)]
    s = play(s, 40, result, (t) => log.push(snap(t)))
    return { s, log }
  }
  const nameOf = (s: Session, ids: string[]) => ids.map((id) => byId(s, id).name).join('+')

  for (const [label, other] of [['all b', (): 'a' | 'b' | null => 'b'], ['no winner recorded', (): 'a' | 'b' | null => null], ['alternating', (i: number): 'a' | 'b' | null => (i % 2 ? 'b' : 'a')]] as const) {
    it(`all-'a' nights and ${label} nights pick the same players and the same partners (every mode, 1 to 3 courts, doubles and singles)`, () => {
      for (const c of cases) {
        const x = record(c, () => 'a')
        const y = record(c, other)
        const where = `${c.mode}/${c.format}/${c.courts} courts`
        // preconditions: the results really were opposite, and the standings really did differ
        if (label === 'all b') {
          expect(x.s.matches.every((m) => m.winner === 'a') && y.s.matches.every((m) => m.winner === 'b'), `${where}: results opposite`).toBe(true)
        }
        expect(x.s.matches.map((m) => m.winner).join()).not.toBe(y.s.matches.map((m) => m.winner).join())
        expect(x.s.players.some((p) => winsIndep(x.s, p.id) !== winsIndep(y.s, p.id)), `${where}: someone's record differs`).toBe(true)
        // each player's wins, listed in a fixed order (by name), so a night that merely mirrors the other's totals still counts as different
        const winsByName = (t: Session) => Object.fromEntries(playerStandings(t).map((r) => [r.name, r.wins]))
        expect(JSON.stringify(Object.entries(winsByName(x.s)).sort())).not.toBe(JSON.stringify(Object.entries(winsByName(y.s)).sort()))
        // the matches, side by side
        expect(y.s.matches.length).toBe(x.s.matches.length)
        x.s.matches.forEach((m, i) => {
          expect(nameOf(y.s, y.s.matches[i].a), `${where} game ${i + 1} side a`).toBe(nameOf(x.s, m.a))
          expect(nameOf(y.s, y.s.matches[i].b), `${where} game ${i + 1} side b`).toBe(nameOf(x.s, m.b))
        })
        expect(y.log).toEqual(x.log)
      }
    })
  }

  it('control: Winners stay IS result-based by design (the holding side differs), so this comparison can tell results apart', () => {
    const run = (w: 'a' | 'b') => { let s = make({ mode: 'winners', courts: 1, n: 8 }); s = play(s, 6, () => w); return s.matches.map((m) => matchSig(m.a, m.b)) }
    expect(run('a').join('|')).not.toBe(run('b').join('|'))
  })
})

describe('5. Fair Play rotates partners', () => {
  /** Replays the finished games in order: nobody may partner the person they last partnered, whenever another split exists. */
  function checkRotation(s: Session, where: string) {
    const prev = new Map<string, string>()
    let withAlternative = 0
    for (const m of [...s.matches].sort((a, b) => a.seq - b.seq)) {
      const four = [...m.a, ...m.b]
      // precondition, worked out from the game history alone: there was a way to split these four that repeats nobody
      const repeats = (A: string[], B: string[]) => [A, B].filter((t) => prev.get(t[0]) === t[1]).length
      const options = splits3(four)
      const free = options.filter(([A, B]) => repeats(A, B) === 0)
      expect(free.length, `${where} game ${m.seq}: some split avoids repeats`).toBeGreaterThan(0)
      const hadRepeatOption = options.some(([A, B]) => repeats(A, B) > 0)
      if (hadRepeatOption) withAlternative++
      expect(repeats(m.a, m.b), `${where} game ${m.seq}: ${m.a.join('+')} v ${m.b.join('+')} repeats a partner`).toBe(0)
      for (const t of [m.a, m.b]) { prev.set(t[0], t[1]); prev.set(t[1], t[0]) }
    }
    return withAlternative
  }

  for (const n of [5, 8]) {
    it(`${n} players on 1 court: over 40 games nobody partners the person they partnered last time`, () => {
      let s = make({ mode: 'fair', courts: 1, n })
      s = play(s, 40, (i) => (i % 2 ? 'a' : 'b'))
      expect(s.matches.length).toBe(40)
      const alt = checkRotation(s, `${n} players`)
      // the rule was actually tested: in many games one of the splits WOULD have repeated a partner
      expect(alt).toBeGreaterThan(10)
      const g = s.players.map((p) => playedIndep(s, p.id))
      expect(Math.max(...g) - Math.min(...g), 'rotation did not cost anyone a game').toBeLessThanOrEqual(1)
    })
  }

  it('with different results and different ratings the rotation still holds (6 players on 1 court)', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = rng(seed)
      let s = make({ mode: 'fair', courts: 1, n: 6, level: (i) => 2 + (i % 4) })
      s = play(s, 40, () => (r() < 0.5 ? 'a' : 'b'))
      checkRotation(s, `seed ${seed}`)
    }
  })
})

describe('6. Skill balanced still uses ratings', () => {
  const sumOf = (s: Session, ids: string[]) => ids.reduce((n, id) => n + byId(s, id).level, 0)
  const perms = <T,>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])))
  const startSide = (s: Session) => { const m = s.courts[0].match!; return { a: m.a, b: m.b } }

  it('levels [5, 5, 2, 2] in every seating order: each side is one strong and one weak player', () => {
    const orders = new Set(perms([5, 5, 2, 2]).map((p) => p.join()))
    expect(orders.size).toBe(6)
    for (const o of orders) {
      const lv = o.split(',').map(Number)
      const s = make({ mode: 'skill', courts: 1, n: 4, level: (i) => lv[i] })
      const { a, b } = startSide(s)
      const best = Math.min(...splits3([0, 1, 2, 3]).map(([A, B]) => Math.abs(A.reduce((n, i) => n + lv[i], 0) - B.reduce((n, i) => n + lv[i], 0))))
      expect(best, 'precondition: a perfectly even split exists').toBe(0)
      expect(Math.abs(sumOf(s, a) - sumOf(s, b)), `order ${o}`).toBe(best)
      expect([a, b].map((side) => side.map((id) => byId(s, id).level).sort().join())).toEqual(['2,5', '2,5'])
    }
  })

  it('levels [5, 4, 3, 2] in every seating order: strongest plays with weakest, and the sums differ by the minimum possible', () => {
    let n = 0
    for (const lv of perms([5, 4, 3, 2])) {
      const s = make({ mode: 'skill', courts: 1, n: 4, level: (i) => lv[i] })
      const { a, b } = startSide(s)
      const best = Math.min(...splits3([0, 1, 2, 3]).map(([A, B]) => Math.abs(A.reduce((x, i) => x + lv[i], 0) - B.reduce((x, i) => x + lv[i], 0))))
      // the other two splits really are worse (5+4 v 3+2 = 4, 5+3 v 4+2 = 2)
      const worse = splits3([0, 1, 2, 3]).map(([A, B]) => Math.abs(A.reduce((x, i) => x + lv[i], 0) - B.reduce((x, i) => x + lv[i], 0))).filter((d) => d > best)
      expect(worse.length, 'precondition: two worse splits exist').toBe(2)
      expect(Math.abs(sumOf(s, a) - sumOf(s, b)), `order ${lv.join()}`).toBe(best)
      const strong = [a, b].find((side) => side.some((id) => byId(s, id).level === 5))!
      expect(strong.some((id) => byId(s, id).level === 2), `order ${lv.join()}: 5 partners 2`).toBe(true)
      n++
    }
    expect(n).toBe(24)
  })

  it('random ratings: the first match from 4 players, and from 8 players, has the smallest possible difference between the two teams', () => {
    const r = rng(77)
    for (let t = 0; t < 60; t++) {
      const lv = Array.from({ length: 8 }, () => 2 + Math.floor(r() * 8) * 0.5)
      const s = make({ mode: 'skill', courts: 1, n: t % 2 ? 8 : 4, level: (i) => lv[i] })
      const m = s.courts[0].match!
      const four = [...m.a, ...m.b]
      const lvl = (id: string) => byId(s, id).level
      const diffs = splits3(four).map(([A, B]) => Math.abs(A.reduce((x, id) => x + lvl(id), 0) - B.reduce((x, id) => x + lvl(id), 0)))
      expect(Math.abs(sumOf(s, m.a) - sumOf(s, m.b)), `trial ${t} levels ${lv.join()}`).toBe(Math.min(...diffs))
    }
  })

  it('changing a rating CAN change the teams in Skill balanced, but never in Fair rotation', () => {
    // the same four players; the two strong ones sit in different places each time, so the "forbidden" pairing is different each time
    const arrangements = [[5, 5, 2, 2], [5, 2, 5, 2], [5, 2, 2, 5]]
    const sigs = (mode: Mode) => arrangements.map((lv) => { const s = make({ mode, courts: 1, n: 4, level: (i) => lv[i] }); const m = s.courts[0].match!; return matchSig(m.a, m.b) })
    const skill = sigs('skill')
    expect(new Set(skill).size, 'Skill balanced: three different seatings give at least two different draws').toBeGreaterThanOrEqual(2)
    arrangements.forEach((lv, i) => {
      // in each arrangement the strong pair is never together
      const strong = [0, 1, 2, 3].filter((k) => lv[k] === 5).map((k) => `p${k + 1}`).sort().join('+')
      expect(skill[i].split('/').includes(strong), `arrangement ${lv.join()} must not pair the two strongest`).toBe(false)
    })
    expect(new Set(sigs('fair')).size, 'Fair rotation: the draw is the same whatever the ratings').toBe(1)
  })

  it('re-rating the waiting players changes who partners whom in the NEXT match (Skill balanced), live', () => {
    let s = make({ mode: 'skill', courts: 1, n: 8, level: () => 3.5 })
    const next = () => previewQueue(s, 1)[0]
    const four = [...next().a, ...next().b ?? []]
    const seen = new Set<string>()
    for (const lv of [[5, 5, 2, 2], [5, 2, 5, 2], [5, 2, 2, 5]]) {
      four.forEach((id, i) => { s = S.setLevel(s, id, lv[i]) })
      const m = next()
      // the same four are still the next match (nobody else is owed more), only the teams move
      expect([...m.a, ...m.b!].sort().join(), 'same four players').toBe([...four].sort().join())
      const sum = (ids: string[]) => ids.reduce((n, id) => n + byId(s, id).level, 0)
      expect(sum(m.a), `levels ${lv.join()}`).toBe(sum(m.b!))
      seen.add(matchSig(m.a, m.b))
    }
    expect(seen.size).toBeGreaterThanOrEqual(2)
  })
})

describe('7. Both strategies work on 1, 2, 3 and 4 courts', () => {
  for (const mode of ['fair', 'skill', 'robin', 'mystery'] as Mode[]) {
    for (const format of ['doubles', 'singles'] as Fmt[]) {
      it(`${mode} / ${format}: every court is filled, nobody is on two courts, and stays that way for 24 games`, () => {
        for (let courts = 1; courts <= 4; courts++) {
          const need = needOf(format)
          const n = courts * need + 2
          let s = make({ mode, format, courts, n, level: (i) => 2 + (i % 7) * 0.5 })
          expect(s.courts.length).toBe(courts)
          const check = (t: Session, where: string) => {
            noDuplicates(t, where)
            expect(t.courts.every((c) => c.match), `${where}: a court is idle with ${waitingIndep(t).length} waiting`).toBe(true)
            expect(onCourtIds(t).length, `${where}: players on courts`).toBe(courts * need)
            expect(waitingIndep(t).length).toBe(2)
          }
          check(s, `${mode}/${format}/${courts} courts start`)
          s = play(s, 24, (i) => (i % 2 ? 'a' : 'b'), (t, i) => check(t, `${mode}/${format}/${courts} courts game ${i}`))
          expect(s.matches.length).toBe(24)
        }
      })
    }
  }

  it('adding and removing courts with setCourts keeps both modes filled and duplicate-free', () => {
    for (const mode of ['fair', 'skill'] as Mode[]) {
      let s = make({ mode, courts: 1, n: 17 })
      for (const k of [3, 4, 2, 4, 1]) {
        s = S.setCourts(s, k)
        noDuplicates(s, `${mode} ${k} courts`)
        expect(s.courts.length).toBe(k)
        expect(s.courts.every((c) => c.match), `${mode} ${k} courts: all filled (17 players)`).toBe(true)
        s = play(s, 3)
        noDuplicates(s, `${mode} ${k} courts after games`)
      }
    }
  })
})

describe('8. Both modes keep fairness debt and latecomer catch-up', () => {
  const modes: Mode[] = ['fair', 'skill']

  it('someone who joins late starts at the median games and is not put ahead of players who are owed more games', () => {
    for (const mode of modes) {
      let hadOwed = 0
      for (let seed = 1; seed <= 30; seed++) {
        const r = rng(seed * 101)
        // Four players rest from the start while the others play. The host switches the catch-up off while the four come back (so they
        // return with 0 games, owed far more than the rest) and switches it on again before the latecomer arrives.
        let s = make({ mode, courts: 1, n: 12 + (seed % 3), level: (i) => 2 + ((i + seed) % 7) * 0.5 })
        const away = s.players.slice(0, 4).map((p) => p.id)
        for (const id of away) s = S.setStatus(s, id, 'resting')
        s = play(s, 6 + (seed % 5), () => (r() < 0.5 ? 'a' : 'b'))
        s = S.setConfig(s, { lateJoinMedian: false })
        for (const id of away) s = S.setStatus(s, id, 'active')
        s = S.setConfig(s, { lateJoinMedian: true })
        expect(away.every((id) => gamesIndep(s, id) === 0), 'precondition: the four are back with no games').toBe(true)
        // the median of the others, worked out from the recorded games
        const others = s.players.filter((p) => p.status === 'active').map((p) => gamesIndep(s, p.id))
        const median = lowerMedian(others)
        s = S.addPlayer(s, 'Late', 3.5)
        const late = s.players.find((p) => p.name === 'Late')!
        expect(median, `${mode} seed ${seed}: precondition: a real median`).toBeGreaterThan(0)
        expect(late.baseGames, `${mode} seed ${seed}: catch-up credit`).toBe(median)
        expect(gamesIndep(s, late.id), `${mode} seed ${seed}: starts level with the median`).toBe(median)
        expect(playedIndep(s, late.id), 'has not actually played').toBe(0)
        // the line, read back: games never go down along it, so nobody with more games is ahead of someone owed more
        const line = waitingIndep(s)
        const order = waitingUnits(s).flatMap((u) => u.ids)
        expect(new Set(order)).toEqual(new Set(line))
        const gs = order.map((id) => gamesIndep(s, id))
        for (let i = 1; i < gs.length; i++) expect(gs[i], `${mode} seed ${seed}: line ${gs.join()}`).toBeGreaterThanOrEqual(gs[i - 1])
        const inLine = order.includes(late.id)
        const owed = order.filter((id) => id !== late.id && gamesIndep(s, id) < median)
        if (inLine && owed.length) {
          hadOwed++
          for (const id of owed) expect(order.indexOf(id), `${mode} seed ${seed}: ${byId(s, id).name} (${gamesIndep(s, id)} games) is owed more than Late (${median})`).toBeLessThan(order.indexOf(late.id))
        }
      }
      expect(hadOwed, `${mode}: the scenario had a waiting player owed more than the latecomer`).toBeGreaterThanOrEqual(5)
    }
  })

  it('control: with the catch-up switched off the latecomer (0 games) jumps the whole line', () => {
    for (const mode of modes) {
      let s = make({ mode, courts: 2, n: 10, cfg: { lateJoinMedian: false } })
      s = play(s, 12)
      s = S.addPlayer(s, 'Late', 3.5)
      const late = s.players.find((p) => p.name === 'Late')!
      expect(late.baseGames).toBe(0)
      expect(playedIndep(s, late.id)).toBe(0)
      const median = lowerMedian(s.players.filter((p) => p.id !== late.id).map((p) => gamesIndep(s, p.id)))
      expect(median, 'precondition: everyone else has played').toBeGreaterThan(0)
      expect(waitingUnits(s)[0].ids[0], mode).toBe(late.id)
    }
  })

  for (const format of ['doubles', 'singles'] as Fmt[]) {
    it(`${format}: over random nights the next match always holds everyone owed a game, and nobody who has played more than the cut-off (both modes)`, () => {
      for (const mode of modes) {
        for (let seed = 1; seed <= 25; seed++) {
          const r = rng(seed * 4099 + (format === 'singles' ? 1 : 0))
          const need = needOf(format)
          const courts = 1 + Math.floor(r() * 3)
          let s = make({ mode, format, courts, n: courts * need + need + Math.floor(r() * 5), level: (i) => 2 + ((i * 3 + seed) % 8) * 0.5, cfg: { maxInRow: r() < 0.4 ? 2 : 0 } })
          let checked = 0
          for (let step = 0; step < 90; step++) {
            const x = r()
            const live = s.courts.filter((c) => c.match)
            if (x < 0.62 && live.length) s = S.finishMatch(s, live[Math.floor(r() * live.length)].id, { winner: r() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null })
            else if (x < 0.72) s = S.addPlayer(s, `L${step}`, 2 + Math.floor(r() * 8) * 0.5)
            else if (x < 0.86) { const p = s.players[Math.floor(r() * s.players.length)]; s = S.setStatus(s, p.id, p.status === 'active' ? 'resting' : 'active') }
            const wait = waitingIndep(s)
            const next = previewQueue(s, 1)[0]
            if (wait.length < need) { expect(next, 'not enough waiting for a match').toBeUndefined(); continue }
            const where = `${mode}/${format} seed ${seed} step ${step}`
            const ids = [...next.a, ...(next.b ?? [])]
            const g = wait.map((id) => gamesIndep(s, id)).sort((a, b) => a - b)
            const cutoff = g[need - 1]
            expect(ids.length, where).toBe(need)
            for (const id of ids) expect(wait.includes(id), `${where}: ${id} is not waiting`).toBe(true)
            for (const id of wait) if (gamesIndep(s, id) < cutoff) expect(ids.includes(id), `${where}: ${byId(s, id).name} has ${gamesIndep(s, id)} games (< ${cutoff}) but is not in the next match`).toBe(true)
            for (const id of ids) expect(gamesIndep(s, id), `${where}: someone with more than ${cutoff} games is in the next match`).toBeLessThanOrEqual(cutoff)
            expect(Math.min(...ids.map((id) => gamesIndep(s, id))), `${where}: the person with the fewest games is in the match`).toBe(g[0])
            // the line itself never puts more games ahead of fewer
            const order = waitingUnits(s).flatMap((u) => u.ids).map((id) => gamesIndep(s, id))
            for (let i = 1; i < order.length; i++) expect(order[i], `${where}: line ${order.join()}`).toBeGreaterThanOrEqual(order[i - 1])
            checked++
          }
          expect(checked, `${mode}/${format} seed ${seed}: the night checked something`).toBeGreaterThan(5)
        }
      }
    })
  }

  it('the engine own counts agree with the independent ones (so the checks above measure the real thing)', () => {
    let s = make({ mode: 'fair', courts: 2, n: 9 })
    s = play(s, 12)
    s = S.addPlayer(s, 'Late')
    const counts = countMatches(s.matches)
    for (const p of s.players) expect(gamesOf(p, counts)).toBe(gamesIndep(s, p.id))
  })
})

describe('9. Both modes prevent duplicate assignment', () => {
  for (const mode of ['fair', 'skill', 'robin', 'mystery', 'winners'] as Mode[]) {
    for (const format of ['doubles', 'singles'] as Fmt[]) {
      it(`${mode} / ${format}: 25 random nights of 70 host actions, never a duplicate`, () => {
        for (let seed = 1; seed <= 25; seed++) {
          const r = rng(seed * 6007 + mode.length * 31 + format.length)
          let s = make({ mode, format, courts: 1 + Math.floor(r() * 4), n: 4 + Math.floor(r() * 12), level: (i) => 2 + (i % 8) * 0.5, cfg: { maxInRow: r() < 0.3 ? 2 : 0, breakReturn: r() < 0.3 ? 'back' : 'keep' } })
          const verify = (where: string) => {
            noDuplicates(s, where)
            const line = waitingUnits(s).flatMap((u) => u.ids)
            expect(new Set(line).size, `${where}: duplicate in the waiting line`).toBe(line.length)
            const busy = new Set(onCourtIds(s))
            for (const id of line) {
              expect(busy.has(id), `${where}: ${id} waits AND plays`).toBe(false)
              expect(byId(s, id).status, `${where}: non-active player waiting`).toBe('active')
            }
            // the preview never reuses a player, a player on a court, or a non-active player
            const seen = new Set<string>(busyIds(s))
            for (const m of previewQueue(s, 4)) for (const id of [...m.a, ...(m.b ?? [])]) {
              expect(seen.has(id), `${where}: preview reuses ${id}`).toBe(false)
              seen.add(id)
              expect(byId(s, id).status, `${where}: preview names a non-active player`).toBe('active')
            }
          }
          verify(`${mode}/${format} seed ${seed} start`)
          for (let step = 0; step < 70; step++) {
            const x = r()
            const live = s.courts.filter((c) => c.match)
            const w = waitingUnits(s)
            const pickP = () => s.players[Math.floor(r() * s.players.length)]
            if (x < 0.42 && live.length) s = S.finishMatch(s, live[Math.floor(r() * live.length)].id, { winner: r() < 0.1 ? null : r() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null })
            else if (x < 0.48) s = S.addPlayer(s, `L${step}`, 2 + Math.floor(r() * 8) * 0.5)
            else if (x < 0.57) { const p = pickP(); s = S.setStatus(s, p.id, p.status === 'active' ? (r() < 0.8 ? 'resting' : 'left') : 'active') }
            else if (x < 0.62) s = S.addCourt(s)
            else if (x < 0.66 && s.courts.length > 1) s = S.removeCourt(s, s.courts[Math.floor(r() * s.courts.length)].id)
            else if (x < 0.71) s = S.remixNext(s)
            else if (x < 0.75 && live.length) s = S.remixCourt(s, live[Math.floor(r() * live.length)].id)
            else if (x < 0.80 && w.length) s = S.playNext(s, w[Math.floor(r() * w.length)].ids[0])
            else if (x < 0.85 && w.length) s = S.sendBack(s, w[Math.floor(r() * w.length)].ids[0])
            else if (x < 0.89 && w.length) s = S.swapOutOfNext(s, w[0].ids[0])
            else if (x < 0.94 && live.length && w.length) s = S.substitute(s, live[0].id, live[0].match!.a[0], w[Math.floor(r() * w.length)].ids[0])
            else if (x < 0.97 && live.length) s = S.pullOut(s, live[Math.floor(r() * live.length)].match!.b[0])
            else if (live.length) s = S.cancelMatch(s, live[Math.floor(r() * live.length)].id)
            verify(`${mode}/${format} seed ${seed} step ${step}`)
          }
        }
      })
    }
  }

  it('substituting a player who is already on another court, or resting, is refused (nothing changes)', () => {
    for (const mode of ['fair', 'skill'] as Mode[]) {
      let s = make({ mode, courts: 2, n: 10 })
      const [c1, c2] = s.courts
      const onOther = c2.match!.a[0]
      const same = S.substitute(s, c1.id, c1.match!.a[0], onOther)
      expect(onCourtIds(same).sort()).toEqual(onCourtIds(s).sort())
      noDuplicates(same, `${mode} substitute onto two courts`)
      const rest = waitingIndep(s)[0]
      s = S.setStatus(s, rest, 'resting')
      const after = S.substitute(s, c1.id, c1.match!.a[0], rest)
      expect(onCourtIds(after).includes(rest), `${mode}: a resting player cannot be put on a court`).toBe(false)
    }
  })
})

describe('10. Organizer controls still work in both modes', () => {
  for (const mode of ['fair', 'skill'] as Mode[]) {
    // equal ratings: in Skill balanced a rating gap fixes the teams, so a remix could (correctly) have nothing else to offer
    const fresh = (n = 10) => make({ mode, courts: 1, n, level: () => 3.5 })
    const next = (s: Session) => previewQueue(s, 1)[0]
    const nextIds = (s: Session) => { const m = next(s); return [...m.a, ...(m.b ?? [])] }

    describe(`${mode}`, () => {
      it('playNext forces a waiting player into the next match, and they are on court when it starts', () => {
        let s = play(fresh(), 3)
        const line = waitingUnits(s).map((u) => u.ids[0])
        const last = line[line.length - 1]
        expect(nextIds(s).includes(last), 'precondition: the last in line is not in the next match').toBe(false)
        s = S.playNext(s, last)
        expect(nextIds(s).includes(last)).toBe(true)
        expect(byId(s, last).prio).toBe('front')
        s = S.finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
        expect(onCourtIds(s).includes(last), 'on court when the next game starts').toBe(true)
        expect(byId(s, last).prio, 'one-time: cleared once drawn').toBeUndefined()
        noDuplicates(s, 'after playNext')
      })

      it('sendBack keeps a player out of the next match while others are available, and out of the game that starts', () => {
        let s = play(fresh(), 3)
        const first = waitingUnits(s)[0].ids[0]
        expect(nextIds(s).includes(first), 'precondition: first in line is in the next match').toBe(true)
        expect(waitingIndep(s).length, 'precondition: spare players').toBeGreaterThan(4)
        s = S.sendBack(s, first)
        expect(nextIds(s).includes(first)).toBe(false)
        expect(nextIds(s).length).toBe(4)
        s = S.finishMatch(s, s.courts[0].id, { winner: 'b', scoreA: null, scoreB: null })
        expect(onCourtIds(s).includes(first), 'not on court in the game that starts').toBe(false)
        noDuplicates(s, 'after sendBack')
      })

      it('swapOutOfNext replaces a player in the next match with the next in line; with nobody to bring in it does nothing', () => {
        const s0 = play(fresh(), 3)
        const before = nextIds(s0)
        const out = before[0]
        expect(waitingIndep(s0).length, 'precondition: more than four waiting').toBeGreaterThan(4)
        const s1 = S.swapOutOfNext(s0, out)
        const after = nextIds(s1)
        expect(after.includes(out)).toBe(false)
        expect(after.length).toBe(4)
        expect(new Set(after).size).toBe(4)
        expect(after.filter((id) => !before.includes(id)).length, 'exactly one newcomer').toBe(1)
        noDuplicates(s1, 'after swapOutOfNext')
        // nobody extra: exactly four waiting
        const tight = make({ mode, courts: 1, n: 8 })
        expect(waitingIndep(tight).length).toBe(4)
        expect(S.swapOutOfNext(tight, waitingIndep(tight)[0])).toBe(tight)
      })

      it('remixNext changes the draw of the next match and clears manual overrides', () => {
        let changed = 0
        for (const n of [9, 10, 11, 12, 13, 14]) {
          let s = play(fresh(n), 2)
          const before = matchSig(next(s).a, next(s).b)
          const first = waitingUnits(s)[0].ids[0]
          s = S.sendBack(s, first)
          expect(s.players.some((p) => p.prio), 'precondition: an override is set').toBe(true)
          const sBack = matchSig(next(s).a, next(s).b)
          const r = S.remixNext(s)
          expect(r.players.some((p) => p.prio), `n=${n}: overrides cleared`).toBe(false)
          if (matchSig(next(r).a, next(r).b) !== before && matchSig(next(r).a, next(r).b) !== sBack) changed++
          noDuplicates(r, `remix n=${n}`)
        }
        expect(changed, 'the draw really changed').toBeGreaterThanOrEqual(4)
      })

      it('remixNext shows a different match than before in at least most cases, and that match is what starts', () => {
        let diff = 0
        for (let seed = 0; seed < 8; seed++) {
          let s = make({ mode, courts: 1, n: 12 + (seed % 3), level: (i) => 2 + ((i + seed) % 8) * 0.5 })
          s = play(s, seed % 4)
          const before = matchSig(next(s).a, next(s).b)
          const r = S.remixNext(s)
          const shown = matchSig(next(r).a, next(r).b)
          if (shown !== before) diff++
          const done = S.finishMatch(r, r.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
          const m = done.courts[0].match!
          expect(matchSig(m.a, m.b), `seed ${seed}: the remixed match is the one that starts`).toBe(shown)
        }
        expect(diff).toBeGreaterThanOrEqual(6)
      })

      it('pullOut takes a player off a live court and the next in line takes their place', () => {
        const s0 = play(fresh(), 2)
        const court = s0.courts[0]
        const out = court.match!.a[0]
        const firstWaiting = waitingUnits(s0)[0].ids[0]
        const s1 = S.pullOut(s0, out)
        const m = s1.courts[0].match!
        expect([...m.a, ...m.b].includes(out)).toBe(false)
        expect([...m.a, ...m.b].includes(firstWaiting), 'next in line steps in').toBe(true)
        expect(m.a.length + m.b.length).toBe(4)
        // everyone else on the court stays put, the substitute takes the exact seat
        expect([...m.a, ...m.b].filter((id) => ![...court.match!.a, ...court.match!.b].includes(id))).toEqual([firstWaiting])
        expect(waitingIndep(s1).includes(out), 'the pulled player is back in the line').toBe(true)
        noDuplicates(s1, 'after pullOut')
      })

      it('substitute puts the chosen waiting player in the chosen seat', () => {
        const s0 = play(fresh(), 2)
        const court = s0.courts[0]
        const out = court.match!.b[1]
        const chosen = waitingUnits(s0).map((u) => u.ids[0]).pop()!
        const s1 = S.substitute(s0, court.id, out, chosen)
        const m = s1.courts[0].match!
        expect(m.b[1], 'same seat').toBe(chosen)
        expect(m.a).toEqual(court.match!.a)
        expect(onCourtIds(s1).includes(out)).toBe(false)
        expect(waitingIndep(s1).includes(out)).toBe(true)
        noDuplicates(s1, 'after substitute')
      })

      it('resting, returning, late joiners and extra courts keep working', () => {
        let s = fresh(11)
        const resting = s.courts[0].match!.a[0]
        s = S.setStatus(s, resting, 'resting')
        expect(onCourtIds(s).includes(resting), 'a player who rests leaves the court').toBe(false)
        expect(onCourtIds(s).length, 'the court was refilled').toBe(4)
        s = S.addPlayer(s, 'Late', 4)
        s = S.addCourt(s)
        expect(s.courts.length).toBe(2)
        expect(s.courts.every((c) => c.match)).toBe(true)
        s = S.setStatus(s, resting, 'active')
        s = play(s, 10)
        noDuplicates(s, 'after the mix of controls')
        expect(s.matches.length).toBe(10)
      })
    })
  }

  it('the controls also work in the other Fair Play modes (robin, mystery): playNext and sendBack', () => {
    for (const mode of ['robin', 'mystery'] as Mode[]) {
      let s = make({ mode, courts: 1, n: 10 })
      s = play(s, 2)
      const nextIds = (t: Session) => { const m = previewQueue(t, 1)[0]; return [...m.a, ...(m.b ?? [])] }
      const last = waitingUnits(s).map((u) => u.ids[0]).pop()!
      expect(nextIds(s).includes(last)).toBe(false)
      expect(nextIds(S.playNext(s, last)).includes(last), `${mode} playNext`).toBe(true)
      const first = nextIds(s)[0]
      expect(nextIds(S.sendBack(s, first)).includes(first), `${mode} sendBack`).toBe(false)
    }
  })
})

describe('11. Fair Play code cannot see ratings (structural)', () => {
  const dir = new URL('./', import.meta.url)
  const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const code = (file: string) => strip(readFileSync(new URL(file, dir), 'utf8'))

  it('fairPlay.ts, without comments, never mentions level, rating, wins, losses or winner', () => {
    const src = code('fairPlay.ts')
    expect(src.length, 'precondition: the file was read').toBeGreaterThan(500)
    expect(src).toContain('fairSplitCost')
    // the only place the word "winner" can appear is the Winners-stay MODE name in the weights table (`winners: {...}`)
    const withoutModeName = src.replace(/\bwinners\s*:/g, '')
    for (const word of ['level', 'rating', 'wins', 'losses', 'winner', 'score']) {
      expect(withoutModeName.toLowerCase().includes(word), `fairPlay.ts code mentions "${word}"`).toBe(false)
    }
    // and it imports nothing that could hand it a player or a rating
    const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]).sort()
    expect(imports).toEqual(['./matchingShared', './matchingShared', './stats', './types'])
  })

  it('the shared strategy contract holds no player: SplitContext and the partner helpers never mention level or results', () => {
    const src = code('matchingShared.ts')
    const ctx = src.match(/export interface SplitContext \{[\s\S]*?\n\}/)![0]
    expect(ctx.length).toBeGreaterThan(50)
    expect(ctx).not.toMatch(/level|rating|winner|wins|losses|score|Player/i)
    for (const fn of ['lastPartners', 'repeatedPartners', 'jitter', 'hash', 'seedOf', 'isShuffly']) {
      const body = src.match(new RegExp(`export function ${fn}\\([\\s\\S]*?\\n\\}`))![0]
      expect(body, `${fn}`).not.toMatch(/level|rating|winner|wins|losses|score/i)
    }
    // the only line of code that mentions a level here is the Unit field
    const lines = src.split('\n').filter((l) => /\blevel\b/.test(l))
    expect(lines.length).toBe(1)
    expect(lines[0]).toMatch(/^\s*level: number/)
  })

  it('across the engine, only skillBalanced.ts and the guarded lines in queue.ts read a level', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !['session.ts', 'types.ts'].includes(f))
    expect(files).toEqual(expect.arrayContaining(['fairPlay.ts', 'skillBalanced.ts', 'queue.ts', 'matchingShared.ts', 'stats.ts']))
    for (const f of files) {
      const lines = code(f).split('\n').filter((l) => /\blevel\b/.test(l))
      if (f === 'skillBalanced.ts') expect(lines.length, 'skillBalanced reads levels').toBeGreaterThan(0)
      else if (f === 'queue.ts') {
        expect(lines.length).toBeGreaterThan(0)
        for (const l of lines) expect(l, `queue.ts line outside the rated guard: ${l.trim()}`).toMatch(/(rated|ratingsInUse\(s\)) \?/)
      } else if (f === 'matchingShared.ts') expect(lines.length).toBe(1)
      else expect(lines, `${f} must not read levels`).toEqual([])
    }
    // the guard itself: ratings are in use only for Skill balanced, decided in exactly ONE place that everything else asks
    const q = code('queue.ts')
    expect([...q.matchAll(/const ratingsInUse = \(s: Session\): boolean => (.*)/g)].map((m) => m[1].trim())).toEqual(["s.config.mode === 'skill'"])
    expect([...q.matchAll(/const rated = (.*)/g)].map((m) => m[1].trim()), 'availableUnits must ask the one helper').toEqual(['ratingsInUse(s)'])
  })

  it('availableUnits hands out level 0 in every non-skill mode and the real level only in Skill balanced', () => {
    const levels = [2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 2.5, 4.5, 3, 5]
    for (const format of ['doubles', 'singles', 'teams'] as Fmt[]) {
      for (const mode of ['fair', 'winners', 'robin', 'mystery', 'skill'] as Mode[]) {
        const n = format === 'teams' ? 6 : 12
        const s = make({ mode, format, courts: 1, n, level: (i) => levels[i % levels.length] })
        // precondition: the players do carry ratings
        expect(new Set(s.players.map((p) => p.level)).size).toBeGreaterThan(4)
        expect(s.players.every((p) => p.level > 0)).toBe(true)
        const units = availableUnits(s, new Set(), countMatches(s.matches))
        expect(units.length, `${mode}/${format}: some units`).toBeGreaterThan(0)
        for (const u of units) {
          const want = u.ids.reduce((n2, id) => n2 + byId(s, id).level, 0)
          if (mode === 'skill') expect(u.level, `${mode}/${format}: ${u.key}`).toBe(want)
          else expect(u.level, `${mode}/${format}: ${u.key}`).toBe(0)
        }
        if (mode === 'skill') expect(units.some((u) => u.level > 0)).toBe(true)
        // the waiting line and the proposals are built from those units, so they carry no level either
        if (mode !== 'skill') for (const u of waitingUnits(s)) expect(u.level).toBe(0)
      }
    }
  })

  it('switching a session to Skill balanced (setMode) turns ratings on, and back to Fair turns them off again', () => {
    let s = make({ mode: 'fair', courts: 1, n: 8, level: (i) => 2 + (i % 8) * 0.5 })
    expect(availableUnits(s, new Set(), countMatches(s.matches)).every((u) => u.level === 0)).toBe(true)
    s = S.setMode(s, 'skill')
    expect(availableUnits(s, new Set(), countMatches(s.matches)).some((u) => u.level > 0)).toBe(true)
    s = S.setMode(s, 'fair')
    expect(availableUnits(s, new Set(), countMatches(s.matches)).every((u) => u.level === 0)).toBe(true)
  })
})
