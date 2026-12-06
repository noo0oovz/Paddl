import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN, startState, stepScroll, type ScrollState } from './autoScroll'

/** A wall TV cannot be scrolled by hand, so display mode glides the board down and back up. Pause at the top, glide down, pause at the bottom, glide up. */
describe('stepScroll: the self-scrolling board in display mode', () => {
  const plan = { pause: 1000, speed: 100 } // 100 px per second, 1 s pauses
  const max = 400 // 4 s to glide
  /** Run the machine for `ms` in 16 ms frames and return where it ends up. */
  const run = (from: ScrollState, ms: number, m = max) => { let s = from; for (let t = 0; t < ms; t += 16) s = stepScroll(s, Math.min(16, ms - t), m, plan); return s }

  it('waits at the top first', () => {
    expect(run(startState(plan), 999).pos).toBe(0)
  })
  it('glides down at the set speed', () => {
    expect(run(startState(plan), 2000).pos).toBeCloseTo(100, 0)
    expect(run(startState(plan), 3000).pos).toBeCloseTo(200, 0)
    expect(run(startState(plan), 5000).pos).toBeCloseTo(400, 0)
  })
  it('waits at the bottom, then glides back up', () => {
    expect(run(startState(plan), 5500).pos).toBe(400)
    expect(run(startState(plan), 5990).pos).toBe(400)
    expect(run(startState(plan), 7000).pos).toBeCloseTo(300, 0)
    expect(run(startState(plan), 10000).pos).toBeCloseTo(0, 0)
  })
  it('then repeats for ever, and never leaves the page', () => {
    let s = startState(plan)
    let tops = 0, bottoms = 0
    for (let t = 0; t < 120_000; t += 16) {
      s = stepScroll(s, 16, max, plan)
      expect(s.pos).toBeGreaterThanOrEqual(0)
      expect(s.pos).toBeLessThanOrEqual(max)
      if (s.pos === 0) tops++
      if (s.pos === max) bottoms++
    }
    expect(tops).toBeGreaterThan(50)
    expect(bottoms).toBeGreaterThan(50)
  })
  it('a long gap (a tab that was asleep) does not jump: it is walked through and stays inside the page', () => {
    for (const gap of [5000, 60_000, 3_600_000]) {
      const s = stepScroll(startState(plan), gap, max, plan)
      expect(s.pos).toBeGreaterThanOrEqual(0)
      expect(s.pos).toBeLessThanOrEqual(max)
    }
  })
  // The review's case: the page got 40 px taller while the board had been up for an hour, and a clock-based position jumped from 760 to 40.
  it('when the page gets taller or shorter the position moves on from where it was, it never jumps', () => {
    let s = run(startState(plan), 3_600_000, 1000)
    const before = s.pos
    const taller = stepScroll(s, 16, 1040, plan)
    expect(Math.abs(taller.pos - before)).toBeLessThan(5)
    // every one of 200 random height changes during a long run moves the position by no more than one frame of gliding plus the part the page lost
    let x = 12345
    const rnd = () => { x = (x * 1103515245 + 12345) >>> 0; return x / 4294967296 }
    s = startState(plan)
    let m = 800
    for (let i = 0; i < 20_000; i++) {
      if (i % 100 === 0) m = Math.max(200, m + Math.round((rnd() - 0.5) * 120))
      const prev = s.pos
      s = stepScroll(s, 16, m, plan)
      const allowed = (plan.speed * 16) / 1000 + Math.max(0, prev - m) + 0.001
      expect(Math.abs(s.pos - prev), `frame ${i}`).toBeLessThanOrEqual(allowed)
      expect(s.pos).toBeLessThanOrEqual(m)
    }
  })
  it('shrinking the page below the position pulls it back to the new bottom and pauses there', () => {
    const s = stepScroll({ pos: 700, dir: 1, wait: 0 }, 16, 500, plan)
    expect(s.pos).toBe(500)
    expect(s.dir).toBe(-1)
    expect(s.wait).toBeGreaterThan(900)
  })
  it('does nothing when everything fits, or the numbers are not sensible', () => {
    expect(stepScroll(startState(plan), 5000, 0, plan).pos).toBe(0)
    expect(stepScroll(startState(plan), 5000, -10, plan).pos).toBe(0)
    expect(stepScroll(startState(plan), 5000, NaN, plan).pos).toBe(0)
    expect(stepScroll(startState(plan), -5, max, plan).pos).toBe(0)
    expect(stepScroll(startState(plan), NaN, max, plan).pos).toBe(0)
  })
  it('the default plan is slow enough to read: at most 80 px a second, with a real pause at each end', () => {
    expect(DEFAULT_PLAN.speed).toBeLessThanOrEqual(80)
    expect(DEFAULT_PLAN.pause).toBeGreaterThanOrEqual(4000)
  })
})
