import { describe, expect, it } from 'vitest'
import { createSession } from './session'
import { placesOf, standings, tieReasons } from './stats'
import type { Match, Session } from './types'

/**
 * The real night of 2 Dec (11 players, 18 games, no scores). Jian, Luigi, Ralph and Tan all finished 2 wins and 4 losses (33%): the table
 * separates them by their games against each other, and the page must SAY so, naming the game, or the order looks arbitrary.
 */
const NAMES = ['Jess', 'Migs', 'Luigi', 'Yves', 'Jian', 'Ralph', 'Jedd', 'Bry', 'Tan', 'Yna', 'Josh']
const GAMES: [string, string, 'a' | 'b'][] = [
  ['Jess Migs', 'Luigi Yves', 'a'], ['Jian Ralph', 'Jedd Bry', 'b'], ['Tan Yna', 'Jess Luigi', 'b'], ['Josh Bry', 'Migs Jedd', 'a'],
  ['Yves Ralph', 'Jian Yna', 'a'], ['Tan Luigi', 'Josh Jess', 'b'], ['Bry Migs', 'Jedd Yna', 'a'], ['Yves Jian', 'Ralph Josh', 'a'],
  ['Tan Jess', 'Yna Bry', 'a'], ['Luigi Migs', 'Jedd Ralph', 'a'], ['Yves Josh', 'Jian Tan', 'a'], ['Yna Jess', 'Ralph Migs', 'b'],
  ['Bry Yves', 'Luigi Josh', 'a'], ['Jedd Jian', 'Tan Migs', 'b'], ['Ralph Bry', 'Jess Yves', 'b'], ['Yna Luigi', 'Josh Jian', 'b'],
  ['Jedd Tan', 'Migs Yves', 'b'], ['Bry Jess', 'Yves Migs', 'b'],
]

type Game = [string, string, 'a' | 'b'] | [string, string, 'a' | 'b', number, number]
/** A night from a list of games (names of side a, names of side b, winner, and optionally the score). One name per side makes it a singles night. */
function night(games: Game[] = GAMES, names = NAMES): Session {
  const singles = games.every((g) => !g[0].includes(' ') && !g[1].includes(' ')) && games !== GAMES
  const s = createSession('ODC', { format: singles ? 'singles' : 'doubles', mode: 'fair', courts: 3, target: 11, winBy2: true, cap: null, maxStreak: 3, lateJoinMedian: true, maxInRow: 0, challengerCourt: false } as never, names.map((n) => ({ name: n, level: 3.5 })), [])
  const id = (n: string) => s.players.find((p) => p.name === n)!.id
  const matches: Match[] = games.map((g, i) => ({ id: 'm' + (i + 1), seq: i + 1, court: 'Court 1', a: g[0].split(' ').map(id), b: g[1].split(' ').map(id), scoreA: g[3] ?? null, scoreB: g[4] ?? null, winner: g[2], at: 1000 + i, ms: 600000 } as unknown as Match))
  return { ...s, matches, courts: [] }
}

describe('tieReasons: why level players are in a different order', () => {
  const s = night()
  const rows = standings(s)
  const reasons = tieReasons(s, rows)

  it('the order is the one the page shows', () => {
    expect(rows.map((r) => r.name)).toEqual(['Migs', 'Yves', 'Jess', 'Josh', 'Bry', 'Jian', 'Luigi', 'Ralph', 'Tan', 'Jedd', 'Yna'])
  })
  it('says Jian is ahead of Luigi because Jian beat them in game 16', () => {
    expect(reasons).toContain('Jian is ahead of Luigi: Jian won when they played each other (game 16).')
  })
  it('says Luigi is ahead of Ralph because of game 10', () => {
    expect(reasons.find((r) => r.startsWith('Luigi is ahead of Ralph'))).toMatch(/game 10/)
  })
  it('says nothing about Ralph and Tan (they share a place: nothing separates them)', () => {
    expect(reasons.some((r) => r.startsWith('Ralph is ahead of Tan') || r.startsWith('Tan is ahead of Ralph'))).toBe(false)
  })
  it('says nothing about players who differ on wins (that is plain counting)', () => {
    expect(reasons.some((r) => r.includes('Josh is ahead of Bry'))).toBe(false)
    expect(reasons.some((r) => r.includes('Migs is ahead of Yves'))).toBe(true) // 7-1 both: level on wins and win %, Migs beat Yves
  })
  it('every line names two real players of the night', () => {
    for (const r of reasons) expect(NAMES.filter((n) => r.includes(n)).length).toBeGreaterThanOrEqual(2)
  })
  it('no reasons when nobody is level', () => {
    const clean = night([['Jess Migs', 'Luigi Yves', 'a'], ['Jess Migs', 'Luigi Yves', 'a']], ['Jess', 'Migs', 'Luigi', 'Yves'])
    expect(tieReasons(clean, standings(clean))).toEqual([])
  })
})

/**
 * When the games between two level players do not give a clear winner, the sentence must say the real numbers (it used to say only "head-to-head against
 * the others", which explained nothing).
 *
 * This night was found by searching random nights, and the numbers were then COUNTED BY HAND from the games below, not copied from the program:
 * Ana and Hal both finish 2-6. They stood on opposite sides in game 2 (Ana's side won), game 5 (Ana's side won) and game 10 (Hal's side won),
 * so Ana won 2 of the 3 games they played each other, and there is no other player on a 2-6 record.
 */
describe('tieReasons: the real numbers when no single game decided it', () => {
  const N = ['Ana', 'Ben', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal']
  const G: [string, string, 'a' | 'b'][] = [
    ['Cy Di', 'Ed Ana', 'a'], ['Ben Hal', 'Ana Flo', 'b'], ['Cy Hal', 'Ben Di', 'a'], ['Di Ben', 'Hal Gus', 'a'], ['Ana Ben', 'Ed Hal', 'a'],
    ['Ed Ana', 'Flo Gus', 'b'], ['Ana Ben', 'Cy Di', 'b'], ['Ben Hal', 'Cy Di', 'b'], ['Cy Ed', 'Flo Gus', 'a'], ['Di Hal', 'Ana Ben', 'a'],
    ['Gus Ben', 'Flo Hal', 'a'], ['Ana Gus', 'Ben Ed', 'b'], ['Ana Ben', 'Cy Di', 'b'], ['Hal Ben', 'Flo Ed', 'b'],
  ]
  const s = night(G, N)
  const rows = standings(s)
  const reasons = tieReasons(s, rows)
  it('Ana and Hal are both 2-6, and Ana is placed above Hal', () => {
    const ana = rows.findIndex((r) => r.name === 'Ana'), hal = rows.findIndex((r) => r.name === 'Hal')
    expect(rows[ana].wins + '-' + rows[ana].losses).toBe('2-6')
    expect(rows[hal].wins + '-' + rows[hal].losses).toBe('2-6')
    expect(ana).toBeLessThan(hal)
  })
  it('the picture says the hand-counted numbers: Ana won 2 of the 3 games, and which games', () => {
    expect(reasons).toContain('Ana is ahead of Hal: Ana won 2 of the 3 games they played each other (game 2, game 5, game 10).')
  })
  it('there is one line for the one pair that needs it', () => {
    expect(reasons.length).toBe(1)
  })
})

/**
 * The first version of the reasons tallied head-to-head over EVERYONE on the same record, but the ranking splits that group step by step and ranks each
 * smaller group again among its own members only. So the numbers it quoted could favour the player placed LOWER ("F is ahead of D ... F went 1-1 and D 1-0").
 * Counted by hand from the games, singles, no scores: g1 B beat F, g2 D beat A, g3 F beat B, g4 E beat D, g5 A beat C.
 *   Records: E 1-0; B, F, D and A all 1-1; C 0-1.
 *   Among B, F, D and A: A has no head-to-head win (it only beat C, who is not 1-1) so A is last. Among B, F, D (each other only): B beat F, F beat B,
 *   and D met neither, so B and F have 1 head-to-head win each and D has none. B and F are then level and share a place; D is below them.
 */
describe('tieReasons: a group split step by step quotes the numbers that really decided it', () => {
  const s = night([['B', 'F', 'a'], ['D', 'A', 'a'], ['F', 'B', 'a'], ['E', 'D', 'a'], ['A', 'C', 'a']], ['A', 'B', 'C', 'D', 'E', 'F'])
  const rows = standings(s)
  const places = placesOf(rows)
  const reasons = tieReasons(s, rows)
  it('the table is E, then B and F sharing a place, then D, then A, then C', () => {
    expect(rows[0].name).toBe('E')
    const place = (n: string) => places[rows.findIndex((r) => r.name === n)]
    expect(place('E')).toBe(1)
    expect(place('B')).toBe(place('F'))
    expect(place('B')).toBeLessThan(place('D'))
    expect(place('D')).toBeLessThan(place('A'))
    expect(place('A')).toBeLessThan(place('C'))
  })
  it('says D is ahead of A because D beat A (a pair that met), not a tally over the whole group', () => {
    expect(reasons).toContain('D is ahead of A: D won when they played each other (game 2).')
  })
  it('B/F (or F/B) is above D with the real count: 1 head-to-head win against 0, and never "D 1"', () => {
    const line = reasons.find((r) => / is ahead of D: /.test(r))!
    expect(line).toMatch(/^(B|F) is ahead of D: among B, F and D \(all 1-1\), (B|F) beat the others 1 time and D never\.$/)
  })
  it('says nothing about B and F (they share a place)', () => {
    expect(reasons.some((r) => /^(B|F) is ahead of (F|B):/.test(r))).toBe(false)
  })
})

/**
 * Fully scored nights: when head-to-head wins are level, the POINTS decide, and the sentence must say so with the real points difference
 * (it used to print a head-to-head tally that favoured nobody, or the lower player).
 * Counted by hand, singles, every game scored: g1 A beat B 11-9, g2 B beat E 11-1, g3 C beat E 11-5, g4 F beat A 11-2, g5 F beat C 11-5.
 *   F 2-0; A, B, C all 1-1; E 0-2. Points difference over the night: A 11-9 and 2-11 = -7; B 9-11 and 11-1 = +8; C 11-5 and 5-11 = 0.
 *   Head-to-head among A, B, C: A beat B, nobody else met, so A is first; B and C have none, so the POINTS decide: B (+8) is above C (0).
 */
describe('tieReasons: on a fully scored night the points difference is named when it decided the order', () => {
  const s = night([['A', 'B', 'a', 11, 9], ['B', 'E', 'a', 11, 1], ['C', 'E', 'a', 11, 5], ['F', 'A', 'a', 11, 2], ['F', 'C', 'a', 11, 5]], ['A', 'B', 'C', 'E', 'F'])
  const rows = standings(s)
  const reasons = tieReasons(s, rows)
  it('the table is F, A, B, C, E', () => {
    expect(rows.map((r) => r.name)).toEqual(['F', 'A', 'B', 'C', 'E'])
  })
  it('A is ahead of B because A won when they played each other (game 1)', () => {
    expect(reasons).toContain('A is ahead of B: A won when they played each other (game 1).')
  })
  it('B is ahead of C because of the points difference: +8 against 0, and they did not play each other', () => {
    expect(reasons).toContain('B is ahead of C: they did not play each other, so the points difference over the night decided it (B +8, C 0).')
  })
  it('a pair that is not level on wins gets no line (F 2-0 is simply ahead of A 1-1)', () => {
    expect(reasons.some((r) => r.startsWith('F is ahead of A'))).toBe(false)
  })
})
