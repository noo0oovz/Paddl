import { describe, expect, it } from 'vitest'
import { createSession } from './session'
import { highlightsNotInAwards } from './insights'
import { summarize } from './stats'
import { winnerFirstScore } from '../lib/util'
import type { Match, Session } from './types'

/**
 * The highlight tiles (best duo, hot streak, biggest win) must not depend on the order the games were recorded in: with two pairs level on top, which one was
 * recorded first used to decide who got the tile. And the biggest-win score is printed with the WINNER's score first.
 */
type G = [string, string, 'a' | 'b', number | null, number | null]
function night(names: string[], games: G[]): Session {
  const s = createSession('T', { format: 'doubles', mode: 'fair', courts: 3, target: 11, winBy2: true, cap: null, maxStreak: 3, lateJoinMedian: true, maxInRow: 0, challengerCourt: false } as never, names.map((n) => ({ name: n, level: 3.5 })), [])
  const id = (n: string) => s.players.find((p) => p.name === n)!.id
  const matches: Match[] = games.map(([a, b, w, sa, sb], i) => ({ id: 'm' + (i + 1), seq: i + 1, court: 'Court 1', a: a.split(' ').map(id), b: b.split(' ').map(id), scoreA: sa, scoreB: sb, winner: w, at: 1000 + i, ms: 600000 } as unknown as Match))
  return { ...s, matches, courts: [] }
}

describe('best duo and hot streak: level holders are all named, whatever order the games were recorded in', () => {
  // Counted by hand. Pairs A+B and E+F each play twice and win both (2-0). Nobody else plays twice together.
  const A: G[] = [['A B', 'C D', 'a', null, null], ['A B', 'G H', 'a', null, null], ['E F', 'C G', 'a', null, null], ['E F', 'D H', 'a', null, null]]
  const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
  const pairs = (s: Session, ds: { ids: [string, string] }[]) => ds.map((d) => d.ids.map((i) => s.players.find((p) => p.id === i)!.name).sort().join('+')).sort()

  it('both 2-0 pairs are returned, in the same order for either recording order', () => {
    const one = night(names, A)
    const two = night(names, [...A].reverse())
    expect(pairs(one, summarize(one).bestDuos)).toEqual(['A+B', 'E+F'])
    expect(pairs(two, summarize(two).bestDuos)).toEqual(['A+B', 'E+F'])
    // the single "best duo" is the same pair in both orders, because the order of the table decides, never the order of recording
    const first = (s: Session) => pairs(s, [summarize(s).bestDuo!])[0]
    expect(first(one)).toBe(first(two))
  })
  it('the tile names every tied pair and says so', () => {
    const s = night(names, [...A].reverse())
    const tiles = highlightsNotInAwards(s)
    const duo = tiles.find((h) => h.key === 'duo')
    // on this night no award names the pairs (each played together only twice), so the tile must exist: no "if it happens to be there"
    expect(duo, 'the best-duo tile exists').toBeTruthy()
    expect(duo!.value).toContain('A & B')
    expect(duo!.value).toContain('E & F')
    expect(duo!.label).toBe('Best duos')
    expect(duo!.sub).toBe('2–0 together (tied)')
    const hot = tiles.find((h) => h.key === 'streak')
    expect(hot, 'the hot-streak tile exists').toBeTruthy()
    expect(hot!.value.split(', ').sort()).toEqual(['A', 'B', 'E', 'F'])
    expect(hot!.sub).toBe('2 in a row (tied)')
  })
  it('a single best pair is still shown as one pair, with no "tied"', () => {
    const s = night(names, [['A B', 'C D', 'a', null, null], ['A B', 'G H', 'a', null, null], ['E F', 'C G', 'a', null, null]])
    const sum = summarize(s)
    expect(sum.bestDuos).toHaveLength(1)
    expect(pairs(s, sum.bestDuos)).toEqual(['A+B'])
  })
  it('every player level on the longest streak is returned, not just the first one', () => {
    // A and B win games 1 and 2 together (a 2-win streak each); nobody else wins twice in a row
    const s = night(names, [['A B', 'C D', 'a', null, null], ['A B', 'E F', 'a', null, null], ['G H', 'C D', 'b', null, null]])
    const sum = summarize(s)
    const names2 = sum.hotStreaks.map((r) => r.name).sort()
    expect(names2).toEqual(['A', 'B'])
    expect(sum.hotStreak?.longestStreak).toBe(2)
    const rev = night(names, [...[['A B', 'C D', 'a', null, null], ['A B', 'E F', 'a', null, null], ['G H', 'C D', 'b', null, null]] as G[]].reverse())
    // recorded the other way round the streaks are different games, but the tile must still name only real holders
    for (const r of summarize(rev).hotStreaks) expect(r.longestStreak).toBe(summarize(rev).hotStreaks[0].longestStreak)
  })
  it('no hot streak under 2 wins in a row', () => {
    const s = night(names, [['A B', 'C D', 'a', null, null], ['C D', 'E F', 'a', null, null], ['E F', 'A B', 'a', null, null]])
    expect(summarize(s).hotStreaks).toEqual([])
    expect(summarize(s).hotStreak).toBeNull()
  })
})

describe('biggest win: the winner\'s score comes first', () => {
  it('a win by side B printed as 11–3, not 3–11', () => {
    expect(winnerFirstScore({ scoreA: 3, scoreB: 11, winner: 'b' })).toBe('11–3')
    expect(winnerFirstScore({ scoreA: 11, scoreB: 3, winner: 'a' })).toBe('11–3')
  })
  it('no score gives nothing to print', () => {
    expect(winnerFirstScore({ scoreA: null, scoreB: null, winner: 'a' })).toBe('')
    expect(winnerFirstScore({ scoreA: 5, scoreB: null, winner: 'a' })).toBe('')
  })
  it('summarize picks the game with the biggest margin whichever side won it, and the tile reads winners first', () => {
    const s = night(['A', 'B', 'C', 'D'], [['A B', 'C D', 'a', 11, 9], ['A B', 'C D', 'b', 2, 11]])
    const sum = summarize(s)
    expect(sum.biggestWin?.id).toBe('m2')
    expect(winnerFirstScore(sum.biggestWin!)).toBe('11–2')
  })
})
