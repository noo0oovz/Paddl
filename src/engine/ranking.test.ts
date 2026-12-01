import { describe, expect, it } from 'vitest'
import * as S from './session'
import { isScoredSession } from './ranking'
import { placesOf, podiumOf, standings, tieNote, tieSizes } from './stats'
import type { Session } from './types'

/**
 * The ranking rules, one clearly named test per rule. Every expected ranking below is worked out BY HAND (the arithmetic is in the comments);
 * nothing is derived by calling the engine. Games are written directly as match records (the same shape the engine stores), so each player's
 * record and who faced whom are exact. Most fixtures are singles (one player a side) so the arithmetic is easy to follow; the partner tests
 * use doubles.
 *
 * Mode A (no scores): 1 total wins, 2 win %, 3 head-to-head wins, 4 head-to-head win %, 5 shared place.
 * Mode B (every finished game has both scores): 1 wins, 2 win %, 3 h2h wins, 4 overall point difference, 5 h2h point difference, 6 points scored, 7 shared.
 *
 * "Can it fail" approach: no engine copy is edited. Each key test asserts the PRECONDITIONS of its fixture (records, via an independent tally in
 * this file) and a CONTROL: a statement that the wrong rule would have produced a different order for this very fixture.
 */

type Side = string | string[]
interface G { id?: string; a: string[]; b: string[]; winner: 'a' | 'b' | null; scoreA: number | null; scoreB: number | null }
const sides = (x: Side) => (Array.isArray(x) ? x : [x])
/** `win(a, b)`: side a beat side b. `pts` is [winner's points, loser's points]. */
const win = (a: Side, b: Side, pts?: [number, number], id?: string): G =>
  ({ id, a: sides(a), b: sides(b), winner: 'a', scoreA: pts ? pts[0] : null, scoreB: pts ? pts[1] : null })
/** A game that has not finished (no winner). It may carry scores; they must not count. */
const open = (a: Side, b: Side, pts?: [number, number]): G =>
  ({ a: sides(a), b: sides(b), winner: null, scoreA: pts ? pts[0] : null, scoreB: pts ? pts[1] : null })

function withGames(s: Session, games: G[]): Session {
  const ids = Object.fromEntries(s.players.map((p) => [p.name, p.id]))
  const id = (n: string) => { if (!ids[n]) throw new Error('unknown player ' + n); return ids[n] }
  return {
    ...s,
    matches: games.map((g, i) => ({
      id: g.id ?? 'm' + (i + 1), seq: i + 1, court: s.courts[0].name,
      a: g.a.map(id), b: g.b.map(id), scoreA: g.scoreA, scoreB: g.scoreB, winner: g.winner, at: 1000 + i, ms: 60000,
    })),
    seq: games.length,
  }
}
function sessionFrom(names: string[], games: G[]): Session {
  return withGames(S.createSession('t', { courts: 1, format: 'doubles', mode: 'fair' }, names.map((name) => ({ name }))), games)
}
function teamsFrom(pairs: [string, string][], games: G[]): Session {
  return withGames(S.createSession('t', { courts: 1, format: 'teams', mode: 'fair' }, [], pairs.map(([x, y]) => [{ name: x }, { name: y }])), games)
}

/** name -> place, from the real table. */
function places(s: Session): Record<string, number> {
  const rows = standings(s)
  const p = placesOf(rows)
  return Object.fromEntries(rows.map((r, i) => [r.name, p[i]]))
}
/** Independent [wins, losses] tally written here (not the engine), used for fixture preconditions. */
function tally(games: G[], name: string): [number, number] {
  let w = 0, l = 0
  for (const g of games) {
    if (g.winner === null) continue
    const side = g.a.includes(name) ? 'a' : g.b.includes(name) ? 'b' : null
    if (!side) continue
    if (g.winner === side) w++
    else l++
  }
  return [w, l]
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
describe('1 total wins ranks first', () => {
  it('a round robin of five with five different win totals ranks Z, Y, X, W, V (whatever the names or sign-up order)', () => {
    // Z beats everyone: 4-0. Y beats X, W, V: 3-1. X beats W, V: 2-2. W beats V: 1-3. V: 0-4. Wins 4,3,2,1,0.
    const games = [
      win('Z', 'Y'), win('Z', 'X'), win('Z', 'W'), win('Z', 'V'),
      win('Y', 'X'), win('Y', 'W'), win('Y', 'V'),
      win('X', 'W'), win('X', 'V'),
      win('W', 'V'),
    ]
    expect(['Z', 'Y', 'X', 'W', 'V'].map((n) => tally(games, n)[0])).toEqual([4, 3, 2, 1, 0])
    const expected = { Z: 1, Y: 2, X: 3, W: 4, V: 5 }
    // sign-up order is V,W,X,Y,Z (best player last), so a sign-up or name fallback would give the reverse order
    expect(places(sessionFrom(['V', 'W', 'X', 'Y', 'Z'], games))).toEqual(expected)
    expect(places(sessionFrom(['V', 'W', 'X', 'Y', 'Z'], [...games].reverse()))).toEqual(expected)
    expect(standings(sessionFrom(['V', 'W', 'X', 'Y', 'Z'], games)).map((r) => r.name)).toEqual(['Z', 'Y', 'X', 'W', 'V'])
  })
})

describe('2 win percentage, and total wins before win percentage', () => {
  it('same wins, different win %: 5-1 ranks above 5-4 (and the player with more games does not win the tie)', () => {
    // Zed: beats Rob x3, beats Sam x2, loses to Rob x1            -> 5-1  (5/6 = 83.3%)
    // Amy: beats Rob x2, beats Sam x3, loses to Rob x2, to Sam x2 -> 5-4  (5/9 = 55.6%)
    // Rob: wins = 1 (vs Zed) + 2 (vs Amy) = 3; losses = 3 (Zed) + 2 (Amy) = 5 -> 3-5.   Sam: wins 2 (vs Amy); losses 2 (Zed) + 3 (Amy) = 5 -> 2-5.
    // Zed and Amy never met. Wins 5,5,3,2: Zed and Amy are level on wins, so win % decides: Zed 1, Amy 2, Rob 3, Sam 4.
    const games = [
      win('Zed', 'Rob'), win('Zed', 'Rob'), win('Zed', 'Rob'), win('Zed', 'Sam'), win('Zed', 'Sam'), win('Rob', 'Zed'),
      win('Amy', 'Rob'), win('Amy', 'Rob'), win('Amy', 'Sam'), win('Amy', 'Sam'), win('Amy', 'Sam'),
      win('Rob', 'Amy'), win('Rob', 'Amy'), win('Sam', 'Amy'), win('Sam', 'Amy'),
    ]
    expect([tally(games, 'Zed'), tally(games, 'Amy'), tally(games, 'Rob'), tally(games, 'Sam')]).toEqual([[5, 1], [5, 4], [3, 5], [2, 5]])
    const s = sessionFrom(['Amy', 'Rob', 'Sam', 'Zed'], games)
    expect(places(s)).toEqual({ Zed: 1, Amy: 2, Rob: 3, Sam: 4 })
    // CONTROL: without a win % step Zed and Amy would SHARE a place (equal wins, never met). They do not.
    // Fallbacks that could otherwise masquerade as a win-% rule would give Amy first: she has more games (9 v 6) and sorts first alphabetically.
    expect(standings(s).map((r) => r.name).slice(0, 2)).toEqual(['Zed', 'Amy'])
  })

  it('total wins beats win %: 6-4 (60%) ranks above 5-0 (100%)', () => {
    // Perfect beats X five times: 5-0 (100%). Big beats X six times and loses to X four times: 6-4 (60%). X: wins 4; losses 5 + 6 = 11 -> 4-11.
    // Wins: Big 6 > Perfect 5 > X 4. Win %-first would put Perfect (100%) above Big (60%); wins-first puts Big first.
    const games = [
      ...Array.from({ length: 5 }, () => win('Perfect', 'X')),
      ...Array.from({ length: 6 }, () => win('Big', 'X')),
      ...Array.from({ length: 4 }, () => win('X', 'Big')),
    ]
    expect([tally(games, 'Perfect'), tally(games, 'Big'), tally(games, 'X')]).toEqual([[5, 0], [6, 4], [4, 11]])
    // CONTROL (the fixture really is one where the two rules disagree): the percentages are in the opposite order to the wins.
    expect(5 / 5).toBeGreaterThan(6 / 10)
    expect(places(sessionFrom(['Perfect', 'Big', 'X'], games))).toEqual({ Big: 1, Perfect: 2, X: 3 })
  })

  it('win % is not smoothed: a 1-0 record is 100%, a 2-1 record is 66.7%, nothing is shrunk toward the middle', () => {
    // Equal wins is the only time % is consulted, and there a lower loss count is a higher %, so any honest percentage gives this order:
    // P 2-0 (100%), Q 2-1 (66.7%), R 2-2 (50%). Opponents: O beats nobody here, so O is 0-N and last.
    const games = [win('P', 'O'), win('P', 'O'), win('Q', 'O'), win('Q', 'O'), win('Z1', 'Q'), win('R', 'O'), win('R', 'O'), win('Z1', 'R'), win('Z2', 'R')]
    expect([tally(games, 'P'), tally(games, 'Q'), tally(games, 'R')]).toEqual([[2, 0], [2, 1], [2, 2]])
    // Z1 2-0 (beat Q, R), Z2 1-0 (beat R); wins: Z1 2, P 2, Q 2, R 2, Z2 1, O 0. Level on 2 wins: Z1 100%, P 100%, Q 66.7%, R 50%.
    // Z1 and P never met -> share 1st. Places: Z1 1, P 1, Q 3, R 4, Z2 5, O 6.
    expect(places(sessionFrom(['O', 'P', 'Q', 'R', 'Z1', 'Z2'], games))).toEqual({ Z1: 1, P: 1, Q: 3, R: 4, Z2: 5, O: 6 })
  })
})

describe('3 head-to-head between exactly two level players (Mode A)', () => {
  it('the player who beat the other ranks first, and swapping who won swaps the order', () => {
    // Zoe beat Abe. Cy beat Zoe. Abe beat Di.  Zoe 1-1, Abe 1-1, Cy 1-0, Di 0-1.
    // Wins: all of Zoe, Abe, Cy have 1; win %: Cy 100% > Zoe 50% = Abe 50%. Zoe/Abe are level on wins and % -> head-to-head: Zoe won it.
    const games = [win('Zoe', 'Abe'), win('Cy', 'Zoe'), win('Abe', 'Di')]
    expect([tally(games, 'Zoe'), tally(games, 'Abe')]).toEqual([[1, 1], [1, 1]])
    expect(places(sessionFrom(['Abe', 'Cy', 'Di', 'Zoe'], games))).toEqual({ Cy: 1, Zoe: 2, Abe: 3, Di: 4 })
    // CONTROL: flip only the meeting (Abe beat Zoe, Cy beat Abe, Zoe beat Di): records stay 1-1 and 1-1, and now Abe is ahead.
    const flipped = [win('Abe', 'Zoe'), win('Cy', 'Abe'), win('Zoe', 'Di')]
    expect([tally(flipped, 'Zoe'), tally(flipped, 'Abe')]).toEqual([[1, 1], [1, 1]])
    expect(places(sessionFrom(['Abe', 'Cy', 'Di', 'Zoe'], flipped))).toEqual({ Cy: 1, Abe: 2, Zoe: 3, Di: 4 })
  })

  it('two level players who never met share a place (no head-to-head game, nothing to separate them)', () => {
    // A beat C, B beat D, never met: both 1-0.
    expect(places(sessionFrom(['A', 'B', 'C', 'D'], [win('A', 'C'), win('B', 'D')]))).toEqual({ A: 1, B: 1, C: 3, D: 3 })
  })

  it('a 1-1 head-to-head leaves the two level', () => {
    // A beat B, B beat A: both 1-1 and 1-1 against each other.
    expect(places(sessionFrom(['A', 'B'], [win('A', 'B'), win('B', 'A')]))).toEqual({ A: 1, B: 1 })
  })
})

describe('4 head-to-head among three or more level players is a mini-league of THEIR direct games', () => {
  it('three level players are ordered by their games against each other only, not by games against outsiders', () => {
    // Games: A>B, A>C, B>C (the three), D>A x2, B>D, D>B, C>D x2 (against the outsider D).
    // A: wins A>B, A>C = 2; losses D>A x2 = 2 -> 2-2.  B: wins B>C, B>D = 2; losses A>B, D>B = 2 -> 2-2.  C: wins C>D x2 = 2; losses A>C, B>C = 2 -> 2-2.
    // D: wins D>A x2, D>B = 3; losses B>D, C>D x2 = 3 -> 3-3: D has the most wins, ranks 1st and is NOT in the tied group.
    // A, B, C level at 2 wins / 50%. Mini-league among A, B, C only: A beat B and C (2 wins), B beat C (1 win, 1 loss), C 0 wins -> A, B, C.
    const games = [win('A', 'B'), win('A', 'C'), win('B', 'C'), win('D', 'A'), win('D', 'A'), win('B', 'D'), win('D', 'B'), win('C', 'D'), win('C', 'D')]
    expect(['A', 'B', 'C', 'D'].map((n) => tally(games, n))).toEqual([[2, 2], [2, 2], [2, 2], [3, 3]])
    // CONTROL: if the games against D leaked into the mini-league the order would REVERSE (A lost to D twice, C beat D twice -> C > B > A).
    expect(places(sessionFrom(['A', 'B', 'C', 'D'], games))).toEqual({ D: 1, A: 2, B: 3, C: 4 })
  })

  it('level on head-to-head WINS, the head-to-head win % decides (Mode A step 4)', () => {
    // Games: A>B, B>C, C>B (the three), D>A x2, A>D, B>D, C>D, D>C (outsider D).
    // A: wins A>B, A>D = 2; losses D>A x2 = 2 -> 2-2.  B: wins B>C, B>D = 2; losses A>B, C>B = 2 -> 2-2.  C: wins C>B, C>D = 2; losses B>C, D>C = 2 -> 2-2.
    // D: wins D>A x2, D>C = 3; losses A>D, B>D, C>D = 3 -> 3-3 (first on wins).
    // Mini-league A,B,C (games A>B, B>C, C>B): wins A 1, B 1, C 1 (all equal, step 3 cannot split).
    //   h2h losses: A 0, B 2 (to A, to C), C 1 (to B).  h2h %: A 1/1 = 100%, C 1/2 = 50%, B 1/3 = 33.3%  -> A, C, B.
    const games = [win('A', 'B'), win('B', 'C'), win('C', 'B'), win('D', 'A'), win('D', 'A'), win('A', 'D'), win('B', 'D'), win('C', 'D'), win('D', 'C')]
    expect(['A', 'B', 'C', 'D'].map((n) => tally(games, n))).toEqual([[2, 2], [2, 2], [2, 2], [3, 3]])
    // CONTROL: B before C alphabetically, and with h2h wins level they would stay level; the expected order puts C above B.
    expect(places(sessionFrom(['A', 'B', 'C', 'D'], games))).toEqual({ D: 1, A: 2, C: 3, B: 4 })
  })
})

describe('5 a circular head-to-head leaves the units equal at that step', () => {
  it('Mode A: A beat B, B beat C, C beat A: all three share first place', () => {
    // Each is 1-1; each has one h2h win and one h2h loss (50%): nothing splits them.
    const s = sessionFrom(['A', 'B', 'C'], [win('A', 'B'), win('B', 'C'), win('C', 'A')])
    expect(isScoredSession(s.matches)).toBe(false)
    expect(places(s)).toEqual({ A: 1, B: 1, C: 1 })
  })

  it('Mode B: the circle stays tied at head-to-head wins and falls through to overall point difference', () => {
    // A>B 11-5, B>C 11-8, C>A 11-9.  All 1-1, h2h wins 1 each.
    // Diff: A = +6 (vs B) - 2 (vs C) = +4.  B = -6 (vs A) + 3 (vs C) = -3.  C = -3 (vs B) + 2 (vs A) = -1.  (4 - 3 - 1 = 0, a sanity check)
    // Order: A (+4), C (-1), B (-3).
    const s = sessionFrom(['A', 'B', 'C'], [win('A', 'B', [11, 5]), win('B', 'C', [11, 8]), win('C', 'A', [11, 9])])
    expect(isScoredSession(s.matches)).toBe(true)
    expect(places(s)).toEqual({ A: 1, C: 2, B: 3 })
  })

  it('Mode B: a circle whose point differences are also level falls on to total points scored', () => {
    // A>B 11-9, B>C 12-10, C>A 13-11: everyone wins by 2 once and loses by 2 once: diff 0 each; h2h diff is 0 each as well.
    // Points scored: A = 11 + 11 = 22, B = 9 + 12 = 21, C = 10 + 13 = 23.  Order: C (23), A (22), B (21).
    const s = sessionFrom(['A', 'B', 'C'], [win('A', 'B', [11, 9]), win('B', 'C', [12, 10]), win('C', 'A', [13, 11])])
    expect(places(s)).toEqual({ C: 1, A: 2, B: 3 })
  })
})

describe('6 head-to-head with rotating partners: only OPPOSING games count', () => {
  it('two level players who partnered twice and opposed twice (1-1) stay level; the partner games change nothing', () => {
    // Doubles. g1 X+Y beat P+Q, g2 X+Y beat P+Q (partners), g3 X+P beat Y+Q, g4 Y+P beat X+Q.
    // X: W W W L = 3-1.  Y: W W L W = 3-1.  P: L L W W = 2-2.  Q: L L L L = 0-4.
    // X v Y opposed only in g3 (X won) and g4 (Y won): 1-1, tied. Partner games g1, g2 are not head-to-head games.
    const games = [win(['X', 'Y'], ['P', 'Q']), win(['X', 'Y'], ['P', 'Q']), win(['X', 'P'], ['Y', 'Q']), win(['Y', 'P'], ['X', 'Q'])]
    expect(['X', 'Y', 'P', 'Q'].map((n) => tally(games, n))).toEqual([[3, 1], [3, 1], [2, 2], [0, 4]])
    expect(places(sessionFrom(['X', 'Y', 'P', 'Q'], games))).toEqual({ X: 1, Y: 1, P: 3, Q: 4 })
  })

  it('a single opposing game decides a pair that also partnered: X beat Y once, partnered with Y twice', () => {
    // g1, g2 X+Y beat P+Q (partners); g3 X+P beat Y+Q (opposed: X beat Y); g4 Y+P beat Q+R (R is a spare); g5 R+Q beat X+P.
    // X: W W W L = 3-1.  Y: W W L W = 3-1.  Level. Only X v Y opposed game: g3 (X won) -> X ahead of Y.
    // P: L L W W L = 2-3.  Q: L L L L W = 1-4.  R: L W = 1-1... (R: g4 L, g5 W).  Wins: X 3, Y 3, P 2, R 1, Q 1.
    // Y: 3-1 (75%) vs X: 3-1 (75%): level, so head-to-head X>Y: X 1st, Y 2nd.  P: 2 wins, 3rd.  R 1-1 (50%) 4th, Q 1-4 5th.
    const games = [
      win(['X', 'Y'], ['P', 'Q']), win(['X', 'Y'], ['P', 'Q']), win(['X', 'P'], ['Y', 'Q']), win(['Y', 'P'], ['Q', 'R']), win(['R', 'Q'], ['X', 'P']),
    ]
    expect(['X', 'Y', 'P', 'Q', 'R'].map((n) => tally(games, n))).toEqual([[3, 1], [3, 1], [2, 3], [1, 4], [1, 1]])
    // CONTROL: Y sorts after X alphabetically and played the same number of games, so only the opposed game can put X first (a shared place would be 1,1).
    expect(places(sessionFrom(['Y', 'X', 'P', 'Q', 'R'], games))).toEqual({ X: 1, Y: 2, P: 3, R: 4, Q: 5 })
  })

  it('two level players who only ever PARTNERED have no head-to-head: Mode A shares the place, Mode B goes to point difference', () => {
    // g1 X+Y beat P+Q; g2 X beat R; g3 Y beat S.  X and Y are both 2-0 and were never opposed -> head-to-head is skipped.
    // Mode A: X, Y share 1st.  P, Q, R, S are all 0-1 and never opposed each other (P+Q were partners) -> share 3rd.
    const a = sessionFrom(['X', 'Y', 'P', 'Q', 'R', 'S'], [win(['X', 'Y'], ['P', 'Q']), win('X', 'R'), win('Y', 'S')])
    expect(places(a)).toEqual({ X: 1, Y: 1, P: 3, Q: 3, R: 3, S: 3 })
    // Mode B scores: g1 11-5 (X+Y +6 each, P+Q -6 each), g2 X>R 11-9 (X +2, R -2), g3 Y>S 11-1 (Y +10, S -10).
    // X diff = 6 + 2 = +8, Y diff = 6 + 10 = +16 -> Y ahead of X (skipped head-to-head, overall difference decides; X would win a name or sign-up tie).
    // The 0-1 group: R -2, P -6, Q -6, S -10. P and Q: partners (no h2h), diff -6 each, points scored 5 each -> they share.  Places: Y1 X2 R3 P4 Q4 S6.
    const b = sessionFrom(['X', 'Y', 'P', 'Q', 'R', 'S'], [win(['X', 'Y'], ['P', 'Q'], [11, 5]), win('X', 'R', [11, 9]), win('Y', 'S', [11, 1])])
    expect(places(b)).toEqual({ Y: 1, X: 2, R: 3, P: 4, Q: 4, S: 6 })
  })
})

describe('7 point steps (Mode B): each decided at exactly its own step', () => {
  it('step 4 overall point difference: level on wins, %, never met, equal points scored; diff decides', () => {
    // Zed beat Cal 11-3 (diff +8, scored 11).  Amy beat Dee 11-9 (diff +2, scored 11).  Never met, both 1-0, points scored equal (11 v 11).
    // Cal -8, Dee -2.  Order: Zed (+8), Amy (+2), Dee (-2), Cal (-8).
    const games = [win('Zed', 'Cal', [11, 3]), win('Amy', 'Dee', [11, 9])]
    expect(places(sessionFrom(['Amy', 'Cal', 'Dee', 'Zed'], games))).toEqual({ Zed: 1, Amy: 2, Dee: 3, Cal: 4 })
    // CONTROL: the same winners with no scores are level (Mode A has no point steps), so it really is the difference that separated them.
    expect(places(sessionFrom(['Amy', 'Cal', 'Dee', 'Zed'], [win('Zed', 'Cal'), win('Amy', 'Dee')]))).toEqual({ Zed: 1, Amy: 1, Cal: 3, Dee: 3 })
  })

  it('step 5 head-to-head point difference: wins, h2h wins and overall difference all level; h2h diff decides, total points would say the opposite', () => {
    // B>A 11-4, A>B 11-9, B>C 7-5, A>D 15-3.
    // B: 2-1 (beat A, C; lost to A).  A: 2-1 (beat B, D; lost to B).  Level on wins and win %.  h2h wins: 1-1, level.
    // Overall diff: B = +7 - 2 + 2 = +7;  A = -7 + 2 + 12 = +7.  Level.
    // Head-to-head diff: B = +7 - 2 = +5;  A = -5.  B ahead.
    // Points scored (the NEXT step): B = 11 + 9 + 7 = 27;  A = 4 + 11 + 15 = 30.  Total points would put A first: so it is step 5 that decided.
    // C: 0-1 (lost 7-5, diff -2).  D: 0-1 (lost 15-3, diff -12).  C and D never met -> diff: C 3rd, D 4th.
    const games = [win('B', 'A', [11, 4]), win('A', 'B', [11, 9]), win('B', 'C', [7, 5]), win('A', 'D', [15, 3])]
    expect([tally(games, 'A'), tally(games, 'B')]).toEqual([[2, 1], [2, 1]])
    expect(places(sessionFrom(['A', 'B', 'C', 'D'], games))).toEqual({ B: 1, A: 2, C: 3, D: 4 })
  })

  it('step 6 total points scored: everything before it is level', () => {
    // A beat C 11-9 (diff +2, scored 11).  B beat D 21-19 (diff +2, scored 21).  Never met.  A, B both 1-0 and +2.
    // Points scored: B 21, A 11 -> B first.  C 0-1 (-2, scored 9), D 0-1 (-2, scored 19) -> D above C.
    const games = [win('A', 'C', [11, 9]), win('B', 'D', [21, 19])]
    expect(places(sessionFrom(['A', 'B', 'C', 'D'], games))).toEqual({ B: 1, A: 2, D: 3, C: 4 })
  })

  it('a later step is NOT consulted once an earlier one separates: overall difference beats points scored', () => {
    // A beat C 11-1 (diff +10, scored 11).  B beat D 30-28 (diff +2, scored 30).  A, B never met.
    // Diff separates A (+10) from B (+2).  Points scored would say B (30 > 11): the wrong answer if step 6 were used first.
    // D 0-1 (-2, scored 28), C 0-1 (-10, scored 1): D 3rd, C 4th.
    const games = [win('A', 'C', [11, 1]), win('B', 'D', [30, 28])]
    expect(places(sessionFrom(['A', 'B', 'C', 'D'], games))).toEqual({ A: 1, B: 2, D: 3, C: 4 })
  })

  it('a later step is NOT consulted once an earlier one separates: head-to-head wins beat overall difference and points scored', () => {
    // A>B 11-9, A>C 11-9, D>A 11-2, B>C 11-0, B>D 11-0.
    // A: W W L = 2-1.  B: L W W = 2-1.  C: 0-2.  D: W (vs A) L (vs B) = 1-1.   A and B level on wins (2) and % (66.7%).
    // Head-to-head: A beat B -> A ahead (step 3).  Overall diff: A = +2 +2 -9 = -5;  B = -2 +11 +11 = +20.  Points scored: A 11+11+2 = 24; B 9+11+11 = 31.
    // So diff and points would BOTH put B first; the head-to-head win decides before they are asked.  D (1 win) 3rd, C 4th.
    const games = [win('A', 'B', [11, 9]), win('A', 'C', [11, 9]), win('D', 'A', [11, 2]), win('B', 'C', [11, 0]), win('B', 'D', [11, 0])]
    expect([tally(games, 'A'), tally(games, 'B'), tally(games, 'C'), tally(games, 'D')]).toEqual([[2, 1], [2, 1], [0, 2], [1, 1]])
    expect(places(sessionFrom(['A', 'B', 'C', 'D'], games))).toEqual({ A: 1, B: 2, D: 3, C: 4 })
  })
})

describe('8 identical statistics share a place (competition ranking)', () => {
  it('1, 2, 2, 2, 5: a three-way circle in second place', () => {
    // P beats Q, R, S, T: 4-0.  Q>R, R>S, S>Q.  Q: W (R) L (P, S) = 1-2.  R: W (S) L (P, Q) = 1-2.  S: W (Q) L (P, R) = 1-2.  T: 0-1.
    // Q, R, S level (1 win, 33.3%) and circular head-to-head -> share 2nd.  T has 0 wins -> 5th (the next place after three shared 2nds is 5).
    const s = sessionFrom(['P', 'Q', 'R', 'S', 'T'], [win('P', 'Q'), win('P', 'R'), win('P', 'S'), win('P', 'T'), win('Q', 'R'), win('R', 'S'), win('S', 'Q')])
    expect(places(s)).toEqual({ P: 1, Q: 2, R: 2, S: 2, T: 5 })
    expect(placesOf(standings(s))).toEqual([1, 2, 2, 2, 5])
  })

  it('1, 1, 3, 4, 4: a tie for first and a tie for last', () => {
    // A beat D, E: 2-0.  B beat D, E: 2-0 (A and B never met -> shared 1st).  C beat D: 1-0 -> 3rd.
    // D lost to A, B, C: 0-3.  E lost to A, B: 0-2.  D and E: 0 wins and 0% each, never met -> share 4th.
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E'], [win('A', 'D'), win('A', 'E'), win('B', 'D'), win('B', 'E'), win('C', 'D')])
    expect(places(s)).toEqual({ A: 1, B: 1, C: 3, D: 4, E: 4 })
    expect(placesOf(standings(s))).toEqual([1, 1, 3, 4, 4])
  })

  it('1, 2, 2, 4, 5: a tie in the middle with distinct places either side', () => {
    // A beat B, C, D: 3-0.  B beat D, E and lost to A: 2-1.  C beat D, E and lost to A: 2-1 (B and C never met -> shared 2nd).
    // D beat E: wins 1; losses to A, B, C: 1-3.  E: 0-3 (lost to B, C, D).  Wins 3,2,2,1,0 -> places 1,2,2,4,5.
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E'], [
      win('A', 'B'), win('A', 'C'), win('A', 'D'), win('B', 'D'), win('B', 'E'), win('C', 'D'), win('C', 'E'), win('D', 'E'),
    ])
    expect(places(s)).toEqual({ A: 1, B: 2, C: 2, D: 4, E: 5 })
    expect(placesOf(standings(s))).toEqual([1, 2, 2, 4, 5])
  })
})

describe('9 players with no finished game', () => {
  it('rank below everyone who has one and share a place with each other (Mode A)', () => {
    // A beat B. A 1-0, B 0-1, C, D, E have no game. Places: A 1, B 2, then C, D, E share 3rd.
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E'], [win('A', 'B')])
    expect(places(s)).toEqual({ A: 1, B: 2, C: 3, D: 3, E: 3 })
  })

  it('the same holds in Mode B', () => {
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E'], [win('A', 'B', [11, 5])])
    expect(places(s)).toEqual({ A: 1, B: 2, C: 3, D: 3, E: 3 })
  })

  it('a session where nobody has played does not crash, and everybody shares the one place', () => {
    const s = sessionFrom(['A', 'B', 'C'], [])
    expect(() => standings(s)).not.toThrow()
    expect(places(s)).toEqual({ A: 1, B: 1, C: 1 })
    expect(() => podiumOf(standings(s))).not.toThrow()
    expect(podiumOf(standings(s))).toEqual([])
    expect(() => tieNote(standings(s))).not.toThrow()
  })

  it('a session with no players, and a session with only unfinished games, do not crash', () => {
    expect(standings(sessionFrom([], []))).toEqual([])
    const s = sessionFrom(['A', 'B'], [open('A', 'B')])
    expect(places(s)).toEqual({ A: 1, B: 1 })
  })

  it('a player with only a loss ranks above a player with no games, and nothing divides by zero', () => {
    // W beat L. W 1-0 (100%), L 0-1 (0%), N no games (0 of 0: never a NaN).
    const rows = standings(sessionFrom(['W', 'L', 'N'], [win('W', 'L')]))
    expect(rows.map((r) => r.name)).toEqual(['W', 'L', 'N'])
    expect(placesOf(rows)).toEqual([1, 2, 3])
    for (const r of rows) {
      expect(Number.isFinite(r.winPct)).toBe(true)
      expect((r.rank ?? []).every((n) => Number.isFinite(n))).toBe(true)
    }
  })
})

describe('10 editing and deleting a game recomputes the ranking every time', () => {
  it('winner edits, then deletes, then un-finishing a game: assert after EVERY change', () => {
    // m1 A>B, m2 A>C, m3 B>C.
    let s = sessionFrom(['A', 'B', 'C'], [win('A', 'B'), win('A', 'C'), win('B', 'C')])
    // start: A 2-0, B 1-1, C 0-2.
    expect(places(s)).toEqual({ A: 1, B: 2, C: 3 })
    // m3 -> C beat B: A 2-0; B lost m1 and m3 = 0-2; C lost m2, won m3 = 1-1.
    s = S.editMatch(s, 'm3', { winner: 'b', scoreA: null, scoreB: null })
    expect(places(s)).toEqual({ A: 1, C: 2, B: 3 })
    // m2 -> C beat A: A won m1, lost m2 = 1-1; B 0-2; C won m2 and m3 = 2-0.
    s = S.editMatch(s, 'm2', { winner: 'b', scoreA: null, scoreB: null })
    expect(places(s)).toEqual({ C: 1, A: 2, B: 3 })
    // m3 back to B beat C: games A>B, C>A, B>C: a circle, everyone 1-1, all level.
    s = S.editMatch(s, 'm3', { winner: 'a', scoreA: null, scoreB: null })
    expect(places(s)).toEqual({ A: 1, B: 1, C: 1 })
    // delete m1: remaining C>A, B>C. B 1-0 (100%), C 1-1 (50%), A 0-1.
    s = S.deleteMatch(s, 'm1')
    expect(places(s)).toEqual({ B: 1, C: 2, A: 3 })
    // m3 loses its winner (un-finished): only C>A counts: C 1-0, A 0-1, B no finished game -> last.
    s = S.editMatch(s, 'm3', { winner: null, scoreA: null, scoreB: null })
    expect(places(s)).toEqual({ C: 1, A: 2, B: 3 })
    // delete the unfinished m3: nothing changes.
    s = S.deleteMatch(s, 'm3')
    expect(places(s)).toEqual({ C: 1, A: 2, B: 3 })
    // delete the last game: nobody has played, everyone shares the place.
    s = S.deleteMatch(s, 'm2')
    expect(places(s)).toEqual({ A: 1, B: 1, C: 1 })
  })

  it('adding and removing scores switches between Mode A and Mode B; a half-entered score never counts; assert after every change', () => {
    // m1 A>C, m2 B>D, no scores.  A, B 1-0 and never met; C, D 0-1.
    let s = sessionFrom(['A', 'B', 'C', 'D'], [win('A', 'C'), win('B', 'D')])
    expect(places(s)).toEqual({ A: 1, B: 1, C: 3, D: 3 })
    // score only m1 (11-3): m2 still has none, so the night is mixed -> Mode A, nothing changes.
    s = S.editMatch(s, 'm1', { winner: 'a', scoreA: 11, scoreB: 3 })
    expect(places(s)).toEqual({ A: 1, B: 1, C: 3, D: 3 })
    // score m2 (11-9): every finished game scored -> Mode B. Diff: A +8, B +2, D -2, C -8.
    s = S.editMatch(s, 'm2', { winner: 'a', scoreA: 11, scoreB: 9 })
    expect(places(s)).toEqual({ A: 1, B: 2, D: 3, C: 4 })
    // remove half of m2's score (11, null): that game no longer has both scores -> Mode A again.
    s = S.editMatch(s, 'm2', { winner: 'a', scoreA: 11, scoreB: null })
    expect(places(s)).toEqual({ A: 1, B: 1, C: 3, D: 3 })
    // remove both scores from m2: still Mode A.
    s = S.editMatch(s, 'm2', { winner: 'a', scoreA: null, scoreB: null })
    expect(places(s)).toEqual({ A: 1, B: 1, C: 3, D: 3 })
    // m2: D beat B 9-11 (the winner changes and the scores come back): A 1-0 +8, D 1-0 +2, B 0-1 -2, C 0-1 -8.
    s = S.editMatch(s, 'm2', { winner: 'b', scoreA: 9, scoreB: 11 })
    expect(places(s)).toEqual({ A: 1, D: 2, B: 3, C: 4 })
    // delete m1: only D>B 11-9 remains (scored): D 1, B 2, A and C have no game -> share 3rd.
    s = S.deleteMatch(s, 'm1')
    expect(places(s)).toEqual({ D: 1, B: 2, A: 3, C: 3 })
    // delete m2: nobody has played.
    s = S.deleteMatch(s, 'm2')
    expect(places(s)).toEqual({ A: 1, B: 1, C: 1, D: 1 })
  })
})

describe('11 competition ranking with skipped positions, as the page reads it', () => {
  it('1, 2, 2, 2, 5: tie sizes, podium and the note all agree (the numbers after a tie are skipped, never reused)', () => {
    const s = sessionFrom(['P', 'Q', 'R', 'S', 'T'], [win('P', 'Q'), win('P', 'R'), win('P', 'S'), win('P', 'T'), win('Q', 'R'), win('R', 'S'), win('S', 'Q')])
    const rows = standings(s)
    expect(placesOf(rows)).toEqual([1, 2, 2, 2, 5])
    expect(placesOf(rows)).not.toEqual([1, 2, 2, 2, 3]) // dense ranking would be wrong
    expect(tieSizes(rows)).toEqual([1, 3, 3, 3, 1])
    // podium: top three PLACES with a win: P (1st) and the three 2nds; T is 5th and not shown.
    expect(podiumOf(rows).map((x) => x.place)).toEqual([1, 2, 2, 2])
    expect(tieNote(rows) ?? '').toContain('tied for 2nd')
  })

  it('1, 1, 3, 4, 4 and 1, 2, 2, 4, 5: the tie sizes and note', () => {
    const a = standings(sessionFrom(['A', 'B', 'C', 'D', 'E'], [win('A', 'D'), win('A', 'E'), win('B', 'D'), win('B', 'E'), win('C', 'D')]))
    expect(placesOf(a)).toEqual([1, 1, 3, 4, 4])
    expect(tieSizes(a)).toEqual([2, 2, 1, 2, 2])
    expect(podiumOf(a).map((x) => x.place)).toEqual([1, 1, 3])
    expect(tieNote(a) ?? '').toContain('tied for 1st and 4th')
    const b = standings(sessionFrom(['A', 'B', 'C', 'D', 'E'], [
      win('A', 'B'), win('A', 'C'), win('A', 'D'), win('B', 'D'), win('B', 'E'), win('C', 'D'), win('C', 'E'), win('D', 'E'),
    ]))
    expect(placesOf(b)).toEqual([1, 2, 2, 4, 5])
    expect(tieSizes(b)).toEqual([1, 2, 2, 1, 1])
    expect(podiumOf(b).map((x) => x.place)).toEqual([1, 2, 2])
  })
})

describe('12 mixed scoring and non-scoring nights', () => {
  it('a night with ONE unscored game is ranked as Mode A even for players whose own games were scored', () => {
    // Zed>Cal 11-3 (+8), Amy>Dee 11-9 (+2), Eve>Fay with NO score. All three winners 1-0, never met.
    // Mode A (point difference ignored): Zed, Amy, Eve share 1st; Cal, Dee, Fay (0-1) share 4th.
    const mixed = sessionFrom(['Amy', 'Cal', 'Dee', 'Eve', 'Fay', 'Zed'], [win('Zed', 'Cal', [11, 3]), win('Amy', 'Dee', [11, 9]), win('Eve', 'Fay')])
    expect(isScoredSession(mixed.matches)).toBe(false)
    expect(places(mixed)).toEqual({ Zed: 1, Amy: 1, Eve: 1, Cal: 4, Dee: 4, Fay: 4 })
    // CONTROL: give the third game a score (11-10, Eve +1) and the SAME winners are now separated by point difference (Mode B):
    // Zed +8, Amy +2, Eve +1; losers Fay -1, Dee -2, Cal -8.
    const scored = sessionFrom(['Amy', 'Cal', 'Dee', 'Eve', 'Fay', 'Zed'], [win('Zed', 'Cal', [11, 3]), win('Amy', 'Dee', [11, 9]), win('Eve', 'Fay', [11, 10])])
    expect(isScoredSession(scored.matches)).toBe(true)
    expect(places(scored)).toEqual({ Zed: 1, Amy: 2, Eve: 3, Fay: 4, Dee: 5, Cal: 6 })
  })

  it('unfinished games do not make a night "mixed" and their scores never count', () => {
    // Zed>Cal 11-3, Amy>Dee 11-9 (scored), plus an unfinished unscored Zed v Cal and an unfinished Amy v Cal that carries a 15-0 score.
    // Both unfinished games are ignored: still Mode B, and Amy keeps +2 (if the 15-0 counted, Amy would be +17 and jump above Zed).
    const s = sessionFrom(['Amy', 'Cal', 'Dee', 'Zed'], [win('Zed', 'Cal', [11, 3]), win('Amy', 'Dee', [11, 9]), open('Zed', 'Cal'), open('Amy', 'Cal', [15, 0])])
    expect(isScoredSession(s.matches)).toBe(true)
    expect(places(s)).toEqual({ Zed: 1, Amy: 2, Dee: 3, Cal: 4 })
  })
})

describe('unfinished games and duplicate records', () => {
  it('an unfinished game is ignored: its players are not ranked on it, and games played never separates anyone', () => {
    // A beat B (finished). C is in an unfinished game with A, D has no game.  C and D have no FINISHED game: both share 3rd even though C "played".
    const s = sessionFrom(['A', 'B', 'C', 'D'], [win('A', 'B'), open('C', 'A')])
    expect(places(s)).toEqual({ A: 1, B: 2, C: 3, D: 3 })
  })

  it('a match id recorded twice counts once', () => {
    // A beat B (recorded twice under the same id), C beat D once. A and C are each 1-0 and never met: they share 1st.
    // If the repeated record counted twice, A would be 2-0 and rank above C.
    const s = sessionFrom(['A', 'B', 'C', 'D'], [win('A', 'B', undefined, 'dup'), win('A', 'B', undefined, 'dup'), win('C', 'D')])
    expect(places(s)).toEqual({ A: 1, C: 1, B: 3, D: 3 })
  })
})

describe('sub-group recursion', () => {
  // Games: 1 A>B, 2 A>C, 3 D>A, 4 B>D, 5 C>B, 6 E>A, 7 B>E, 8 C>E, 9 E>C, 10 D>E, 11 E>D.
  // A: W 1,2; L 3,6 = 2-2.  B: W 4,7; L 1,5 = 2-2.  C: W 5,8; L 2,9 = 2-2.  D: W 3,10; L 4,11 = 2-2.  E: W 6,9,11; L 7,8,10 = 3-3.
  // E has three wins: 1st and outside the tied group.  A, B, C, D: 2 wins, 50%.
  const games = [
    win('A', 'B'), win('A', 'C'), win('D', 'A'), win('B', 'D'), win('C', 'B'), win('E', 'A'), win('B', 'E'), win('C', 'E'), win('E', 'C'), win('D', 'E'), win('E', 'D'),
  ]
  it('head-to-head splits {A} from {B, C, D}; those three are then ranked again by only their own games', () => {
    expect(['A', 'B', 'C', 'D', 'E'].map((n) => tally(games, n))).toEqual([[2, 2], [2, 2], [2, 2], [2, 2], [3, 3]])
    // Step 3 among A, B, C, D (games 1-5 only): A beat B and C, lost to D = 2 wins; B beat D = 1; C beat B = 1; D beat A = 1. -> {A} then {B, C, D}.
    // Restart for {B, C, D} using only games among them (4: B>D, 5: C>B): B 1 win, C 1 win, D 0 -> {B, C} then {D}.
    // Restart for {B, C}: game 5, C>B -> C then B.     Final: E, A, C, B, D.
    // CONTROL: had the three kept the percentages from the FULL group (win % against all four: B 1/3, C 1/2, D 1/2), C and D would be level and
    // ABOVE B. The restart puts D below B and C above B, and nobody shares a place.
    const p = places(sessionFrom(['A', 'B', 'C', 'D', 'E'], games))
    expect(p).toEqual({ E: 1, A: 2, C: 3, B: 4, D: 5 })
    expect(p.D).toBeGreaterThan(p.B)
    expect(p.C).not.toBe(p.D)
  })
})

describe('determinism and what never decides', () => {
  const fixtures: Record<string, { names: string[]; games: G[]; expected: Record<string, number> }> = {
    'sub-group fixture (Mode A, no ties)': {
      names: ['A', 'B', 'C', 'D', 'E'],
      games: [win('A', 'B'), win('A', 'C'), win('D', 'A'), win('B', 'D'), win('C', 'B'), win('E', 'A'), win('B', 'E'), win('C', 'E'), win('E', 'C'), win('D', 'E'), win('E', 'D')],
      expected: { E: 1, A: 2, C: 3, B: 4, D: 5 },
    },
    'three-way circle for 2nd (Mode A, shared places)': {
      names: ['P', 'Q', 'R', 'S', 'T'],
      games: [win('P', 'Q'), win('P', 'R'), win('P', 'S'), win('P', 'T'), win('Q', 'R'), win('R', 'S'), win('S', 'Q')],
      expected: { P: 1, Q: 2, R: 2, S: 2, T: 5 },
    },
    'head-to-head point difference fixture (Mode B)': {
      names: ['A', 'B', 'C', 'D'],
      games: [win('B', 'A', [11, 4]), win('A', 'B', [11, 9]), win('B', 'C', [7, 5]), win('A', 'D', [15, 3])],
      expected: { B: 1, A: 2, C: 3, D: 4 },
    },
  }
  const relabel = (g: G, f: (n: string) => string): G => ({ ...g, a: g.a.map(f), b: g.b.map(f) })

  for (const [label, fx] of Object.entries(fixtures)) {
    it(`same places whatever order players and games are listed in: ${label}`, () => {
      expect(places(sessionFrom(fx.names, fx.games))).toEqual(fx.expected)
      expect(places(sessionFrom([...fx.names].reverse(), [...fx.games].reverse()))).toEqual(fx.expected)
      const rot = (xs: unknown[], k: number) => xs.slice(k).concat(xs.slice(0, k))
      expect(places(sessionFrom(rot(fx.names, 2) as string[], rot(fx.games, 3) as G[]))).toEqual(fx.expected)
    })

    it(`renaming the players (reverse alphabet) and reversing their ids changes nothing: ${label}`, () => {
      // role -> new name, chosen so alphabetical order is the OPPOSITE of the roles' order
      const map = Object.fromEntries([...fx.names].map((n, i) => [n, String.fromCharCode(90 - i) + 'ex' + n.toLowerCase()]))
      const back = Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k]))
      const named = places(sessionFrom([...fx.names].reverse().map((n) => map[n]), fx.games.map((g) => relabel(g, (n) => map[n]))))
      expect(Object.fromEntries(Object.entries(named).map(([n, p]) => [back[n], p]))).toEqual(fx.expected)
    })
  }

  it('the time a game ended and the number of games played never separate two level players', () => {
    // A beat C, B beat D: A and B level. B also has an extra UNFINISHED game (so B has played more) and a later finish time. Still share 1st.
    const s = sessionFrom(['A', 'B', 'C', 'D', 'E'], [win('A', 'C'), win('B', 'D'), open('B', 'E')])
    const late = { ...s, matches: s.matches.map((m, i) => ({ ...m, at: 9999 - i * 1000 })) }
    expect(places(s)).toEqual({ A: 1, B: 1, C: 3, D: 3, E: 5 })
    expect(places(late)).toEqual({ A: 1, B: 1, C: 3, D: 3, E: 5 })
  })
})

describe('Fixed teams: a team is one unit', () => {
  it('level teams are split by the games where one team faced the other; players are not ranked individually', () => {
    // B>A, A>C, B>D, A>D, C>B (teams). A: W (C), W (D), L (B) = 2-1.  B: W (A), W (D), L (C) = 2-1.  C: W (B), L (A) = 1-1.  D: 0-2.
    // A and B level (2 wins, 66.7%); B beat A head-to-head -> B ahead.  C 3rd (1 win), D 4th.
    const games = [
      win(['B1', 'B2'], ['A1', 'A2']), win(['A1', 'A2'], ['C1', 'C2']), win(['B1', 'B2'], ['D1', 'D2']), win(['A1', 'A2'], ['D1', 'D2']), win(['C1', 'C2'], ['B1', 'B2']),
    ]
    const s = teamsFrom([['A1', 'A2'], ['B1', 'B2'], ['C1', 'C2'], ['D1', 'D2']], games)
    expect(standings(s)).toHaveLength(4) // four teams, not eight players
    // CONTROL: A sorts first alphabetically and was listed first; only the head-to-head can put B above it.
    expect(places(s)).toEqual({ 'B1 & B2': 1, 'A1 & A2': 2, 'C1 & C2': 3, 'D1 & D2': 4 })
  })

  it('teams in a scored night are ranked by point difference when level', () => {
    // Team A beat C 11-3 (+8), team B beat D 11-9 (+2); A and B 1-0 and never met.  Order A, B, D (-2), C (-8).
    const s = teamsFrom([['A1', 'A2'], ['B1', 'B2'], ['C1', 'C2'], ['D1', 'D2']], [win(['A1', 'A2'], ['C1', 'C2'], [11, 3]), win(['B1', 'B2'], ['D1', 'D2'], [11, 9])])
    expect(places(s)).toEqual({ 'A1 & A2': 1, 'B1 & B2': 2, 'D1 & D2': 3, 'C1 & C2': 4 })
    // CONTROL: unscored, the two winners share a place.
    const a = teamsFrom([['A1', 'A2'], ['B1', 'B2'], ['C1', 'C2'], ['D1', 'D2']], [win(['A1', 'A2'], ['C1', 'C2']), win(['B1', 'B2'], ['D1', 'D2'])])
    expect(places(a)).toEqual({ 'A1 & A2': 1, 'B1 & B2': 1, 'C1 & C2': 3, 'D1 & D2': 3 })
  })
})


describe('a game stored twice is one game, in the numbers the table shows as well as in the ranking', () => {
  it('a repeated match id does not inflate wins, losses, win % or points', () => {
    // A beat B 11-5 under id "dup", and that record is stored twice. C beat D 11-9 once.
    // Counted once: A 1-0, B 0-1 (+6 / -6). Counted twice (the bug): A 2-0, B 0-2 (+12 / -12).
    const s = sessionFrom(['A', 'B', 'C', 'D'], [win('A', 'B', [11, 5], 'dup'), win('A', 'B', [11, 5], 'dup'), win('C', 'D', [11, 9], 'x')])
    const row = (n: string) => standings(s).find((r) => r.name === n)!
    expect([row('A').wins, row('A').losses]).toEqual([1, 0])
    expect([row('B').wins, row('B').losses]).toEqual([0, 1])
    expect(row('A').played).toBe(1)
    expect(row('A').winPct).toBe(1)
    expect([row('A').pf, row('A').pa, row('A').diff]).toEqual([11, 5, 6])
    expect(row('B').diff).toBe(-6)
    // the control: the same fixture without the repeat gives the same rows, so the repeat changed nothing
    const once = sessionFrom(['A', 'B', 'C', 'D'], [win('A', 'B', [11, 5], 'dup'), win('C', 'D', [11, 9], 'x')])
    for (const n of ['A', 'B', 'C', 'D']) {
      const x = standings(once).find((r) => r.name === n)!
      expect([row(n).wins, row(n).losses, row(n).played, row(n).pf, row(n).pa]).toEqual([x.wins, x.losses, x.played, x.pf, x.pa])
    }
  })

  it('the table and the ranking use the same record: players level in the table share a place, players who differ do not', () => {
    // A beat B twice under one id and C beat D twice under different ids. Honest records: A 1-0 and C 2-0, so C is first and A second.
    // With the bug the table would show A 2-0, level with C, while the ranking (which counts the id once) put C ahead.
    const s = sessionFrom(['A', 'B', 'C', 'D'], [win('A', 'B', undefined, 'same'), win('A', 'B', undefined, 'same'), win('C', 'D'), win('C', 'D')])
    const rows = standings(s), p = placesOf(rows)
    const at = (n: string) => rows.findIndex((r) => r.name === n)
    expect(rows[at('A')].wins).toBe(1)
    expect(rows[at('C')].wins).toBe(2)
    expect(p[at('C')]).toBe(1)
    expect(p[at('A')]).toBe(2)
  })

  it('a copy that finished is kept over a copy of the same game that did not', () => {
    const s = sessionFrom(['A', 'B'], [open('A', 'B'), win('A', 'B', undefined, 'm1')])
    // the first record (id m1, no winner) and the second (id m1, A won) are one game, and it finished
    expect(standings(s).find((r) => r.name === 'A')!.wins).toBe(1)
  })
})
