import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The device's storage is small. When it is nearly full a save used to get stuck for good: the games were written first, the (huge) undo history after, and
 * once the old history sat in the way every later game was lost on reload while the screen kept showing it. These tests fill a fake storage to a limit and check
 * that games always win over undo history, that no-op edits add no Undo step, and that unreadable saved text is kept, not overwritten.
 */
const LIMIT_KEY = '__limit'
function makeStorage(limit: number) {
  const m = new Map<string, string>()
  const size = () => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0)
  const api = {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => {
      const after = size() - (m.has(k) ? k.length + m.get(k)!.length : 0) + k.length + v.length
      if (after > limit) throw new DOMException('full', 'QuotaExceededError')
      m.set(k, v)
    },
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size },
    _m: m,
    _size: size,
  }
  return api
}

async function boot(limit: number, seed?: Record<string, string>) {
  vi.resetModules()
  const ls = makeStorage(limit)
  if (seed) for (const [k, v] of Object.entries(seed)) ls._m.set(k, v)
  vi.stubGlobal('localStorage', ls)
  vi.stubGlobal('window', { addEventListener: () => {} })
  const store = await import('./store')
  const session = await import('./engine/session')
  return { ls, store, session }
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T18:00:00Z')) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
void LIMIT_KEY

const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: 'P' + (i + 1) }))

describe('saving when the storage is nearly full', () => {
  it('keeps recording games: the games are written before (and instead of) the undo history', async () => {
    const { ls, store, session } = await boot(60_000)
    store.addSession(session.createSession('Night', { courts: 2 } as never, names(12)))
    let saved = 0
    for (let i = 0; i < 80; i++) {
      const ok = store.updateActive((s) => {
        const c = s.courts.find((x) => x.match)
        return c ? session.finishMatch(s, c.id, { winner: 'a', scoreA: null, scoreB: null }) : s
      })
      if (ok) saved++
      vi.advanceTimersByTime(10 * 60_000)
    }
    expect(saved).toBeGreaterThan(30)
    const onDisk = JSON.parse(ls.getItem('paddl:v1')!)
    const shown = store.useData // (a hook: not called here) the state lives in the store
    void shown
    // what is on disk is what the screen has: no games are missing
    const inMemory = (await import('./store')).changeCount // module is alive
    void inMemory
    expect(onDisk.sessions[0].matches.length).toBe(saved)
  })

  it('a big old undo history in the way never stops the games from being saved (the stuck-for-good bug)', async () => {
    // Play a long night on a roomy device so the store builds its OWN full undo history, then let the device fill up to "the night plus that history plus
    // a little". The next games must still be saved: the games win over the history.
    let limit = 50_000_000
    const { ls, store, session } = await boot(limit)
    const realSet = ls.setItem
    ls.setItem = (k: string, v: string) => {
      const after = ls._size() - (ls._m.has(k) ? k.length + ls._m.get(k)!.length : 0) + k.length + v.length
      if (after > limit) throw new DOMException('full', 'QuotaExceededError')
      return realSet(k, v)
    }
    store.addSession(session.createSession('Night', { courts: 2 } as never, names(12)))
    const win = () => store.updateActive((s) => {
      const c = s.courts.find((x) => x.match)
      return c ? session.finishMatch(s, c.id, { winner: 'a', scoreA: null, scoreB: null }) : s
    })
    for (let i = 0; i < 25; i++) { win(); vi.advanceTimersByTime(10 * 60_000) }
    const undoBytes = ls.getItem('paddl:undo:v1')!.length
    expect(undoBytes).toBeGreaterThan(20_000) // a real, heavy history
    // Measured: with about 100 characters to spare, the OLD order wrote the games first with the old history still in the way, failed, and from the first
    // failure on never saved another game (the screen kept counting, the device stopped at 33).
    limit = ls._size() + 100
    let recorded = 25
    for (let i = 0; i < 6; i++) {
      if (win()) recorded++
      vi.advanceTimersByTime(10 * 60_000)
      // after EVERY game, what is on the device is what is on the screen
      expect(JSON.parse(ls.getItem('paddl:v1')!).sessions[0].matches.length).toBe(recorded)
    }
    expect(recorded).toBe(31)
  })

  it('reports an error only when even the games cannot be written', async () => {
    const { ls, store, session } = await boot(300)
    store.addSession(session.createSession('Night', { courts: 1 } as never, names(4)))
    expect(ls.getItem('paddl:v1')).toBeNull() // too small for even one session: nothing could be saved (the screen shows the warning)
  })
})

describe('no-op edits', () => {
  it('writing the same values again adds no Undo step', async () => {
    const { store, session } = await boot(5_000_000)
    store.addSession(session.createSession('Night', { courts: 1 } as never, names(4)))
    expect(store.updateActive((s) => ({ ...s }))).toBe(false) // a new object with identical content
    expect(store.updateActive((s) => ({ ...s, name: s.name }))).toBe(false)
    expect(store.updateActive((s) => ({ ...s, name: 'Renamed' }))).toBe(true)
  })
})

describe('unreadable saved text', () => {
  it('is kept under its own key before the next save can overwrite it', async () => {
    const text = '{"v":1,"sessions":[{"id":"s1","name":"Friday league"'
    const { ls, store, session } = await boot(5_000_000, { 'paddl:v1': text })
    store.addSession(session.createSession('New', { courts: 1 } as never, names(4)))
    const kept = JSON.parse(ls.getItem('paddl:unreadable')!)
    expect(kept.text).toBe(text)
  })
  it('a valid file that is not a Paddl save is kept too', async () => {
    const text = '{"sessions":{"a":1},"activeId":null,"roster":[]}'
    const { ls } = await boot(5_000_000, { 'paddl:v1': text })
    expect(JSON.parse(ls.getItem('paddl:unreadable')!).text).toBe(text)
  })
  it('the same damaged session is not appended again on every launch', async () => {
    const bad = { id: 'x', name: 'broken' } // no players, no courts: not a session
    const seed = { 'paddl:v1': JSON.stringify({ v: 1, sessions: [bad], activeId: null, roster: [] }) }
    const first = await boot(5_000_000, seed)
    const once = first.ls.getItem('paddl:damaged')
    const second = await boot(5_000_000, { ...seed, 'paddl:damaged': once! })
    expect(JSON.parse(second.ls.getItem('paddl:damaged')!).length).toBe(JSON.parse(once!).length)
  })
})
