import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Two tabs on one session. Tab 2 saves its change and then its undo history, and the browser reports those two writes to tab 1 one at a time.
 * Tab 1 used to read the history when the SESSION write arrived (before the history was written) and ignore the history's own report, so its
 * Undo restored a snapshot from before tab 2's game and lost both games.
 */
type Listener = (e: { storageArea: unknown; key: string | null }) => void
function setup() {
  const m = new Map<string, string>()
  const listeners: Listener[] = []
  const ls = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 }
  vi.stubGlobal('localStorage', ls)
  vi.stubGlobal('window', { addEventListener: (type: string, fn: Listener) => { if (type === 'storage') listeners.push(fn) } })
  return { m, fire: (key: string | null) => listeners.forEach((fn) => fn({ storageArea: ls, key })) }
}
const load = async () => { vi.resetModules(); const env = setup(); return { env, store: await import('./store'), S: await import('./engine/session') } }
beforeEach(() => vi.unstubAllGlobals())
const games = (m: Map<string, string>) => JSON.parse(m.get('paddl:v1')!).sessions[0].matches.length as number

describe('Undo with two tabs open', () => {
  it('after the other tab records a game, one Undo here takes back only that game', async () => {
    const { env, store, S } = await load()
    store.addSession(S.createSession('t', { courts: 1 }, Array.from({ length: 8 }, (_, i) => ({ name: 'P' + (i + 1) }))))
    // tab 1 records game 1
    store.updateActive((x) => S.finishMatch(x, x.courts[0].id, { winner: 'a', scoreA: null, scoreB: null }))
    expect(games(env.m)).toBe(1)

    // tab 2 (simulated by writing storage the way its store does) records game 2. It saves the SESSION first, then its undo history.
    const saved = JSON.parse(env.m.get('paddl:v1')!)
    const s1 = saved.sessions[0]
    const undoBefore = JSON.parse(env.m.get('paddl:undo:v1')!)
    saved.sessions[0] = S.finishMatch(JSON.parse(JSON.stringify(s1)), s1.courts[0].id, { winner: 'b', scoreA: null, scoreB: null })
    env.m.set('paddl:v1', JSON.stringify(saved))
    env.fire('paddl:v1') // tab 1 hears about the session first; the undo history has NOT been written yet
    env.m.set('paddl:undo:v1', JSON.stringify({ sessionId: undoBefore.sessionId, stack: [...undoBefore.stack, JSON.stringify(s1)] }))
    env.fire('paddl:undo:v1') // ...and only then about the history
    expect(games(env.m)).toBe(2)

    // one Undo in tab 1 must take back game 2 (leaving game 1), not both games
    expect(store.undo()).toBe(true)
    expect(games(env.m), 'game 1 is still there').toBe(1)
    // and the next Undo takes back game 1
    expect(store.undo()).toBe(true)
    expect(games(env.m)).toBe(0)
  })

  it('a history that belongs to a different session is ignored', async () => {
    const { env, store, S } = await load()
    store.addSession(S.createSession('t', { courts: 1 }, Array.from({ length: 8 }, (_, i) => ({ name: 'P' + (i + 1) }))))
    store.updateActive((x) => S.finishMatch(x, x.courts[0].id, { winner: 'a', scoreA: null, scoreB: null }))
    env.m.set('paddl:undo:v1', JSON.stringify({ sessionId: 'someone-else', stack: [JSON.stringify({ id: 'x' })] }))
    env.fire('paddl:undo:v1')
    // Undo still works on THIS session's own history, and is not poisoned by the foreign one
    expect(store.undo()).toBe(true)
    expect(games(env.m)).toBe(0)
  })
})
