import { describe, expect, it } from 'vitest'
import {
  addPlayer, cancelMatch, courtsReadyToStart, createSession, finishMatch, playNext, remixNext, startAllEmptyCourts, startCourtById,
} from './session'
import { previewQueue } from './queue'
import { awards, queueEta, etaText } from './insights'
import { freshLegs } from './funAwards'
import { norm } from '../lib/names'
import { sessionProblem } from '../lib/backup'
import { elapsed, sendIsArmed, TAP_ARM_MS } from '../lib/util'
import { standings } from './stats'
import type { Match, Session } from './types'

/** Fixes from the fourth end-to-end pass. Every case is the one a tester reported; the comment says what went wrong. */
const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, level: 3 }))
const manual = (n: number, courts = 2) => createSession('t', { courts, mode: 'fair', manualStart: true } as never, names(n))
const ch = (...codes: number[]) => String.fromCodePoint(...codes)
const sortIds = (m: { a: string[]; b: string[] }) => [[...m.a].sort().join('+'), [...m.b].sort().join('+')].sort().join(' v ')

describe('manual start: a redraw voided by Play next must not come back for the second court', () => {
  // remixNext pins a redraw. Play next changes the line, which voids the pin. Sending the first court cleared the Play next mark, which put the line back as it was, so the
  // pin was valid again and started a DIFFERENT second game from the one the queue showed.
  it('Send to all starts exactly the games the queue showed, in fair and robin, 2 to 4 courts, 12 to 20 players', () => {
    for (const mode of ['fair', 'robin'] as const) {
      for (const [n, courts] of [[17, 2], [12, 2], [14, 3], [20, 4], [13, 2]] as const) {
        let s = createSession('t', { courts, mode, manualStart: true } as never, names(n))
        s = remixNext(s)
        const target = s.players[2].id
        if (s.pinned && [...s.pinned.a, ...s.pinned.b].includes(target)) continue // the case needs a waiting player who is NOT in the pinned four
        s = playNext(s, target)
        const shown = previewQueue(s, courts).map((m) => sortIds({ a: m.a, b: m.b! }))
        const started = startAllEmptyCourts(s).courts.filter((c) => c.match).map((c) => sortIds(c.match!))
        expect(started, `${mode} ${n} players ${courts} courts`).toEqual(shown.slice(0, started.length))
      }
    }
  })
})

describe('manual start: a double tap cannot send the same four straight back', () => {
  it('the court remembers when it was emptied, and Send is not armed for the first 800 ms', () => {
    let s = startAllEmptyCourts(manual(8))
    expect(s.courts[0].emptiedAt).toBeUndefined()
    s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    const at = s.courts[0].emptiedAt!
    expect(typeof at).toBe('number')
    expect(sendIsArmed(at, at + 10)).toBe(false)
    expect(sendIsArmed(at, at + TAP_ARM_MS - 1)).toBe(false)
    expect(sendIsArmed(at, at + TAP_ARM_MS)).toBe(true)
    expect(sendIsArmed(at, at + 60_000)).toBe(true)
    // a court that was never played, or an older save, has no time and counts as armed
    expect(sendIsArmed(undefined, Date.now())).toBe(true)
    // a result by cancel marks it too, and a Send clears it
    let c = startAllEmptyCourts(manual(8))
    c = cancelMatch(c, c.courts[1].id)
    expect(typeof c.courts[1].emptiedAt).toBe('number')
    const again = startCourtById(c, c.courts[1].id)
    expect(again.courts[1].match).not.toBeNull()
    expect(again.courts[1].emptiedAt).toBeUndefined()
  })
  it('without manual start the field is never written', () => {
    let s = createSession('t', { courts: 2 }, names(8))
    s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    expect(s.courts[0].emptiedAt).toBeUndefined()
  })
})

describe('awards and sentences', () => {
  it('Fresh Legs does not quote one holder\'s games for everybody: tied holders with different totals share only the wins', () => {
    // two late joiners each won 3 games, but one was here for 4 games and the other for 6
    let s = createSession('t', { courts: 1 }, names(12))
    const mk = (i: number, a: string[], b: string[], w: 'a' | 'b'): Match => ({ id: `m${i}`, seq: i, court: 'Court 1', a, b, scoreA: null, scoreB: null, winner: w, at: i, ms: 600000 })
    s = addPlayer(s, 'L1'); s = addPlayer(s, 'L2')
    const id = (n: string) => s.players.find((p) => p.name === n)!.id
    const [p1, p2, p3, p4, p5, p6] = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map(id)
    const L1 = id('L1'), L2 = id('L2')
    s = { ...s, courts: s.courts.map((c) => ({ ...c, match: null })), seq: 12 }
    // Counted by hand. L1 joined after game 4 and played games 5, 6, 7, 8: wins 5, 6, 7, loses 8 = 3 wins of 4.
    // L2 joined after game 2 and played games 3, 4, 5, 6, 8: wins 3, 4, 5, 6, loses 8 = 4 wins of 5. Make L2 win 3 of 5 instead by losing game 6.
    s.players = s.players.map((p) => (p.id === L1 ? { ...p, intervals: [[4, null]] } : p.id === L2 ? { ...p, intervals: [[2, null]] } : p))
    s.matches = [
      mk(1, [p1, p2], [p3, p4], 'a'), mk(2, [p1, p3], [p2, p4], 'b'),
      mk(3, [L2, p1], [p5, p6], 'a'), mk(4, [L2, p2], [p3, p4], 'a'), mk(5, [L1, L2], [p5, p6], 'a'), mk(6, [L1, p1], [p2, L2], 'a'),
      mk(7, [L1, p4], [p5, p2], 'a'), mk(8, [p6, p1], [L1, L2], 'a'),
    ]
    s.seq = 8
    // L1: games 5, 6, 7, 8 -> won 5, 6, 7 = 3 of 4.   L2: games 3, 4, 5, 6, 8 -> won 3, 4, 5, lost 6, lost 8 = 3 of 5.
    const h = freshLegs(s)!
    expect(h.ids.slice().sort()).toEqual([L1, L2].sort())
    expect(h.value).toBe(3)
    // 3 of 4 is true for L1 and 3 of 5 for L2: no single "of N" is true for both
    expect(h.extra, 'no second number when the holders played different numbers of games').toBeUndefined()
    const a = awards(s).find((x) => x.id === 'fresh')!
    expect(a.who!.slice().sort()).toEqual(['L1', 'L2'])
    expect(a.detail).toMatch(/joined late and won 3 games/)
    expect(a.detail).not.toMatch(/ of \d+ games/)
  })
  it('when the tied holders played the same number of games the second number stays (it is true for both)', () => {
    let s = createSession('t', { courts: 1 }, names(8))
    s = addPlayer(s, 'L1'); s = addPlayer(s, 'L2')
    const id = (n: string) => s.players.find((p) => p.name === n)!.id
    const [p1, p2, p3, p4] = ['P1', 'P2', 'P3', 'P4'].map(id)
    const L1 = id('L1'), L2 = id('L2')
    const mk = (i: number, a: string[], b: string[], w: 'a' | 'b'): Match => ({ id: `m${i}`, seq: i, court: 'Court 1', a, b, scoreA: null, scoreB: null, winner: w, at: i, ms: 600000 })
    s = { ...s, courts: s.courts.map((c) => ({ ...c, match: null })) }
    s.players = s.players.map((p) => (p.id === L1 || p.id === L2 ? { ...p, intervals: [[1, null]] } : p))
    s.matches = [mk(1, [p1, p2], [p3, p4], 'a'), mk(2, [L1, L2], [p1, p2], 'a'), mk(3, [L1, L2], [p3, p4], 'a'), mk(4, [L1, L2], [p1, p3], 'a'), mk(5, [p1, p2], [L1, L2], 'a')]
    s.seq = 5
    const a = awards(s).find((x) => x.id === 'fresh')
    expect(a?.detail).toMatch(/joined late and won 3 of 4 games/)
  })
  it('one game is "1 game", not "1 games"', () => {
    for (const x of awards(manual(8))) expect(x.detail).not.toMatch(/\b1 games\b/)
  })
})

describe('time wording', () => {
  it('a game running for an hour or more reads in hours, like every other duration', () => {
    const t0 = 1_000_000
    expect(elapsed(t0, t0 + 20_000)).toBe('just started')
    expect(elapsed(t0, t0 + 59 * 60_000)).toBe('59 min')
    expect(elapsed(t0, t0 + 60 * 60_000)).toBe('1 h 0 min')
    expect(elapsed(t0, t0 + 65 * 60_000)).toBe('1 h 5 min')
    expect(elapsed(t0, t0 + 1445 * 60_000)).toBe('24 h 5 min')
    expect(elapsed(t0, t0 - 5000)).toBe('just started')
  })
})

describe('Winners stay: an empty court nobody holds is not "up now"', () => {
  it('waiting players are not told "up now" when the empty court has no holders to start from', () => {
    let s = createSession('w', { courts: 2, mode: 'winners' }, names(6))
    s = { ...s, courts: s.courts.map((c, i) => (i === 1 ? { ...c, match: null, hold: null } : c)) }
    const eta = queueEta(s)
    for (const id of [...(previewQueue(s, 1)[0]?.a ?? [])]) {
      const e = eta.get(id)
      expect(etaText(e), 'a waiting player in Winners stay with the idle court unheld').not.toBe('up now')
    }
  })
  it('in Fair rotation a free court still starts at once, so "up now" is still said', () => {
    let s = createSession('f', { courts: 2, mode: 'fair' }, names(8))
    s = { ...s, courts: s.courts.map((c, i) => (i === 1 ? { ...c, match: null } : c)) }
    const first = previewQueue(s, 1)[0]
    if (first) expect(etaText(queueEta(s).get(first.a[0]))).toBe('up now')
  })
})

describe('manual start: no court needs holders, whatever it is tagged', () => {
  // A Challenger badge can still be switched on by hand. With manual start nothing is held and Send starts a full game on ANY empty court, so a waiting player must not be told
  // "next game (~12 min)" for a court that Send would fill at once.
  it('a Challenger-tagged empty court is still free for the estimate, and for Send', () => {
    let s = manual(8)
    s = { ...s, courts: s.courts.map((c, i) => (i === 0 ? { ...c, tags: ['challenger' as const] } : c)) }
    expect(courtsReadyToStart(s)).toBe(2)
    const eta = queueEta(s)
    for (const p of s.players) expect(etaText(eta.get(p.id), true), p.name).toBe('ready to send')
  })
})

describe('names: a hostile name cannot freeze the app, and only the three real flags keep their tags', () => {
  it('a long run of joiners in the middle of a name is handled in linear time', () => {
    const ZWJ = String.fromCodePoint(0x200d)
    const t0 = Date.now()
    const out = norm('a' + ZWJ.repeat(200000) + 'b')
    expect(Date.now() - t0, 'ms for 200000 joiners').toBeLessThan(500)
    expect(out.startsWith('a') && out.endsWith('b')).toBe(true)
    // and at the end / the start they are still dropped
    expect(norm('Ana' + ZWJ.repeat(50000))).toBe('Ana')
    expect(norm(ZWJ.repeat(50000) + 'Ana')).toBe('Ana')
  })
  it('an invented flag (any other tag letters) loses its hidden letters, the real ones keep theirs', () => {
    const flag = (code: string) => String.fromCodePoint(0x1f3f4, ...[...code].map((c) => 0xe0000 + c.charCodeAt(0)), 0xe007f)
    expect(norm(flag('gbeng'))).toBe(flag('gbeng'))
    expect(norm(flag('gbsct'))).toBe(flag('gbsct'))
    expect(norm(flag('gbwls'))).toBe(flag('gbwls'))
    // two look-alike names with different hidden text are the SAME name once the hidden text is gone
    expect(norm('Sam' + flag('qq'))).toBe(norm('Sam' + flag('zx')))
    expect(norm('Sam' + flag('ignore'))).toBe(String.fromCodePoint(0x53, 0x61, 0x6d, 0x1f3f4))
  })
})

describe('saved data: teams and undo', () => {
  it('a team that names a player who is not in the session is refused (renaming a player on it used to throw)', () => {
    const t = createSession('t', { courts: 1, format: 'teams' }, [], [[{ name: 'A' }, { name: 'B' }], [{ name: 'C' }, { name: 'D' }]])
    expect(sessionProblem(JSON.parse(JSON.stringify(t)))).toBeNull()
    for (const bad of ['zz', '']) {
      const x = JSON.parse(JSON.stringify(t)) as Session
      x.teams[1].playerIds = [x.teams[1].playerIds[0], bad]
      expect(sessionProblem(x), JSON.stringify(bad)).not.toBeNull()
    }
  })
})

describe('names: the last invisible characters, and flags that keep their region', () => {
  it('shorthand format letters, the Mongolian free selector and musical beam controls are invisible', () => {
    for (const cp of [0x180f, 0xfff0, 0xfff8, 0x1bca0, 0x1bca3, 0x1d173, 0x1d17a]) {
      expect(norm(ch(cp)), cp.toString(16)).toBe('')
      expect(norm('Ana' + ch(cp)), cp.toString(16)).toBe('Ana')
    }
  })
  it('a name that is only a combining mark is blank, but a letter with its accent is not', () => {
    expect(norm(ch(0x301))).toBe('')
    expect(norm(ch(0x301, 0x302))).toBe('')
    expect(norm('e' + ch(0x301))).toBe(ch(0xe9))
  })
  it('the flags of England and Scotland stay different, and stay whole', () => {
    const england = ch(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f)
    const scotland = ch(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f)
    expect(norm(england)).toBe(england)
    expect(norm(scotland)).toBe(scotland)
    expect(norm(england)).not.toBe(norm(scotland))
    // a stray tag character that is NOT part of a flag is still removed
    expect(norm('Ana' + ch(0xe0001))).toBe('Ana')
    expect(norm('Ana ' + england + ' B')).toBe('Ana ' + england + ' B')
  })
})

describe('standings are unaffected', () => {
  it('manual start nights still rank like any other', () => {
    let s = startAllEmptyCourts(manual(8))
    s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    expect(standings(s).filter((r) => r.wins > 0)).toHaveLength(2)
    expect(courtsReadyToStart(s)).toBe(1) // the four who just finished are free and the other court is playing: one court can be sent
  })
})
