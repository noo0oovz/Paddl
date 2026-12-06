import { useEffect, type RefObject } from 'react'

/**
 * A wall TV has nobody to scroll it, so the courts below the bottom edge of the screen are never seen. In display mode the board scrolls itself: it waits,
 * glides down to the bottom, waits again, glides back to the top, and so on. It does nothing when everything fits, stops the moment anyone touches, scrolls or
 * presses a key (the host is using it), and is off for people who ask for reduced motion (they get a plain, still page they can scroll themselves).
 *
 * It is a small state machine, not a function of the time since it started: the page can get taller or shorter while it runs (a court is added, a name wraps
 * differently), and a position worked out from the clock would then jump to an unrelated place. Here the position only ever moves by a small step from where
 * it is, and it is always held inside the page, so a change of height can never throw the screen about.
 */
export interface ScrollPlan {
  /** Pause at the top and at the bottom, ms. */
  pause: number
  /** Pixels per second while gliding. */
  speed: number
}
export const DEFAULT_PLAN: ScrollPlan = { pause: 6000, speed: 60 }

export interface ScrollState {
  /** Where the page is, in pixels from the top. */
  pos: number
  /** Which way it is gliding. */
  dir: 1 | -1
  /** How much of the current pause is left, ms (0 while gliding). */
  wait: number
}
export const startState = (plan: ScrollPlan = DEFAULT_PLAN): ScrollState => ({ pos: 0, dir: 1, wait: plan.pause })

/**
 * Move the state forward by `dt` ms on a page that can scroll `max` pixels. Pauses at both ends, glides at `plan.speed` between them, and is always inside [0, max]
 * (when `max` shrinks below the position, the position is pulled back to the new bottom and the pause starts there).
 */
export function stepScroll(state: ScrollState, dt: number, max: number, plan: ScrollPlan = DEFAULT_PLAN): ScrollState {
  if (!(max > 0) || !(dt >= 0)) return { ...state, pos: 0 }
  let { pos, dir, wait } = state
  if (pos > max) { pos = max; if (dir === 1) { dir = -1; wait = plan.pause } }
  let left = dt
  // a very long step (a tab that was asleep) is handled end to end instead of in one jump
  for (let guard = 0; left > 0 && guard < 8; guard++) {
    if (wait > 0) {
      const used = Math.min(wait, left)
      wait -= used; left -= used
      continue
    }
    const room = dir === 1 ? max - pos : pos
    const can = (plan.speed * left) / 1000
    if (can < room) { pos += dir * can; left = 0 } else {
      pos = dir === 1 ? max : 0
      left -= (room / plan.speed) * 1000
      dir = dir === 1 ? -1 : 1
      wait = plan.pause
    }
  }
  return { pos, dir, wait }
}

/** How long a person must leave the screen alone before it starts moving by itself again. */
export const QUIET_MS = 20_000

/** Drive `ref`'s scrollTop with stepScroll while `on` is true. */
export function useAutoScroll(ref: RefObject<HTMLElement | null>, on: boolean, plan: ScrollPlan = DEFAULT_PLAN): void {
  useEffect(() => {
    const el = ref.current
    if (!on || !el) return
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let raf = 0
    let last = performance.now()
    let quietUntil = 0
    let state = startState(plan)
    const touch = () => { quietUntil = performance.now() + QUIET_MS }
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    for (const e of events) el.addEventListener(e, touch, { passive: true })
    const tick = (now: number) => {
      const dt = Math.min(now - last, 2000)
      last = now
      const max = el.scrollHeight - el.clientHeight
      if (now < quietUntil) {
        // someone is using the screen: leave it exactly where they put it, and when the quiet spell ends carry on from there after a pause
        state = { pos: el.scrollTop, dir: el.scrollTop > max / 2 ? -1 : 1, wait: plan.pause }
      } else if (max > 0) {
        state = stepScroll(state, dt, max, plan)
        el.scrollTop = state.pos
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      for (const e of events) el.removeEventListener(e, touch)
    }
  }, [ref, on, plan])
}
