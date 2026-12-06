import { awardsByName } from '../engine/insights'
import { placesOf, standings, tieNote, tieReasons, tieSizes } from '../engine/stats'
import type { PlayerStat } from '../engine/stats'
import type { Session } from '../engine/types'
import { isScoredSession } from '../engine/ranking'
import { Empty } from './ui'
import { ScreenTitle } from './TeamPanel'

export function medal(i: number): string {
  return i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : String(i + 1)
}

/**
 * What to show in the # column for each row (standard competition ranking: 1, 1, 3, 4, 4, 6). Players with the same record share a
 * place and the next place skips them. A tied place carries a T; the top three places show a medal (a medal alone would read as the only
 * holder of it). A player with no decided game shows a dash.
 */
export function placeLabels(rows: PlayerStat[]): string[] {
  const places = placesOf(rows)
  const tied = tieSizes(rows)
  return rows.map((r, i) => {
    if (r.wins + r.losses === 0) return '–'
    const mark = tied[i] > 1 ? 'T' : ''
    return places[i] <= 3 && r.wins > 0 ? medal(places[i] - 1) + mark : mark + places[i]
  })
}

export default function Standings({ s }: { s: Session }) {
  const rows = standings(s)
  const labels = placeLabels(rows)
  const note = s.matches.length > 0 ? tieNote(rows) : null
  const reasons = s.matches.length > 0 ? tieReasons(s, rows) : []
  // the +/- column is shown when points are part of the ranking (every finished game has a score); otherwise the awards are shown instead
  const scored = isScoredSession(s.matches)
  const badges = awardsByName(s)
  if (!s.players.length) return <Empty scene="players" title="No players yet" hint="Open Courts, then Players, to add some." />
  const played = s.matches.length > 0
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-4 pb-6">
      <ScreenTitle title="Standings" className="mb-4" />
      {!played && <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">Standings appear after the first game is recorded.</p>}
      <div className="card-flat overflow-x-auto">
        <table className="w-full min-w-0 text-sm">
          <thead>
            <tr className="border-b border-[var(--glass-line)] text-left text-[11px] font-medium uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400">
              <th className="px-2 sm:px-3 py-2.5">#</th>
              <th className="w-full px-1.5 sm:px-2 py-2.5">Player</th>
              <th className="px-1.5 sm:px-2 py-2.5 text-right whitespace-nowrap">W</th>
              <th className="px-1.5 sm:px-2 py-2.5 text-right whitespace-nowrap">L</th>
              <th className="px-1.5 sm:px-2 py-2.5 text-right whitespace-nowrap">Win %</th>
              <th className="px-1.5 sm:px-2 py-2.5 text-right whitespace-nowrap">{scored ? '+/−' : 'Awards'}</th>
              <th className="px-2 sm:px-3 py-2.5 text-right whitespace-nowrap">GP</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className={`border-b border-[var(--glass-line)] last:border-0 ${played && labels[i].startsWith('🥇') ? 'bg-accent/10' : ''}`}>
                <td className="px-2 sm:px-3 py-2.5 font-semibold whitespace-nowrap tabular-nums">{played ? labels[i] : '–'}</td>
                <td className="max-w-[7rem] px-1.5 py-2.5 text-[15px] leading-tight font-medium [overflow-wrap:anywhere] sm:max-w-[12rem] sm:px-2">
                  {r.name}
                  {r.status !== 'active' && <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">({r.status === 'resting' ? 'break' : 'left'})</span>}
                </td>
                <td className="px-1.5 sm:px-2 py-2.5 text-right tabular-nums">{r.wins}</td>
                <td className="px-1.5 sm:px-2 py-2.5 text-right tabular-nums">{r.losses}</td>
                <td className="px-1.5 sm:px-2 py-2.5 text-right tabular-nums">{r.wins + r.losses ? Math.round(r.winPct * 100) : '–'}</td>
                {scored ? (
                  <td className={`px-2 py-2.5 text-right tabular-nums ${r.diff > 0 ? 'text-brand' : r.diff < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{r.pf + r.pa ? (r.diff > 0 ? `+${r.diff}` : r.diff) : '–'}</td>
                ) : (
                  <td className="max-w-[5.5rem] px-1.5 sm:px-2 py-2.5 text-right leading-tight sm:max-w-none sm:whitespace-nowrap">{(badges.get(r.name) ?? []).map((a) => <span key={a.id} title={a.title} aria-label={a.title} className="ml-0.5">{a.emoji}</span>)}</td>
                )}
                <td className="px-2 sm:px-3 py-2.5 text-right tabular-nums">{r.played}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* The notes sit on a surface of their own: bare over the night photo, the ball's glare right behind them dropped small grey text to about 3:1. */}
      <div className="card-flat mt-3 space-y-1.5 !rounded-2xl px-3.5 py-3 text-xs text-slate-600 dark:text-slate-300">
        {!scored && [...new Map([...badges.values()].flat().map((a) => [a.id, a])).values()].length > 0 && (
          <p>{[...new Map([...badges.values()].flat().map((a) => [a.id, a])).values()].map((a) => `${a.emoji} ${a.title}`).join('  ·  ')}</p>
        )}
        {note && <p>{note}</p>}
        {reasons.length > 0 && (
          <ul aria-label="Why level players are in this order" className="list-disc space-y-0.5 pl-5">
            {reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
        )}
        <p>Ranked by wins, then win %, then head-to-head{isScoredSession(s.matches) ? ', then points' : ''}. GP = games played.</p>
      </div>
    </div>
  )
}
