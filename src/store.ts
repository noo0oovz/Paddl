import { useSyncExternalStore } from 'react'
import type { Session } from './engine/types'
import { makeBackup, mergeBackup, sessionProblem, type Backup } from './lib/backup'
import { nameKey } from './lib/names'

export interface RosterEntry {
  name: string
  level: number
}

/**
 * The saved-players list as it is read back from this device. A hand-edited or old save can hold a level that is not a number; it went into a new session as NaN, was stored
 * as null, and on the next reload the whole session was set aside as damaged. The person stays on the list, with the middle level.
 */
function cleanRoster(list: unknown[]): RosterEntry[] {
  const out: RosterEntry[] = []
  for (const r of list) {
    if (typeof r !== 'object' || r === null || typeof (r as RosterEntry).name !== 'string') continue
    const level = (r as { level?: unknown }).level
    out.push({ ...(r as RosterEntry), level: typeof level === 'number' && Number.isFinite(level) ? level : 3.5 })
  }
  return out
}

interface Data {
  sessions: Session[]
  activeId: string | null
  roster: RosterEntry[]
  undo: number // depth of the undo stack
  saved: 'ok' | 'error' // did the last write to the device succeed?
}

const KEY = 'paddl:v1'
const UNDO_KEY = 'paddl:undo:v1'
const UNDO_LIMIT = 30
/** About 400 KB of undo history at most (characters), however long the night. */
const UNDO_BUDGET = 400_000

interface UndoStore {
  sessionId: string | null
  stack: string[]
}

function loadUndo(): UndoStore {
  try {
    const raw = localStorage.getItem(UNDO_KEY)
    if (raw) {
      const u = JSON.parse(raw)
      if (u && Array.isArray(u.stack)) return { sessionId: u.sessionId ?? null, stack: u.stack }
    }
  } catch {
    /* ignore */
  }
  return { sessionId: null, stack: [] }
}

const DAMAGED_KEY = 'paddl:damaged'
const UNREADABLE_KEY = 'paddl:unreadable'

/** How many saved sessions were set aside at startup because they were damaged (shown once so the host knows). */
export let damagedAtStartup = 0

function load(): Omit<Data, 'undo' | 'saved'> {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const d = JSON.parse(raw)
      if (Array.isArray(d.sessions)) {
        // A damaged session must never be able to crash the whole app. Keep the good ones, and set the damaged
        // ones aside (the raw data is kept under another key, never thrown away) so the host can still open Paddl.
        const good: Session[] = []
        const bad: unknown[] = []
        for (const s of d.sessions) (sessionProblem(s) ? bad : good).push(s)
        if (bad.length) {
          damagedAtStartup = bad.length
          try {
            const prev: unknown[] = (() => { const p = JSON.parse(localStorage.getItem(DAMAGED_KEY) || '[]'); return Array.isArray(p) ? p : [] })()
            // the same damaged session can be seen again on a later launch: keep one copy of each, so older set-aside data is not pushed out of the 20 slots
            const seen = new Set(prev.map((x) => JSON.stringify(x)))
            const fresh = bad.filter((x) => !seen.has(JSON.stringify(x)))
            if (fresh.length) localStorage.setItem(DAMAGED_KEY, JSON.stringify([...prev, ...fresh].slice(-20)))
          } catch {
            /* storage full: the damaged data is dropped from view but this is the best that can be done */
          }
        }
        const active = typeof d.activeId === 'string' && good.some((s) => s.id === d.activeId) ? d.activeId : null
        return { sessions: good, activeId: active, roster: Array.isArray(d.roster) ? cleanRoster(d.roster) : [] }
      }
      keepUnreadable() // valid JSON, but not a Paddl save (no list of sessions)
    }
  } catch {
    // The saved text exists but cannot be read (cut off, or not what Paddl wrote). Starting fresh is right, but the very next save would overwrite it
    // for good. Keep the raw text first, so the host (or a helper) can still recover the games, and tell the host.
    keepUnreadable()
  }
  return { sessions: [], activeId: null, roster: [] }
}

/** Set the unreadable saved text aside under its own key (never overwritten by a save) and count it so the screen can say so. */
function keepUnreadable() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return
    localStorage.setItem(UNREADABLE_KEY, JSON.stringify({ at: Date.now(), text: raw }))
    damagedAtStartup = Math.max(damagedAtStartup, 1)
  } catch { /* storage is full or blocked: nothing more can be done */ }
}

const initial = load()
// Undo history survives a refresh, but only for the session it belongs to.
let undoStore = loadUndo()
if (undoStore.sessionId !== initial.activeId) undoStore = { sessionId: initial.activeId, stack: [] }

let data: Data = { ...initial, undo: undoStore.stack.length, saved: 'ok' }
const subs = new Set<() => void>()

function persist(): boolean {
  try {
    const { sessions, activeId, roster } = data
    localStorage.setItem(KEY, JSON.stringify({ sessions, activeId, roster }))
    localStorage.setItem(UNDO_KEY, JSON.stringify(undoStore))
    return true
  } catch {
    // Storage full or blocked. The games matter, the undo history is a convenience (and by far the biggest part: 30 full copies of the night),
    // so FREE its space FIRST and then write the games. Writing the games first (as this used to) failed for good once the old history sat in the
    // way: every later game was lost on reload while the screen kept showing it.
    try {
      try { localStorage.removeItem(UNDO_KEY) } catch { /* nothing to free */ }
      const { sessions, activeId, roster } = data
      localStorage.setItem(KEY, JSON.stringify({ sessions, activeId, roster }))
      // The games are safe. Keep as much history as still fits: a few steps first, then none.
      for (const keep of [5, 1]) {
        try {
          undoStore = { ...undoStore, stack: undoStore.stack.slice(-keep) }
          localStorage.setItem(UNDO_KEY, JSON.stringify(undoStore))
          return true
        } catch { /* try fewer steps */ }
      }
      undoStore = { ...undoStore, stack: [] }
      data = { ...data, undo: 0 }
      return true
    } catch {
      return false
    }
  }
}

/**
 * Another tab or window on this device changed the saved data. Every change here rewrites the whole saved blob from this
 * tab's own memory, so a tab that did not know about the other's games would wipe them out on its next write. So when the
 * browser tells us the data changed elsewhere, adopt it (in memory only: writing it back would make two tabs ping-pong).
 */
function adoptFromOtherTab() {
  const fresh = load()
  const un = loadUndo()
  undoStore = un.sessionId === fresh.activeId || un.sessionId === data.activeId ? un : { sessionId: fresh.activeId, stack: [] }
  data = { ...data, ...fresh, undo: undoStore.stack.length }
  changes++ // what is on screen was replaced: a pending "Undo this result" or "Undo the last restore" no longer describes it
  subs.forEach((f) => f())
}
/**
 * The other tab saves the session first and its undo history right after, and the browser reports each write separately. Reading both when the
 * session arrives found the OLD history, and the history's own report was ignored, so Undo here restored a snapshot from before the other tab's
 * game and lost it. So when the history arrives, take it (in memory only, and only for the session on screen).
 */
function adoptUndoFromOtherTab() {
  const un = loadUndo()
  if (un.sessionId !== data.activeId) return
  undoStore = un
  data = { ...data, undo: undoStore.stack.length }
  subs.forEach((f) => f())
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.storageArea !== localStorage) return
    if (e.key === KEY || e.key === null) adoptFromOtherTab()
    else if (e.key === UNDO_KEY) adoptUndoFromOtherTab()
  })
}

function commit(next: Partial<Omit<Data, 'undo' | 'saved'>>) {
  data = { ...data, ...next }
  const ok = persist()
  data = { ...data, undo: undoStore.stack.length, saved: ok ? 'ok' : 'error' }
  subs.forEach((f) => f())
}

/** How many Undo steps the Undo button is currently offering (the same number the screens read through useData). */
export function undoDepth(): number {
  return data.undo
}

export function useData(): Data {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => data,
  )
}

function resetUndo(sessionId: string | null) {
  undoStore = { sessionId, stack: [] }
}

export function addSession(s: Session) {
  resetUndo(s.id)
  changes++
  const roster = [...data.roster]
  for (const p of s.players) {
    const i = roster.findIndex((r) => nameKey(r.name) === nameKey(p.name))
    if (i >= 0) roster.splice(i, 1)
    roster.unshift({ name: p.name, level: p.level })
  }
  commit({ sessions: [s, ...data.sessions], activeId: s.id, roster: roster.slice(0, 80) })
}

export function openSession(id: string | null) {
  // Going Home and coming back to the same session must NOT throw the Undo history away (one stray tap on the title
  // at the courts used to discard every undo step). The history belongs to one session: keep it whenever it already
  // belongs to the session being opened, and when going Home (null) keep it too, for whichever session it belongs to.
  if (id !== null && undoStore.sessionId !== id) resetUndo(id)
  commit({ activeId: id })
}

export function removeSession(id: string) {
  resetUndo(null)
  changes++
  commit({ sessions: data.sessions.filter((s) => s.id !== id), activeId: data.activeId === id ? null : data.activeId })
}

export function forgetRoster(name: string) {
  changes++
  commit({ roster: data.roster.filter((r) => r.name !== name) })
}

/**
 * Counts every change made to the open session (and every Undo). It only ever goes up, so it can tag "the state right
 * after this result": a toast that says "Undo this result" must not undo something else if the host has since done
 * another thing. (The undo stack's depth cannot do this: it is capped, and shrinks on Undo.)
 */
// Starts at the current time, not 0: it is compared with a number saved in storage, and after a reload a counter that restarted
// at 0 could land on the same value again and make an old safety copy look current.
let changes = Date.now()
export const changeCount = () => changes

/** Apply a change to the open session, remembering the previous state for undo. */
/** Returns true when something actually changed (an ignored request leaves the session, Undo and storage alone). */
/** The open session as it is RIGHT NOW (a component's props are from its last render, so they do not yet show a change made a moment ago). */
export function latestSession(): Session | null {
  return data.sessions.find((s) => s.id === data.activeId) ?? null
}

export function updateActive(fn: (s: Session) => Session): boolean {
  const cur = data.sessions.find((s) => s.id === data.activeId)
  if (!cur) return false
  const next = fn(cur)
  if (next === cur) return false
  const before = JSON.stringify(cur)
  // An edit that wrote the very same values (History: Save score with the numbers already there) is not a change: it must not add an Undo step, because
  // pressing Undo would then visibly do nothing, and a few of these would push real history out of the 30 steps.
  if (JSON.stringify(next) === before) return false
  if (undoStore.sessionId !== cur.id) resetUndo(cur.id)
  undoStore.stack.push(before)
  if (undoStore.stack.length > UNDO_LIMIT) undoStore.stack.shift()
  // Each step is a whole copy of the night, so on a very long night 30 of them are megabytes (2 MB at 400 games) and crowd out the games themselves in the
  // device's small storage. Keep the newest steps within a budget; the latest one always stays, so a single Undo always works.
  let bytes = undoStore.stack.reduce((n, x) => n + x.length, 0)
  while (undoStore.stack.length > 1 && bytes > UNDO_BUDGET) bytes -= undoStore.stack.shift()!.length
  changes++
  commit({ sessions: data.sessions.map((s) => (s.id === cur.id ? next : s)) })
  return true
}

/** Step back one change. Returns whether anything was undone (false when there was nothing to undo). */
export function undo(): boolean {
  // Each saved step is read back from the device and checked like any saved night: a step that is garbage, or is not a whole session, is thrown away (and the next older one is
  // tried) instead of throwing, or worse, replacing the live night with a broken object.
  let restored: Session | null = null
  while (undoStore.stack.length && !restored) {
    const prev = undoStore.stack.pop()!
    try {
      const x = JSON.parse(prev) as Session
      if (sessionProblem(x) === null && data.sessions.some((s) => s.id === x.id)) restored = x
    } catch {
      /* a damaged step: skip it */
    }
  }
  if (!restored) {
    // every stored step was damaged and has been thrown away: the Undo button must stop offering them
    undoStore.stack.length = 0
    data = { ...data, undo: 0 }
    subs.forEach((f) => f())
    persist()
    return false
  }
  const back = restored
  changes++
  commit({ sessions: data.sessions.map((s) => (s.id === back.id ? back : s)) })
  return true
}

/** Undo only if nothing at all has changed since `count` was read from changeCount(). Returns whether it undid. */
export function undoIfUnchanged(count: number): boolean {
  if (count !== changes) return false
  undo()
  return true
}

/* ----------------------------------------------------------------------------------------------
 * Backup and restore
 * -------------------------------------------------------------------------------------------- */
const SAFETY_KEY = 'paddl:before-restore'

/** Everything on the device as a backup object (the file the host downloads). */
export function exportAll(): Backup {
  return makeBackup(data.sessions, data.roster)
}

/** Take a copy of the current data just before a restore overwrites it, so a wrong click can be undone. */
function saveSafetyCopy() {
  try {
    localStorage.setItem(SAFETY_KEY, JSON.stringify({ at: Date.now(), ...makeBackup(data.sessions, data.roster) }))
  } catch {
    // Storage is full, so there is no new safety copy. An OLDER one must not be left behind: "undo the last restore" would
    // then bring back a state from before an earlier restore and lose everything since.
    try { localStorage.removeItem(SAFETY_KEY) } catch { /* nothing more to do */ }
  }
}

/**
 * When the safety copy was taken, or null if there is none worth offering. It is only offered while nothing has changed
 * since the restore: undoing it later would silently delete every session and game created after it.
 */
export function hasSafetyCopy(): number | null {
  try {
    const raw = localStorage.getItem(SAFETY_KEY)
    if (!raw) return null
    const copy = JSON.parse(raw) as { at: number; restoredAtChange?: number }
    // the restore itself is the last thing that happened when this holds; any later change makes the copy stale
    if (typeof copy.restoredAtChange === 'number' && copy.restoredAtChange !== changes) return null
    return copy.at
  } catch {
    return null
  }
}

export interface RestoreReport {
  mode: 'merge' | 'replace'
  sessions: number
  added: number
  updated: number
  kept: number
  /** false when the device could not hold the restored sessions: they are on screen only and gone after a reload, so the sheet must not say "Done" */
  saved: boolean
}

/**
 * Put a validated backup onto this device. "merge" keeps everything already here and adds or upgrades sessions from
 * the file; "replace" makes the device match the file. Either way the open session and undo history are reset, so
 * nothing refers to data that just changed, and a safety copy is stored first.
 */
export function restoreBackup(b: Backup, mode: 'merge' | 'replace'): RestoreReport {
  saveSafetyCopy()
  resetUndo(null)
  if (mode === 'replace') {
    commit({ sessions: [...b.sessions].sort((x, y) => y.createdAt - x.createdAt), roster: b.roster.slice(0, 200), activeId: null })
    markRestoreDone()
    return { mode, sessions: b.sessions.length, added: b.sessions.length, updated: 0, kept: 0, saved: data.saved === 'ok' }
  }
  const m = mergeBackup({ sessions: data.sessions, roster: data.roster }, b)
  commit({ sessions: m.sessions, roster: m.roster, activeId: null })
  markRestoreDone()
  return { mode, sessions: m.sessions.length, added: m.added, updated: m.updated, kept: m.kept, saved: data.saved === 'ok' }
}

/** Remember how many changes had been made when the restore finished, so the safety copy can tell it has gone stale. */
function markRestoreDone() {
  changes++ // the restore is itself a change, and must not look like "nothing since"
  try {
    const raw = localStorage.getItem(SAFETY_KEY)
    if (raw) localStorage.setItem(SAFETY_KEY, JSON.stringify({ ...JSON.parse(raw), restoredAtChange: changes }))
  } catch {
    // Without the marker the copy cannot tell it has gone stale, so it would be offered for ever and "Undo the last restore" would delete every game played after the
    // restore. A copy that cannot be trusted is removed: no undo is safer than a wrong one.
    try { localStorage.removeItem(SAFETY_KEY) } catch { /* nothing more to do */ }
  }
}

/** Undo the last restore using the safety copy. */
export function undoRestore(): boolean {
  try {
    if (hasSafetyCopy() === null) return false
    const raw = localStorage.getItem(SAFETY_KEY)
    if (!raw) return false
    const b = JSON.parse(raw) as Backup
    resetUndo(null)
    commit({ sessions: b.sessions, roster: b.roster, activeId: null })
    localStorage.removeItem(SAFETY_KEY)
    return true
  } catch {
    return false
  }
}
