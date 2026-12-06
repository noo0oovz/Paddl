import { describe, expect, it } from 'vitest'
import {
  addCourt, addPlayer, cancelMatch, courtsReadyToStart, createSession, deleteMatch, editMatch, finishMatch, remixNext, removeCourt, setStatus, startAllEmptyCourts, startCourtById,
} from './session'
import { previewQueue, waitingUnits } from './queue'
import { boardStats, etaIn, etaText, queueEta } from './insights'
import { sessionProblem } from '../lib/backup'
import type { Mode, Session } from './types'

/**
 * MANUAL START. The host sends each game to its court. Courts start empty, a finished court is emptied and stays empty, and only a "Send" starts a game.
 * Why: with 8 players on 2 courts the two games never end together, so when one court finished only its own four were free and the same foursome went back on
 * (2 different foursomes in a whole night, measured). Left empty until the OTHER court is free too, the whole pool is drawn from and everyone mixes.
 */
const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, level: 2.5 + (i % 6) * 0.5 }))
const manual = (n: number, courts = 2, mode: Mode = 'fair', extra: object = {}) => createSession('t', { courts, mode, manualStart: true, ...extra } as never, names(n))
const onCourt = (s: Session) => s.courts.flatMap((c) => (c.match ? [...c.match.a, ...c.match.b] : []))
const win = (s: Session, courtId: string, w: 'a' | 'b' = 'a') => finishMatch(s, courtId, { winner: w, scoreA: null, scoreB: null })

describe('manual start: nothing starts by itself', () => {
  it('a new session has every court empty, with everybody waiting', () => {
    const s = manual(8)
    expect(s.courts.every((c) => c.match === null)).toBe(true)
    expect(waitingUnits(s)).toHaveLength(8)
  })
  it('a result empties the court and sends its four back to the waiting list', () => {
    let s = startAllEmptyCourts(manual(8))
    expect(onCourt(s)).toHaveLength(8)
    const first = s.courts[0]
    const four = [...first.match!.a, ...first.match!.b]
    s = win(s, first.id)
    expect(s.courts[0].match).toBeNull()
    expect(s.courts[0].hold).toBeNull()
    expect(s.courts[1].match).not.toBeNull() // the other court is untouched
    const waiting = waitingUnits(s).flatMap((u) => u.ids).sort()
    expect(waiting).toEqual([...four].sort())
    expect(s.matches).toHaveLength(1)
  })
  it('no other action starts a game: add or rest a player, add a court, edit, delete, cancel, remix', () => {
    let s = manual(8)
    s = addPlayer(s, 'Late')
    expect(onCourt(s)).toHaveLength(0)
    s = setStatus(s, s.players[0].id, 'resting')
    s = setStatus(s, s.players[0].id, 'active')
    expect(onCourt(s)).toHaveLength(0)
    s = addCourt(s)
    expect(s.courts).toHaveLength(3)
    expect(onCourt(s)).toHaveLength(0)
    s = remixNext(s)
    expect(onCourt(s)).toHaveLength(0)
    s = startAllEmptyCourts(s)
    const c = s.courts.find((x) => x.match)!
    s = win(s, c.id)
    const m = s.matches[0]
    s = editMatch(s, m.id, { winner: 'b', scoreA: null, scoreB: null })
    expect(s.courts.find((x) => x.id === c.id)!.match).toBeNull()
    s = deleteMatch(s, m.id)
    expect(s.courts.find((x) => x.id === c.id)!.match).toBeNull()
    const live = s.courts.find((x) => x.match)
    if (live) { s = cancelMatch(s, live.id); expect(s.courts.every((x) => !x.match || x.id !== live.id)).toBe(true) }
  })
  it('without the option nothing changes: courts fill by themselves, and a result refills the court', () => {
    let s = createSession('t', { courts: 2 }, names(8))
    expect(onCourt(s)).toHaveLength(8)
    s = win(s, s.courts[0].id)
    expect(s.courts[0].match).not.toBeNull()
    expect(startCourtById(s, s.courts[0].id)).toBe(s)
    expect(startAllEmptyCourts(s)).toBe(s)
  })
})

describe('manual start: nobody holds a court, and the numbers on screen are true', () => {
  it('a court tagged Challenger does not keep its winners: the court is emptied like any other', () => {
    let s = startAllEmptyCourts(manual(8))
    s = { ...s, courts: s.courts.map((c, i) => (i === 0 ? { ...c, tags: ['challenger' as const] } : c)) }
    const four = [...s.courts[0].match!.a, ...s.courts[0].match!.b]
    s = win(s, s.courts[0].id, 'a')
    expect(s.courts[0].match).toBeNull()
    expect(s.courts[0].hold).toBeNull()
    expect(waitingUnits(s).flatMap((u) => u.ids).sort()).toEqual([...four].sort())
  })
  it('the same Challenger court WITHOUT manual start still keeps its winners (nothing changed for everyone else)', () => {
    let s = createSession('t', { courts: 2 }, names(8))
    s = { ...s, courts: s.courts.map((c, i) => (i === 0 ? { ...c, tags: ['challenger' as const] } : c)) }
    const winners = [...s.courts[0].match!.a]
    s = win(s, s.courts[0].id, 'a')
    expect(s.courts[0].match ? [...s.courts[0].match.a].sort() : []).toEqual([...winners].sort())
  })
  it('"playing" is the number of people on a court, not everybody who is here', () => {
    let s = manual(10)
    expect(boardStats(s).playing).toBe(0)
    expect(boardStats(s).waiting).toBe(10)
    s = startAllEmptyCourts(s)
    expect(boardStats(s).playing).toBe(8)
    expect(boardStats(s).waiting).toBe(2)
    // and without manual start it is still everybody who is here, as it always was
    expect(boardStats(createSession('t', { courts: 2 }, names(10))).playing).toBe(10)
  })
  it('a player who is ready is told "ready to send", not "up now", when the host sends the games', () => {
    const s = manual(8)
    const eta = queueEta(s)
    const first = previewQueue(s, 1)[0].a[0]
    expect(etaText(eta.get(first))).toBe('up now')
    expect(etaText(eta.get(first), true)).toBe('ready to send')
    expect(etaIn(eta.get(first), true)).toBe('as soon as you send them')
    // a player who really has to wait keeps the estimate in both modes
    const later = { games: 2, ms: 600000 }
    expect(etaText(later, true)).toBe(etaText(later))
  })
})

describe('manual start: Send', () => {
  it('startCourtById starts exactly the match the queue showed as next, with a new game number', () => {
    const s = manual(8)
    const shown = previewQueue(s, 1)[0]
    const t = startCourtById(s, s.courts[0].id)
    const live = t.courts[0].match!
    expect([...live.a].sort()).toEqual([...shown.a].sort())
    expect([...live.b].sort()).toEqual([...shown.b!].sort())
    expect(live.gid).toBeDefined()
    expect(live.streak).toBe(0)
    expect(t.courts[1].match).toBeNull()
    expect(s.courts[0].match).toBeNull() // the old session object is untouched (Undo relies on it)
  })
  it('the second Send is drawn from the players who are left, never the same people twice', () => {
    let s = manual(8)
    s = startCourtById(s, s.courts[0].id)
    s = startCourtById(s, s.courts[1].id)
    const ids = onCourt(s)
    expect(new Set(ids).size).toBe(8)
    expect(new Set(s.courts.map((c) => c.match!.gid)).size).toBe(2)
  })
  it('Send to every empty court starts them in order from the people still free', () => {
    const s = startAllEmptyCourts(manual(8))
    expect(new Set(onCourt(s)).size).toBe(8)
    // with 9 players one waits; with 6 only one court can start
    expect(onCourt(startAllEmptyCourts(manual(9)))).toHaveLength(8)
    expect(onCourt(startAllEmptyCourts(manual(6)))).toHaveLength(4)
  })
  // The button "Send to all N empty courts" took N from the number of waiting PLAYERS divided by the players a game needs. A Fixed team is two players but one unit,
  // so 4 teams on 4 empty courts said "all 4" while only 2 games could start. The count now comes from the engine, which runs the same draw.
  it('courtsReadyToStart is exactly the number of courts startAllEmptyCourts starts (doubles, singles, Fixed teams, too few players)', () => {
    const cases: { label: string; s: Session }[] = [
      { label: 'doubles 8 players 2 courts', s: manual(8, 2) },
      { label: 'doubles 9 players 4 courts', s: manual(9, 4) },
      { label: 'doubles 3 players 2 courts', s: manual(3, 2) },
      { label: 'doubles 16 players 3 courts', s: manual(16, 3) },
      { label: 'singles 5 players 4 courts', s: createSession('t', { courts: 4, format: 'singles', manualStart: true } as never, names(5)) },
      { label: 'Fixed teams 4 teams 4 courts', s: createSession('t', { courts: 4, format: 'teams', manualStart: true } as never, [], [[{ name: 'A' }, { name: 'B' }], [{ name: 'C' }, { name: 'D' }], [{ name: 'E' }, { name: 'F' }], [{ name: 'G' }, { name: 'H' }]]) },
      { label: 'Fixed teams 3 teams 3 courts', s: createSession('t', { courts: 3, format: 'teams', manualStart: true } as never, [], [[{ name: 'A' }, { name: 'B' }], [{ name: 'C' }, { name: 'D' }], [{ name: 'E' }, { name: 'F' }]]) },
    ]
    for (const c of cases) {
      const n = courtsReadyToStart(c.s)
      const started = startAllEmptyCourts(c.s).courts.filter((x) => x.match).length
      expect(n, c.label).toBe(started)
    }
    // the case from the review: 4 teams on 4 courts can start two games, not four
    expect(courtsReadyToStart(cases[5].s)).toBe(2)
    // one court already playing: only the empty ones are counted
    const half = startCourtById(manual(12, 3), manual(12, 3).courts[0].id)
    expect(courtsReadyToStart(half)).toBe(startAllEmptyCourts(half).courts.filter((x) => x.match).length - half.courts.filter((x) => x.match).length)
    // not in manual mode, or after the session ended: nothing
    expect(courtsReadyToStart(createSession('t', { courts: 2 }, names(8)))).toBe(0)
    expect(courtsReadyToStart({ ...manual(8), endedAt: Date.now() })).toBe(0)
  })
  it('Send changes nothing when it cannot: a busy court, too few players, an ended session', () => {
    const s = startAllEmptyCourts(manual(8))
    expect(startCourtById(s, s.courts[0].id)).toBe(s) // already playing
    expect(startCourtById(s, 'no-such-court')).toBe(s)
    const few = manual(3)
    expect(startCourtById(few, few.courts[0].id)).toBe(few)
    expect(startAllEmptyCourts(few)).toBe(few)
    const ended = { ...manual(8), endedAt: Date.now() }
    expect(startCourtById(ended, ended.courts[0].id)).toBe(ended)
    expect(startAllEmptyCourts(ended)).toBe(ended)
  })
  it('singles and Fixed teams: a Send starts two players / two teams', () => {
    const s = createSession('t', { courts: 2, format: 'singles', manualStart: true } as never, names(6))
    expect(onCourt(s)).toHaveLength(0)
    const t = startAllEmptyCourts(s)
    expect(onCourt(t)).toHaveLength(4)
    const teams = createSession('t', { courts: 1, format: 'teams', manualStart: true } as never, [], [[{ name: 'A' }, { name: 'B' }], [{ name: 'C' }, { name: 'D' }], [{ name: 'E' }, { name: 'F' }]])
    expect(onCourt(teams)).toHaveLength(0)
    expect(onCourt(startCourtById(teams, teams.courts[0].id))).toHaveLength(4)
  })
  it('a redraw (Redraw next) is used by the next Send, then used up', () => {
    let s = manual(10)
    s = remixNext(s)
    const shown = previewQueue(s, 1)[0]
    const t = startCourtById(s, s.courts[0].id)
    expect([...t.courts[0].match!.a, ...t.courts[0].match!.b].sort()).toEqual([...shown.a, ...shown.b!].sort())
    expect(t.pinned ?? null).toBeNull()
  })
  it('removing a court that is playing moves its game to a free court, as before', () => {
    let s = manual(8, 2)
    s = startCourtById(s, s.courts[0].id)
    const four = [...s.courts[0].match!.a, ...s.courts[0].match!.b].sort()
    s = addCourt(s)
    s = removeCourt(s, s.courts[0].id)
    expect(onCourt(s).sort()).toEqual(four)
  })
})

describe('manual start: the night really mixes (measured on random nights)', () => {
  function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
  /** The host's rule: when a court finishes, wait until the other courts are empty too, then send to all. Auto start for comparison. */
  function night(seed: number, mode: Mode, n: number, courts: number, isManual: boolean) {
    const r = rng(seed)
    let s: Session = createSession('t', { courts, mode, manualStart: isManual } as never, names(n))
    if (isManual) s = startAllEmptyCourts(s)
    const groups = new Set<string>()
    let games = 0
    for (let step = 0; step < 400 && games < 60; step++) {
      const live = s.courts.filter((c) => c.match)
      if (!live.length) { const t = startAllEmptyCourts(s); if (t === s) break; s = t; continue }
      const c = live[Math.floor(r() * live.length)]
      groups.add([...c.match!.a, ...c.match!.b].sort().join('+'))
      s = win(s, c.id, r() < 0.5 ? 'a' : 'b')
      games++
      if (isManual && !s.courts.some((x) => x.match)) s = startAllEmptyCourts(s)
    }
    const played = s.players.map((p) => s.matches.filter((m) => m.a.includes(p.id) || m.b.includes(p.id)).length)
    return { groups: groups.size, spread: Math.max(...played) - Math.min(...played), s }
  }
  for (const mode of ['fair', 'robin', 'mystery'] as Mode[]) {
    it(`${mode}: 8 players on 2 courts meet many different foursomes and everyone plays the same number of games (auto: 2 foursomes, a gap of up to 18)`, () => {
      let autoGroups = 0, manualGroups = 0, worstSpread = 0
      const N = 20
      for (let seed = 1; seed <= N; seed++) {
        autoGroups += night(seed, mode, 8, 2, false).groups
        const m = night(seed, mode, 8, 2, true)
        manualGroups += m.groups
        worstSpread = Math.max(worstSpread, m.spread)
      }
      expect(autoGroups / N).toBeLessThanOrEqual(3)
      expect(manualGroups / N).toBeGreaterThanOrEqual(25)
      expect(worstSpread).toBeLessThanOrEqual(1)
    })
  }
  it('12 players on 3 courts mix too (auto: 3 foursomes)', () => {
    let manualGroups = 0
    for (let seed = 1; seed <= 10; seed++) manualGroups += night(seed, 'fair', 12, 3, true).groups
    expect(manualGroups / 10).toBeGreaterThanOrEqual(25)
  })
  it('nobody is ever on two courts, and nobody is skipped for more than one game', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const { s, spread } = night(seed, 'fair', 11, 2, true)
      expect(new Set(onCourt(s)).size).toBe(onCourt(s).length)
      expect(spread, `seed ${seed}`).toBeLessThanOrEqual(2)
    }
  })
})

describe('manual start: saved sessions', () => {
  it('the option survives a save and a restore, and an older session without it is valid and fills by itself', () => {
    const s = startAllEmptyCourts(manual(8))
    const back = JSON.parse(JSON.stringify(s)) as Session
    expect(sessionProblem(back)).toBeNull()
    expect(back.config.manualStart).toBe(true)
    const old = JSON.parse(JSON.stringify(createSession('t', { courts: 2 }, names(8)))) as Session
    delete (old.config as { manualStart?: boolean }).manualStart
    expect(sessionProblem(old)).toBeNull()
    expect(old.courts.every((c) => c.match)).toBe(true)
  })
  it('a wrong value for the option is refused when a file is restored', () => {
    const bad = JSON.parse(JSON.stringify(manual(8))) as Session
    ;(bad.config as unknown as { manualStart: unknown }).manualStart = 'yes'
    expect(sessionProblem(bad)).not.toBeNull()
  })
})
