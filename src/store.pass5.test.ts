import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Fixes from the fifth end-to-end pass, in the store:
 *  - a restore whose sessions the device could not hold used to report "Done" (and offer to undo it) although everything was gone after a reload;
 *  - a saved player with a level that is not a number used to reach a new session as NaN, was stored as null, and the whole session was set aside as damaged on the next launch.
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

describe('a restore that the device could not save says so', () => {
  it('reports saved = true when the sessions were written', async () => {
    const { store, S, B } = await load()
    store.addSession(S.createSession('mine', { courts: 1 }, people(6)))
    const r = store.restoreBackup(B.makeBackup([S.createSession('from file', { courts: 1 }, people(6))], []), 'merge')
    expect(r.saved).toBe(true)
    const r2 = store.restoreBackup(B.makeBackup([S.createSession('again', { courts: 1 }, people(6))], []), 'replace')
    expect(r2.saved).toBe(true)
  })
  it('reports saved = false (merge and replace) when the main save fails, and what was on the device before is still there after a reload', async () => {
    for (const mode of ['merge', 'replace'] as const) {
      // the first write of the main key (adding the session) works; every later one fails, as it does on a device that is full
      const { m, store, S, B } = await load((k, n) => k === 'paddl:v1' && n >= 2)
      store.addSession(S.createSession('mine', { courts: 1 }, people(6)))
      const r = store.restoreBackup(B.makeBackup([S.createSession('from file', { courts: 1 }, people(6))], []), mode)
      expect(r.saved, mode).toBe(false)
      const onDisk = JSON.parse(m.get('paddl:v1')!)
      expect(onDisk.sessions.map((x: { name: string }) => x.name), `${mode}: the old data is still saved`).toEqual(['mine'])
    }
  })
})

describe('a saved player with a level that is not a number', () => {
  const night = (roster: unknown) => async () => {
    const first = await load()
    first.store.addSession(first.S.createSession('t', { courts: 1 }, people(4)))
    const saved = JSON.parse(first.m.get('paddl:v1')!)
    saved.roster = roster
    return load(undefined, (m) => m.set('paddl:v1', JSON.stringify(saved)))
  }
  it('keeps the person, with the middle level, and a session started with them survives a reload', async () => {
    const r = await night([{ name: 'Zed', level: 'x' }, { name: 'Amy', level: null }, { name: 'Bo' }, { name: 'Cy', level: NaN }, { name: 'Di', level: 4 }])()
    const roster = r.store.exportAll().roster
    expect(roster.map((x) => x.name)).toEqual(['Zed', 'Amy', 'Bo', 'Cy', 'Di'])
    expect(roster.map((x) => x.level)).toEqual([3.5, 3.5, 3.5, 3.5, 4])
    // start a session with the first four of them, then reload: nothing is set aside
    const players = roster.slice(0, 4).map((x) => ({ name: x.name, level: x.level }))
    r.store.addSession(r.S.createSession('with Zed', { courts: 1 }, players))
    const again = await load(undefined, (m) => m.set('paddl:v1', r.m.get('paddl:v1')!))
    expect(again.store.exportAll().sessions.map((x) => x.name)).toContain('with Zed')
    expect(again.m.get('paddl:damaged')).toBeUndefined()
  })
  it('entries that are not people are still dropped', async () => {
    const r = await night([null, 5, 'x', { level: 3 }, { name: 7 }, { name: 'Ok', level: 2 }])()
    expect(r.store.exportAll().roster).toEqual([{ name: 'Ok', level: 2 }])
  })
})
