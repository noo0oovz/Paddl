import { describe, expect, it } from 'vitest'
import * as S from './session'
import { waitingUnits } from './queue'
import type { Session } from './types'

/**
 * A fixed team plays as one unit. A break, a return or leaving used to change only the member who was tapped: the partner stayed "active" but
 * could never be scheduled, sat in no waiting line, yet was still counted as playing on the Board.
 */

const pairs = (n: number) => Array.from({ length: n }, (_, i) => [{ name: `A${i + 1}` }, { name: `B${i + 1}` }] as [{ name: string }, { name: string }])
const status = (s: Session, name: string) => s.players.find((p) => p.name === name)!.status
const idOf = (s: Session, name: string) => s.players.find((p) => p.name === name)!.id

describe('Fixed teams: a break, a return or leaving covers both members', () => {
  it('one member takes a break: the partner goes with them, and the rest keep playing', () => {
    let s = S.createSession('t', { courts: 1, format: 'teams' }, [], pairs(6))
    s = S.setStatus(s, idOf(s, 'A5'), 'resting')
    expect(status(s, 'A5')).toBe('resting')
    expect(status(s, 'B5'), 'the partner is not left "active" with nobody to play with').toBe('resting')
    // a court is still running with whole teams
    const m = s.courts[0].match!
    expect(m, 'play carries on').toBeTruthy()
    for (const t of s.teams) {
      const on = t.playerIds.map((id) => [...m.a, ...m.b].includes(id))
      expect(on[0], `team ${t.name} is never split across the court`).toBe(on[1])
    }
  })
  it('they both come back together, and the team is back in the line', () => {
    let s = S.createSession('t', { courts: 1, format: 'teams' }, [], pairs(6))
    s = S.setStatus(s, idOf(s, 'A5'), 'resting')
    s = S.setStatus(s, idOf(s, 'A5'), 'active')
    expect(status(s, 'A5')).toBe('active')
    expect(status(s, 'B5')).toBe('active')
    const inLine = waitingUnits(s).some((u) => u.ids.includes(idOf(s, 'A5')) && u.ids.includes(idOf(s, 'B5')))
    const onCourt = s.courts.some((c) => c.match && [...c.match.a, ...c.match.b].includes(idOf(s, 'A5')))
    expect(inLine || onCourt, 'the team is playing or waiting, not lost').toBe(true)
  })
  it('the partner coming back first also brings the whole team back', () => {
    let s = S.createSession('t', { courts: 1, format: 'teams' }, [], pairs(6))
    s = S.setStatus(s, idOf(s, 'A5'), 'resting')
    s = S.setStatus(s, idOf(s, 'B5'), 'active')
    expect(status(s, 'A5')).toBe('active')
    expect(status(s, 'B5')).toBe('active')
  })
  it('leaving applies to the whole team too', () => {
    let s = S.createSession('t', { courts: 1, format: 'teams' }, [], pairs(5))
    s = S.setStatus(s, idOf(s, 'B2'), 'left')
    expect(status(s, 'A2')).toBe('left')
    expect(status(s, 'B2')).toBe('left')
  })
  it('a team member on court who takes a break: the game is cancelled and the other team members are not stranded', () => {
    let s = S.createSession('t', { courts: 1, format: 'teams' }, [], pairs(4))
    const onCourt = [...s.courts[0].match!.a, ...s.courts[0].match!.b]
    const name = s.players.find((p) => p.id === onCourt[0])!.name
    s = S.setStatus(s, onCourt[0], 'resting')
    const t = s.teams.find((x) => x.playerIds.includes(onCourt[0]))!
    expect(t.playerIds.map((id) => s.players.find((p) => p.id === id)!.status)).toEqual(['resting', 'resting'])
    // no half-team is on a court
    for (const c of s.courts) if (c.match) for (const team of s.teams) {
      const on = team.playerIds.map((id) => [...c.match!.a, ...c.match!.b].includes(id))
      expect(on[0], `${name}'s night: team ${team.name}`).toBe(on[1])
    }
  })
  it('nobody is ever "active" while their partner is not: random breaks, returns and leaves over many nights', () => {
    let a = 12345
    const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    for (let night = 0; night < 40; night++) {
      let s = S.createSession('t', { courts: 1 + (night % 3), format: 'teams' }, [], pairs(3 + (night % 5)))
      for (let step = 0; step < 50; step++) {
        const x = r()
        if (x < 0.5) { const live = s.courts.filter((c) => c.match); if (live.length) s = S.finishMatch(s, live[0].id, { winner: r() < 0.5 ? 'a' : 'b', scoreA: null, scoreB: null }) }
        else { const p = s.players[Math.floor(r() * s.players.length)]; s = S.setStatus(s, p.id, r() < 0.6 ? (p.status === 'active' ? 'resting' : 'active') : r() < 0.5 ? 'left' : 'active') }
        for (const t of s.teams) {
          const st = t.playerIds.map((id) => s.players.find((p) => p.id === id)!.status)
          expect(st[0], `night ${night} step ${step}: team ${t.name} members disagree (${st.join('/')})`).toBe(st[1])
        }
      }
    }
  })
})
