import { describe, expect, it } from 'vitest'
import { TAP_ARM_MS, gameIsArmed } from './util'

/**
 * A result tap on a game that has JUST started is ignored (a double tap lands on the next game's button). A start time well in the future is not "just
 * started": it was recorded with a different clock, and the one-tap winner button silently did nothing until the clock caught up.
 */
describe('gameIsArmed: the one-tap winner button', () => {
  const now = 1_000_000_000_000
  it('a game that started a moment ago is not armed yet (a double tap must not finish the new game)', () => {
    expect(gameIsArmed(now - 10, now)).toBe(false)
    expect(gameIsArmed(now - (TAP_ARM_MS - 1), now)).toBe(false)
    expect(gameIsArmed(now, now)).toBe(false)
  })
  it('a game that started 800 ms ago or more is armed', () => {
    expect(gameIsArmed(now - TAP_ARM_MS, now)).toBe(true)
    expect(gameIsArmed(now - 5 * 60_000, now)).toBe(true)
  })
  it('a few milliseconds of clock skew still counts as just started', () => {
    expect(gameIsArmed(now + 50, now)).toBe(false)
    expect(gameIsArmed(now + TAP_ARM_MS - 1, now)).toBe(false)
  })
  it('a start time minutes or hours in the future is armed, so the winner button works', () => {
    expect(gameIsArmed(now + 5 * 60_000, now)).toBe(true)
    expect(gameIsArmed(now + 3 * 3_600_000, now)).toBe(true)
    expect(gameIsArmed(now + TAP_ARM_MS + 1, now)).toBe(true)
  })
})
