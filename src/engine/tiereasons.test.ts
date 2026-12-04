import { describe, expect, it } from 'vitest'
import { createSession } from './session'
import { standings, tieReasons } from './stats'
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

function night(games: [string, string, 'a' | 'b'][] = GAMES, names = NAMES): Session {
  const s = createSession('ODC', { format: 'doubles', mode: 'fair', courts: 3, target: 11, winBy2: true, cap: null, maxStreak: 3, lateJoinMedian: true, maxInRow: 0, challengerCourt: false } as never, names.map((n) => ({ name: n, level: 3.5 })), [])
  const id = (n: string) => s.players.find((p) => p.name === n)!.id
  const matches: Match[] = games.map(([a, b, w], i) => ({ id: 'm' + (i + 1), seq: i + 1, court: 'Court 1', a: a.split(' ').map(id), b: b.split(' ').map(id), scoreA: null, scoreB: null, winner: w, at: 1000 + i, ms: 600000 } as unknown as Match))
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
