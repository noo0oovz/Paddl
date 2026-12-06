import { useEffect, useState } from 'react'

export function fmtDuration(ms: number): string {
  const m = Math.round(ms / 60000)
  if (m < 60) return `${Math.max(m, 1)} min`
  const h = Math.floor(m / 60)
  return `${h} h ${m % 60} min`
}

/**
 * Cut text to at most `max` characters (UTF-16 units, the same count an input's maxLength uses) WITHOUT ever splitting an emoji or other character
 * made of two units: slice() could leave half of one, which is saved and shown as a broken box.
 */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text
  let end = max
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end-- // the cut would fall between the two halves of a pair: drop the first half too
  return text.slice(0, end)
}

/** "1 game", "2 games". */
export function plural(n: number, one: string, many = one + 's'): string {
  return `${n} ${n === 1 ? one : many}`
}

export function fmtDate(t: number): string {
  return new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

export function fmtTime(t: number): string {
  return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function elapsed(since: number, now: number): string {
  const m = Math.max(0, Math.floor((now - since) / 60000))
  if (m < 1) return 'just started'
  // the same wording as every other duration in the app: "1445 min" for a game left running overnight read as a typo
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

export const join = (names: string[]) => names.join(' & ')

/**
 * A finished game's score with the WINNER's score first ("11–3"). Games are stored as side A then side B, so a win by side B was printed "3–11" under the
 * winners' names, which reads as if the winners scored 3.
 */
export function winnerFirstScore(m: { scoreA: number | null; scoreB: number | null; winner: 'a' | 'b' | null }): string {
  if (m.scoreA === null || m.scoreB === null) return ''
  return m.winner === 'b' ? `${m.scoreB}–${m.scoreA}` : `${m.scoreA}–${m.scoreB}`
}

/**
 * Re-render on an interval (used for live elapsed timers). Every 10 s by default: a refresh of the Courts screen costs about
 * 2 ms even with 80 players, 12 courts and 600 games, so this is cheap, and a minute counter is never more than 10 s late
 * (it used to be up to 30 s).
 */
export function useNow(ms = 10000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

/** Keep the screen awake while a session is on screen (courtside use). */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    const request = () => {
      navigator.wakeLock.request('screen').then((l) => { if (cancelled) l.release(); else lock = l }).catch(() => {})
    }
    request()
    const onVis = () => document.visibilityState === 'visible' && request()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVis)
      lock?.release().catch(() => {})
    }
  }, [active])
}

/**
 * A result tap on a game that started less than this long ago is ignored. When a court's game is recorded, the court is
 * redrawn with the NEXT game right under the finger, so a double tap (or a thumb that lands twice) hit the new game's win
 * button and recorded it as finished after a few milliseconds. A real game is never this short.
 */
export const TAP_ARM_MS = 800
/** The automated browser tests record results within milliseconds of a game starting on purpose; they switch the guard off. */
const armingOff = () => { try { return localStorage.getItem('paddl:test-no-arming') === '1' } catch { return false } }
/**
 * Manual start: a Send tap on a court that was emptied less than this long ago is ignored. Recording a result shrinks the court card to its empty state and puts the Send
 * button under the finger, so the second tap of a double tap on a "won" button used to send the same four straight back on (the very repeat manual start exists to prevent).
 * `emptiedAt` is missing on a court that has been empty a long time or was never played, which counts as armed.
 */
export const sendIsArmed = (emptiedAt: number | undefined, now = Date.now()) => {
  if (armingOff()) return true
  if (emptiedAt === undefined) return true
  const age = now - emptiedAt
  return age >= TAP_ARM_MS || age < -TAP_ARM_MS
}
export const gameIsArmed = (startedAt: number, now = Date.now()) => {
  if (armingOff()) return true
  const age = now - startedAt
  // A start time well in the FUTURE (the clock was set back, or a restored backup came from a phone with a different clock) is not a game that has just
  // started: a double tap lands within a fraction of a second of the start, never minutes before it. Treating it as "too new to tap" made the one-tap
  // winner button do nothing at all, with no message. A small negative age (a few milliseconds of clock skew) is still a game that has just started.
  return age >= TAP_ARM_MS || age < -TAP_ARM_MS
}

/**
 * True for a real Enter press. The Enter that confirms an IME conversion (Japanese, Chinese, Korean, some phone keyboards)
 * also arrives as a keydown with key "Enter"; treating it as "add this name" added half-typed text.
 */
export const isEnter = (e: { key: string; keyCode?: number; nativeEvent?: { isComposing?: boolean } }) =>
  e.key === 'Enter' && !e.nativeEvent?.isComposing && e.keyCode !== 229

/** On the Board a result is recorded by pressing and holding a team this long, so a stray touch can never count a game. */
export const WIN_HOLD_MS = 1000
/** Unlocking the Board takes a shorter hold: it only undoes the lock and cannot change a result. */
export const UNLOCK_HOLD_MS = 1000
/** How long a win must be held. Browser tests set `paddl:test-hold-ms` to a few milliseconds so they do not each wait a full second; nothing in the app sets it. */
export const winHoldMs = () => {
  try {
    const n = Number(localStorage.getItem('paddl:test-hold-ms'))
    return Number.isFinite(n) && n > 0 ? n : WIN_HOLD_MS
  } catch {
    return WIN_HOLD_MS
  }
}
