import { beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * Setup warns when the players exactly fill the courts in Round robin or Mystery mix: nobody can then wait, so the same groups keep meeting.
 * The rule is a pure function, so it is checked here directly across the cases that matter.
 */
let courtsExactlyFull: (mode: 'fair' | 'winners' | 'skill' | 'robin' | 'mystery', format: 'doubles' | 'singles' | 'teams', courts: number, players: number) => boolean

beforeAll(async () => {
  // Setup.tsx imports the store, which reads localStorage when it loads
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 })
  vi.stubGlobal('window', { addEventListener: () => {} })
  courtsExactlyFull = (await import('../components/Setup')).courtsExactlyFull
})

describe('courtsExactlyFull', () => {
  it('doubles: 4 players per court, so 8 on 2 courts and 12 on 3 courts are exactly full', () => {
    for (const mode of ['robin', 'mystery'] as const) {
      expect(courtsExactlyFull(mode, 'doubles', 2, 8), `${mode} 8 on 2`).toBe(true)
      expect(courtsExactlyFull(mode, 'doubles', 3, 12), `${mode} 12 on 3`).toBe(true)
      expect(courtsExactlyFull(mode, 'doubles', 1, 4), `${mode} 4 on 1`).toBe(true)
    }
  })
  it('exactly ONE spare group of four also replays the same groups (12 players on 2 courts, 16 on 3), measured: 3 different foursomes in 120 games', () => {
    for (const mode of ['robin', 'mystery'] as const) {
      expect(courtsExactlyFull(mode, 'doubles', 2, 12), `${mode} 12 on 2`).toBe(true)
      expect(courtsExactlyFull(mode, 'doubles', 3, 16), `${mode} 16 on 3`).toBe(true)
    }
    expect(courtsExactlyFull('robin', 'singles', 2, 6)).toBe(true) // singles: one spare pair
    expect(courtsExactlyFull('robin', 'doubles', 2, 13)).toBe(false) // 13 on 2 courts meet 114 different foursomes
    expect(courtsExactlyFull('robin', 'doubles', 2, 14)).toBe(false)
  })
  it('one more or one fewer player than that is not exactly full (someone waits, or a court sits idle)', () => {
    expect(courtsExactlyFull('robin', 'doubles', 2, 9)).toBe(false)
    expect(courtsExactlyFull('robin', 'doubles', 2, 7)).toBe(false)
    expect(courtsExactlyFull('mystery', 'doubles', 3, 13)).toBe(false)
    expect(courtsExactlyFull('mystery', 'doubles', 2, 16)).toBe(false) // 16 on 2 courts: eight wait, so they mix
  })
  it('singles: 2 players per court', () => {
    expect(courtsExactlyFull('robin', 'singles', 3, 6)).toBe(true)
    expect(courtsExactlyFull('mystery', 'singles', 2, 4)).toBe(true)
    expect(courtsExactlyFull('robin', 'singles', 3, 7)).toBe(false)
  })
  it('only the two modes that promise variety warn', () => {
    for (const mode of ['fair', 'winners', 'skill'] as const) expect(courtsExactlyFull(mode, 'doubles', 2, 8), mode).toBe(false)
  })
  it('Fixed teams never warn (a team stays together, so there are no partners to mix)', () => {
    expect(courtsExactlyFull('robin', 'teams', 2, 8)).toBe(false)
    expect(courtsExactlyFull('mystery', 'teams', 2, 4)).toBe(false)
  })
  it('too few players to start a game, and no players at all, never warn', () => {
    expect(courtsExactlyFull('robin', 'doubles', 2, 0)).toBe(false)
    expect(courtsExactlyFull('robin', 'doubles', 1, 3)).toBe(false)
    expect(courtsExactlyFull('robin', 'singles', 1, 1)).toBe(false)
  })
})
