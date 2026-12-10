import { describe, expect, it } from 'vitest'
import { cell, localIsoDate, resultsCsv } from './csv'
import { createSession, finishMatch } from '../engine/session'
import { standings } from '../engine/stats'
import { placeLabels } from '../components/Standings'

describe('csv cell', () => {
  it('leaves plain text alone', () => {
    expect(cell('Ana')).toBe('Ana')
    expect(cell(12)).toBe('12')
    expect(cell(0)).toBe('0')
  })
  it('blank for missing values', () => {
    expect(cell(null)).toBe('')
    expect(cell(undefined)).toBe('')
  })
  it('wraps and escapes commas, quotes and line breaks', () => {
    expect(cell('Smith, J')).toBe('"Smith, J"')
    expect(cell('say "hi"')).toBe('"say ""hi"""')
    expect(cell('two\nlines')).toBe('"two\nlines"')
  })
  it('defuses spreadsheet formulas', () => {
    for (const bad of ['=1+1', '+SUM(A1)', '-2', '@cmd', '=HYPERLINK("http://x","click")']) {
      expect(cell(bad).replace(/^"/, '').startsWith("'"), bad).toBe(true)
    }
  })
  it('does not touch real numbers that are negative', () => {
    expect(cell(-4)).toBe('-4') // a numeric difference, not text
  })
  it('keeps non-latin and accented names intact', () => {
    expect(cell('José Ñandú')).toBe('José Ñandú')
    expect(cell('李小龍')).toBe('李小龍')
  })
})

describe('csv: the date is the host\'s own calendar day, and a game stored twice counts once', () => {
  // The date used the UTC day, so a night started at 06:30 in Manila (still yesterday in UTC) printed yesterday's date, and one at 19:00 in Los Angeles printed tomorrow's.
  // Built from LOCAL parts, so it is right whatever time zone this test runs in: 00:30 and 23:30 are the two hours most likely to land on a different UTC day.
  it('prints the local day for a night that starts just after midnight and one that starts just before it', () => {
    for (const [h, m] of [[0, 30], [6, 30], [12, 0], [23, 30]]) {
      const at = new Date(2026, 11, 5, h, m, 0).getTime()
      expect(localIsoDate(at), `${h}:${m}`).toBe('2026-12-05')
      let s = createSession('Night', { courts: 1 }, Array.from({ length: 4 }, (_, i) => ({ name: `P${i + 1}` })))
      s = { ...s, createdAt: at }
      expect(resultsCsv(s).split('\r\n')[1].startsWith('2026-12-05,'), `${h}:${m}`).toBe(true)
    }
  })
  // The offset is a parameter, so this fails on a machine set to UTC too (a CI runner), where the code that read the UTC date would have looked right.
  it('gives the local day for any time zone, whatever zone the machine running the test is in', () => {
    const MANILA = -480, LOS_ANGELES = 480, KIRITIMATI = -840, UTC = 0, NEW_YORK = 300
    const at = (iso: string) => Date.parse(iso)
    // 2026-12-04 22:30 UTC is 06:30 on the 5th in Manila, 14:30 on the 4th in Los Angeles, 17:30 on the 4th in New York
    expect(localIsoDate(at('2026-12-04T22:30:00Z'), MANILA)).toBe('2026-12-05')
    expect(localIsoDate(at('2026-12-04T22:30:00Z'), LOS_ANGELES)).toBe('2026-12-04')
    expect(localIsoDate(at('2026-12-04T22:30:00Z'), NEW_YORK)).toBe('2026-12-04')
    expect(localIsoDate(at('2026-12-04T22:30:00Z'), UTC)).toBe('2026-12-04')
    // 2026-12-06 03:00 UTC is 19:00 on the 5th in Los Angeles, and 17:00 on the 6th in Kiritimati
    expect(localIsoDate(at('2026-12-06T03:00:00Z'), LOS_ANGELES)).toBe('2026-12-05')
    expect(localIsoDate(at('2026-12-06T03:00:00Z'), KIRITIMATI)).toBe('2026-12-06')
    // the edges of a day, and the turn of a month and of a year
    expect(localIsoDate(at('2026-12-31T16:00:00Z'), MANILA)).toBe('2027-01-01')
    expect(localIsoDate(at('2026-12-31T15:59:59Z'), MANILA)).toBe('2026-12-31')
    expect(localIsoDate(at('2026-03-01T00:30:00Z'), LOS_ANGELES)).toBe('2026-02-28')
  })
  it('counts a game stored twice once in the header and in the Games block, like the standings do', () => {
    let s = createSession('Dup', { courts: 1 }, Array.from({ length: 8 }, (_, i) => ({ name: `P${i + 1}` })))
    for (let i = 0; i < 3; i++) s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    const doubled = { ...s, matches: [...s.matches, { ...s.matches[0] }] } // a restored backup that holds game 1 twice
    const lines = resultsCsv(doubled).split('\r\n')
    expect(lines[1]).toContain('3 games')
    const gamesStart = lines.indexOf('Games') + 2
    expect(lines.slice(gamesStart).filter((l) => /^\d+,/.test(l))).toHaveLength(3)
    // the table itself already counted one game per id: the totals must agree with the CSV
    expect(standings(doubled).reduce((n, r) => n + r.played, 0)).toBe(3 * 4)
  })
  it('says "1 game", not "1 games", in the header line', () => {
    let s = createSession('One', { courts: 1 }, Array.from({ length: 4 }, (_, i) => ({ name: `P${i + 1}` })))
    s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    expect(resultsCsv(s).split('\r\n')[1]).toMatch(/,1 game,4 players$/)
    const none = createSession('None', { courts: 1 }, Array.from({ length: 5 }, (_, i) => ({ name: `P${i + 1}` })))
    expect(resultsCsv(none).split('\r\n')[1]).toMatch(/,0 games,5 players$/)
  })
  it('a player who played every game they were here for sat out none, even when a game is stored twice', () => {
    let s = createSession('Dup', { courts: 1 }, Array.from({ length: 4 }, (_, i) => ({ name: `P${i + 1}` })))
    for (let i = 0; i < 3; i++) s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: null, scoreB: null })
    const doubled = { ...s, matches: [...s.matches, { ...s.matches[0] }, { ...s.matches[1] }] }
    for (const r of standings(doubled)) expect(r.satOut, `${r.name} sat out`).toBe(0)
  })
})

describe('results csv', () => {
  const names = Array.from({ length: 8 }, (_, i) => ({ name: `P${i + 1}` }))
  it('has a standings block and a games block with the right counts', () => {
    let s = createSession('Friday, "Social"', { courts: 1 }, names)
    for (let i = 0; i < 3; i++) s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: 11, scoreB: 5 })
    const text = resultsCsv(s)
    const lines = text.replace(/^﻿/, '').trim().split('\r\n')
    expect(text.startsWith('﻿')).toBe(true)
    expect(lines[0]).toBe('"Friday, ""Social"""')
    const standingsAt = lines.indexOf('Standings')
    const gamesAt = lines.indexOf('Games')
    expect(standingsAt).toBeGreaterThan(0)
    expect(gamesAt).toBeGreaterThan(standingsAt)
    expect(lines.slice(standingsAt + 2, gamesAt - 1)).toHaveLength(8) // one row per player
    expect(lines.slice(gamesAt + 2)).toHaveLength(3) // one row per game
  })
  it('names teams in Fixed teams mode', () => {
    let s = createSession('t', { format: 'teams', courts: 1 }, [], [[{ name: 'Josh' }, { name: 'Daria' }], [{ name: 'Stee' }, { name: 'Kp' }]])
    s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: 11, scoreB: 2 })
    const text = resultsCsv(s)
    expect(text).toContain('Team,Wins')
    expect(text).toMatch(/Josh & Daria|Stee & Kp/)
  })
  it('a hostile player name cannot become a formula', () => {
    let s = createSession('t', { courts: 1 }, [{ name: '=cmd|calc' }, ...names.slice(0, 7)])
    s = finishMatch(s, s.courts[0].id, { winner: 'a', scoreA: 11, scoreB: 2 })
    const lines = resultsCsv(s).split('\r\n')
    expect(lines.some((l) => /(^|,)=cmd/.test(l))).toBe(false)
    expect(resultsCsv(s)).toContain("'=cmd|calc")
  })
})

describe('csv rank matches the results page', () => {
  it('uses the same places and T marks as the standings table, and leaves people who never played blank', () => {
    const names = Array.from({ length: 6 }, (_, i) => ({ name: `P${i + 1}` }))
    for (let seed = 1; seed <= 25; seed++) {
      let s = createSession('t', { courts: 1 }, names)
      for (let i = 0; i < 2 + (seed % 7); i++) {
        const c = s.courts.find((x) => x.match); if (!c) break
        s = finishMatch(s, c.id, { winner: (i * seed) % 3 ? 'a' : 'b', scoreA: null, scoreB: null })
      }
      const rows = standings(s), labels = placeLabels(rows)
      const lines = resultsCsv(s).split('\r\n')
      const at = lines.indexOf('Standings')
      const body = lines.slice(at + 2, at + 2 + rows.length)
      body.forEach((line, i) => {
        const rank = line.split(',')[0]
        // the table shows a medal on the podium; the CSV shows the number, with the T in front (T1, T6)
        const n = labels[i].replace(/🥇/, '1').replace(/🥈/, '2').replace(/🥉/, '3')
        const want = labels[i] === '–' ? '' : /T/.test(n) ? 'T' + n.replace('T', '') : n
        expect(rank, `seed ${seed} row ${i} (${rows[i].name})`).toBe(want)
      })
    }
  })
})
