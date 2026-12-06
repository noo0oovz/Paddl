import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Fixes from the fourth end-to-end pass, in the store:
 *  - an Undo step read back from the device is checked before it is used (a damaged one used to throw, or replace the night with a broken object);
 *  - "Undo the last restore" is only offered when a trustworthy safety copy exists: a copy that could not be saved, or whose "restored at" marker could not be written, is
 *    removed (the marker is what stops the undo from wiping every game played after the restore).
 */
function fakeStorage(failKeys: (k: string, n: number) => boolean = () => false) {
  const m = new Map<string, string>()
  const writes = new Map<string, number>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const n = (writes.get(k) ?? 0) + 1
      writes.set(k, n)
      if (failKeys(k, n)) throw new DOMException('full', 'QuotaExceededError')
      m.set(k, v)
    },
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  })
  vi.stubGlobal('window', { addEventListener: () => {} })
  return m
}
const load = async (failKeys?: (k: string, n: number) => boolean, preset?: (m: Map<string, string>) => void) => {
  vi.resetModules()
  const m = fakeStorage(failKeys)
  preset?.(m)
  return { m, store: await import('./store'), S: await import('./engine/session'), B: await import('./lib/backup') }
}
beforeEach(() => vi.unstubAllGlobals())
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ name: 'P' + i }))

describe('Undo steps are checked before they are used', () => {
  /** Build a real saved night first, then reload the app with a hand-made undo stack for it. `make` gets the night's id so a step can refer to it. */
  async function withStack(make: (id: string) => string[]) {
    const first = await load()
    first.store.addSession(first.S.createSession('t', { courts: 1 }, people(6)))
    const saved = first.m.get('paddl:v1')!
    const id = JSON.parse(saved).activeId as string
    const stack = make(id)
    const r = await load(undefined, (m) => { m.set('paddl:v1', saved); m.set('paddl:undo:v1', JSON.stringify({ sessionId: id, stack })) })
    return { ...r, id }
  }
  it('a step that is not even JSON is skipped, and Undo reports nothing to undo instead of throwing', async () => {
    const { store } = await withStack(() => ['garbage'])
    expect(() => store.undo()).not.toThrow()
    expect(store.undo()).toBe(false)
  })
  it('a step that is "null" or a half-made session is skipped and the live night is NOT replaced by it', async () => {
    const { store } = await withStack((id) => ['null', JSON.stringify({ id })])
    const before = JSON.stringify(JSON.parse(localStorage.getItem('paddl:v1')!).sessions)
    expect(store.undo()).toBe(false)
    expect(JSON.stringify(JSON.parse(localStorage.getItem('paddl:v1')!).sessions)).toBe(before)
  })
  it('when every step is damaged the Undo depth drops to zero, so the button stops offering them', async () => {
    const { store } = await withStack(() => ['garbage', 'null'])
    expect(store.undoDepth(), 'the button offers the two stored steps').toBe(2)
    expect(store.undo()).toBe(false)
    // the depth the screens read must have been refreshed: it used to stay at 2 and every tap did nothing
    expect(store.undoDepth()).toBe(0)
    expect(store.undo()).toBe(false)
  })
  it('a good older step is still used after a damaged newer one is thrown away', async () => {
    const first = await load()
    first.store.addSession(first.S.createSession('t', { courts: 1 }, people(6)))
    first.store.updateActive((x) => first.S.addPlayer(x, 'Late'))
    const stack = JSON.parse(first.m.get('paddl:undo:v1')!).stack as string[]
    expect(stack.length).toBeGreaterThan(0)
    const saved = first.m.get('paddl:v1')!
    const id = JSON.parse(saved).activeId
    const r = await load(undefined, (m) => { m.set('paddl:v1', saved); m.set('paddl:undo:v1', JSON.stringify({ sessionId: id, stack: [...stack, 'garbage'] })) })
    expect(r.store.undo()).toBe(true)
    const players = JSON.parse(r.m.get('paddl:v1')!).sessions[0].players.length
    expect(players).toBe(6)
  })
})

describe('"Undo the last restore" is only offered when it can be trusted', () => {
  const backupOf = async (S: typeof import('./engine/session'), B: typeof import('./lib/backup')) => {
    const s = S.createSession('from file', { courts: 1 }, people(6))
    return B.makeBackup([s], [])
  }
  it('a normal restore keeps a safety copy, offers the undo, and the undo brings the old data back', async () => {
    const { store, S, B } = await load()
    store.addSession(S.createSession('mine', { courts: 1 }, people(6)))
    store.restoreBackup(await backupOf(S, B), 'replace')
    expect(store.hasSafetyCopy()).not.toBeNull()
    expect(store.undoRestore()).toBe(true)
    expect(store.exportAll().sessions.map((x) => x.name)).toEqual(['mine'])
  })
  it('when the safety copy cannot be saved, no undo is offered (the button used to appear and do nothing)', async () => {
    const { store, S, B } = await load((k) => k === 'paddl:before-restore')
    store.addSession(S.createSession('mine', { courts: 1 }, people(6)))
    store.restoreBackup(await backupOf(S, B), 'replace')
    expect(store.hasSafetyCopy()).toBeNull()
    expect(store.undoRestore()).toBe(false)
  })
  it('when only the "restored at" marker cannot be written, the copy is removed, so it can never wipe the games played after the restore', async () => {
    // the first write of the safety key works (the copy), the second (the marker) fails
    const { store, S, B } = await load((k, n) => k === 'paddl:before-restore' && n >= 2)
    store.addSession(S.createSession('mine', { courts: 1 }, people(6)))
    const b = await backupOf(S, B)
    store.restoreBackup(b, 'merge')
    store.openSession(b.sessions[0].id)
    for (let i = 0; i < 3; i++) store.updateActive((x) => S.finishMatch(x, x.courts[0].id, { winner: 'a', scoreA: null, scoreB: null }))
    expect(store.hasSafetyCopy(), 'a copy without its marker is not offered').toBeNull()
    expect(store.undoRestore()).toBe(false)
    const night = store.exportAll().sessions.find((x) => x.id === b.sessions[0].id)!
    expect(night.matches.length, 'the games played after the restore are still there').toBe(3)
  })
})
