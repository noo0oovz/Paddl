import type { Session } from '../engine/types'
import { nameOf, placesOf, standings, tieSizes } from '../engine/stats'
import { distinctGames } from '../engine/ranking'

/**
 * The host's own calendar day as 2026-12-05. toISOString() gives the UTC day, which is a different day for hours around midnight (06:30 in Manila is still yesterday in UTC).
 * `offsetMinutes` is the host's distance from UTC the way Date.getTimezoneOffset() reports it (minutes to ADD to local time to get UTC: Manila is -480, Los Angeles 480);
 * it defaults to this device's own, and is a parameter so the behaviour can be tested for any time zone whatever zone the test machine is in.
 */
export function localIsoDate(ms: number, offsetMinutes: number = new Date(ms).getTimezoneOffset()): string {
  const d = new Date(ms - offsetMinutes * 60000) // shift to local time, then read it as if it were UTC
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
}

/**
 * One CSV cell. Quotes are doubled and the cell is wrapped when it holds a comma, quote or line break. A cell that
 * starts with = + - or @ is prefixed with an apostrophe, so a spreadsheet shows it as text instead of running it as
 * a formula (a player named "=HYPERLINK(...)" must not do anything when the file is opened).
 */
export function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return ''
  let s = String(v)
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const row = (cells: (string | number | null | undefined)[]) => cells.map(cell).join(',')

const mins = (ms: number | undefined) => (ms && ms > 0 ? Math.round(ms / 60000) : '')

/** Standings, then every game, in one file. Opens cleanly in Excel, Numbers and Google Sheets. */
export function resultsCsv(s: Session): string {
  const out: string[] = []
  const teams = s.config.format === 'teams'
  out.push(row([s.name]))
  // one game per id everywhere: the standings and summary already count a game stored twice once, so the header and the Games block must too
  const games = distinctGames(s.matches)
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}` // not util.ts's plural(): that file pulls in React, and this one stays free of it
  out.push(row([localIsoDate(s.createdAt), count(games.length, 'game'), count(s.players.length, 'player')]))
  out.push('')
  out.push(row(['Standings']))
  out.push(row(['Rank', teams ? 'Team' : 'Player', 'Wins', 'Losses', 'Win %', 'Points for', 'Points against', 'Difference', 'Games', 'Minutes on court']))
  const ranked = standings(s)
  const places = placesOf(ranked), sizes = tieSizes(ranked)
  ranked.forEach((r, i) => {
    const decided = r.wins + r.losses
    // the same place as the results page (players with the same record share it); a tied place carries a T, and someone who has not played has none
    const rank = decided === 0 ? '' : `${sizes[i] > 1 ? 'T' : ''}${places[i]}`
    out.push(row([rank, r.name, r.wins, r.losses, decided ? Math.round(r.winPct * 100) : '', r.pf || '', r.pa || '', r.pf + r.pa ? r.diff : '', r.played, mins(r.playMs)]))
  })
  out.push('')
  out.push(row(['Games']))
  out.push(row(['Game', 'Court', 'Team A', 'Team B', 'Score A', 'Score B', 'Winner', 'Minutes']))
  for (const m of [...games].sort((a, b) => a.seq - b.seq)) {
    const a = m.a.map((id) => nameOf(s, id)).join(' & ')
    const b = m.b.map((id) => nameOf(s, id)).join(' & ')
    out.push(row([m.seq, m.court, a, b, m.scoreA, m.scoreB, m.winner === 'a' ? a : m.winner === 'b' ? b : 'No contest', mins(m.ms)]))
  }
  // CRLF line endings and a BOM so Excel on Windows reads accented and non-Latin names correctly.
  return '﻿' + out.join('\r\n') + '\r\n'
}
