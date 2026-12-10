import { useState } from 'react'
import { ChevronDown, Crown, Flame, Timer, Trophy } from 'lucide-react'
import type { Session } from '../engine/types'
import { PaddleBall } from './art'
import { placeLabels } from './Standings'
import { nameOf, ordinal, playerStandings, podiumOf, standings, summarize, tieNote, tieReasons, type PlayerStat } from '../engine/stats'
import { join, winnerFirstScore } from '../lib/util'
import { distinctGames, isScoredSession } from '../engine/ranking'
import { awardsByName, highlightsNotInAwards } from '../engine/insights'

/** Time on court as minutes ("38 min", "1 h 5 min"); under a minute shows "<1 min", no data shows a dash. */
export function minutes(ms: number): string {
  if (ms <= 0) return '–'
  const m = Math.round(ms / 60000)
  if (m < 1) return '<1 min'
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}

const MEDAL = ['🥇', '🥈', '🥉']
const medal = (i: number) => MEDAL[i] ?? String(i + 1)

/* ----------------------------------------------------------------------------------------------
 * Podium: champion centre-stage, runners-up either side. Built from the same standings as the images.
 * -------------------------------------------------------------------------------------------- */
export function Podium({ rows }: { rows: PlayerStat[] }) {
  const list = podiumOf(rows)
  if (!list.length) return null
  // Classic arrangement when the top three places are one person each: 2nd, 1st, 3rd. With ties there can be more
  // people than that (everyone tied for a place stands together), so they go in order of place, the champions in the middle.
  const classic = list.length === 3 && list.every((x, k) => x.place === k + 1)
  const order = classic ? [list[1], list[0], list[2]] : list
  const padOf = (place: number) => (place === 1 ? 'pt-6 pb-4' : place === 2 ? 'pt-4 pb-3' : 'pt-3 pb-3')
  // At most three side by side: five narrow columns on a phone (52 px each) cut names in the middle of a word and let the caption run into its neighbour. More than three go on a second row.
  const cols = Math.min(order.length, 3)
  const sharing = (place: number) => list.filter((x) => x.place === place).length > 1
  /** "Champion" / "Co-champion", "2nd" / "Tied 2nd" */
  const caption = (place: number) => (place === 1 ? (sharing(1) ? 'Co-champion' : 'Champion') : sharing(place) ? `Tied ${ordinal(place)}` : ordinal(place))
  return (
    <section className="relative mt-5 text-center" aria-label="Podium">
      <div className="grid items-end gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} data-podium-cols={cols}>
        {order.map(({ row: p, place }) => {
          const first = place === 1
          return (
            <div
              key={p.id}
              className={`flex min-w-0 flex-col items-center rounded-[22px] border px-1.5 ${padOf(place)} ${
                first ? 'border-accent/70 bg-accent/[0.12] shadow-[0_0_34px_-10px_rgba(247,198,21,0.75)]' : 'border-[var(--glass-line)] bg-[var(--glass-flat)]'
              }`}
              style={{ boxShadow: first ? undefined : 'inset 0 1px 0 var(--glass-hi)' }}
            >
              <div className={first ? 'text-4xl drop-shadow-[0_0_14px_rgba(255,194,51,0.7)]' : 'text-3xl'}>{first ? '👑' : medal(place - 1)}</div>
              <div className={`mt-1.5 line-clamp-2 w-full px-1 font-medium leading-tight tracking-tight break-words ${first ? 'text-[17px]' : 'text-[15px]'}`}>{p.name}</div>
              <div className="mt-0.5 text-xs tabular-nums text-slate-500 dark:text-slate-400">{p.wins}W · {p.losses}L</div>
              <div className={`mt-1 mb-2.5 w-full px-0.5 text-[11px] font-medium tracking-[0.09em] uppercase [overflow-wrap:anywhere] ${first ? 'text-brand' : 'text-slate-500 dark:text-slate-400'}`}>{caption(place)}</div>
              <div
                className={`grid h-9 w-9 place-items-center rounded-full text-base font-semibold tabular-nums ${
                  first ? 'bg-accent text-accent-ink shadow-[0_6px_18px_-6px_rgba(247,198,21,0.8)]' : 'border border-[var(--glass-line)] bg-[var(--glass)] text-slate-600 dark:text-slate-300'
                }`}
              >
                {place}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** A row of headline numbers. */
export function StatStrip({ s }: { s: Session }) {
  const sum = summarize(s)
  const items: [React.ReactNode, string, string][] = [
    [<PaddleBall key="pb" size={22} glow={false} />, String(sum.matches), 'games'],
    ['👥', String(s.players.length), 'players'],
    ['⏱', minutes(sum.durationMs), 'session'],
    ['🔥', sum.hotStreak ? String(sum.hotStreak.longestStreak) : '–', 'best streak'],
  ]
  return (
    <div className="mt-4 grid grid-cols-4 gap-2">
      {items.map(([e, v, l]) => (
        <div key={l} className="card-flat !rounded-[22px] px-2 py-3 text-center">
          <div className="flex h-5 items-center justify-center text-lg leading-none">{e}</div>
          <div className="mt-1 text-lg font-semibold tabular-nums leading-tight">{v}</div>
          <div className="text-[11px] font-medium tracking-[0.09em] text-slate-500 uppercase dark:text-slate-400">{l}</div>
        </div>
      ))}
    </div>
  )
}

/* ----------------------------------------------------------------------------------------------
 * The three sections that become the three saved images, shown natively in the app theme.
 * -------------------------------------------------------------------------------------------- */
function Section({ emoji, title, hint, children, defaultOpen = true }: { emoji: string; title: string; hint?: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="card-flat mt-4 !rounded-[22px] overflow-hidden">
      <button className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="text-xl">{emoji}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold tracking-tight">{title}</span>
          {hint && <span className="block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
        </span>
        <ChevronDown size={18} className={`text-slate-500 dark:text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="border-t border-[var(--glass-line)]">{children}</div>}
    </section>
  )
}

export function StandingsSection({ s }: { s: Session }) {
  const rows = standings(s)
  const labels = placeLabels(rows)
  const scored = isScoredSession(s.matches)
  const badges = awardsByName(s)
  return (
    <Section emoji="🏆" title="Final standings" hint={isScoredSession(s.matches) ? 'Ranked by wins, then win %, head-to-head, then points' : 'Ranked by wins, then win %, then head-to-head'}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-0 text-sm">
          <thead>
            <tr className="text-left text-[11px] font-medium tracking-[0.09em] text-slate-500 uppercase dark:text-slate-400">
              <th className="px-1.5 py-2 sm:px-4">#</th>
              <th className="w-full px-2 py-2">Player</th>
              <th className="px-2 py-2 text-right whitespace-nowrap">W</th>
              <th className="px-2 py-2 text-right whitespace-nowrap">L</th>
              <th className="px-2 py-2 text-right whitespace-nowrap">Win %</th>
              <th className="px-1.5 py-2 text-right whitespace-nowrap sm:px-4">{scored ? '+/−' : 'Awards'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className={`border-t border-[var(--glass-line)] ${labels[i].startsWith('🥇') ? 'bg-accent/10' : ''}`}>
                <td className="px-1.5 py-2.5 font-semibold tabular-nums whitespace-nowrap sm:px-4">{labels[i]}</td>
                {/* a team in Fixed teams is "A & B": it wraps (at the &) instead of being cut to the first name, so two teams that share a first name can be told apart */}
                <td className="max-w-[7rem] px-1.5 py-2.5 text-[15px] leading-tight font-medium [overflow-wrap:anywhere] sm:max-w-[12rem] sm:px-2">{r.name}</td>
                <td className="px-1.5 py-2.5 sm:px-2 text-right tabular-nums">{r.wins}</td>
                <td className="px-1.5 py-2.5 sm:px-2 text-right tabular-nums">{r.losses}</td>
                <td className="px-1.5 py-2.5 sm:px-2 text-right tabular-nums">{r.wins + r.losses ? `${Math.round(r.winPct * 100)}%` : '–'}</td>
                {scored ? (
                  <td className={`px-1.5 sm:px-4 py-2.5 text-right tabular-nums font-semibold ${r.diff > 0 ? 'text-brand' : r.diff < 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>
                    {r.pf + r.pa ? (r.diff > 0 ? `+${r.diff}` : r.diff) : '–'}
                  </td>
                ) : (
                  <td className="max-w-[5.5rem] px-1.5 py-2.5 text-right leading-tight sm:max-w-none sm:px-4 sm:whitespace-nowrap">{(badges.get(r.name) ?? []).map((a) => <span key={a.id} title={a.title} aria-label={a.title} className="ml-0.5">{a.emoji}</span>)}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {tieNote(rows) && <p className="px-4 pt-2 text-xs text-slate-500 dark:text-slate-400">{tieNote(rows)}</p>}
      {tieReasons(s, rows).length > 0 && (
        <ul aria-label="Why level players are in this order" className="list-disc space-y-0.5 px-4 pt-1 pl-9 text-xs text-slate-500 dark:text-slate-400">
          {tieReasons(s, rows).map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {!scored && [...new Map([...badges.values()].flat().map((a) => [a.id, a])).values()].length > 0 && (
        <p className="px-4 py-2 text-xs text-slate-500 dark:text-slate-400">{[...new Map([...badges.values()].flat().map((a) => [a.id, a])).values()].map((a) => `${a.emoji} ${a.title}`).join('  ·  ')}</p>
      )}
    </Section>
  )
}

/**
 * How even was the night? Judged only on the games each person was there for, so a late joiner or someone who rested is
 * compared with their own time present. Returns null when there is too little to say anything fair.
 */
export function fairnessNote(s: Session): { text: string; even: boolean } | null {
  const rows = playerStandings(s).filter((p) => p.eligible >= 6)
  if (rows.length < 3) return null
  const shares = rows.map((p) => p.played / p.eligible)
  const spread = Math.max(...shares) - Math.min(...shares)
  const most = Math.max(...rows.map((p) => p.played))
  const least = Math.min(...rows.map((p) => p.played))
  const even = spread <= 0.1
  const lo = Math.round(Math.min(...shares) * 100), hi = Math.round(Math.max(...shares) * 100)
  return {
    even,
    text: even
      ? `Everyone who was there got an even share: each player played ${lo === hi ? `${lo}%` : `between ${lo}% and ${hi}%`} of the games they were present for.`
      : `Playing time was a little uneven: shares ranged from ${Math.round(Math.min(...shares) * 100)}% to ${Math.round(Math.max(...shares) * 100)}% of the games each person was present for (${least} to ${most} games).`,
  }
}

export function ParticipationSection({ s }: { s: Session }) {
  const note = fairnessNote(s)
  const rows = [...standings(s)].sort((a, b) => b.played - a.played || b.playMs - a.playMs || a.name.localeCompare(b.name))
  const max = Math.max(1, ...rows.map((r) => r.played))
  return (
    <Section emoji="⏱" title="Games played" hint="How many games each player got, and their minutes on court">
      {note && <p className={`mx-4 mt-3 rounded-2xl border px-3 py-2 text-sm font-medium ${note.even ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : 'border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-200'}`}>{note.even ? '✅ ' : 'ℹ️ '}{note.text}</p>}
      <ul className="space-y-3 px-4 py-4">
        {rows.map((r) => (
          <li key={r.id}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0 text-[15px] font-medium [overflow-wrap:anywhere]">{r.name}</span>
              <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">
                <b className="text-sm text-slate-900 dark:text-white">{r.played}</b> {r.played === 1 ? 'game' : 'games'} · <b className="text-sm text-slate-900 dark:text-white">{minutes(r.playMs)}</b>
              </span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/10">
              <div className="h-full rounded-full bg-accent shadow-[0_0_12px_rgba(247,198,21,0.5)]" style={{ width: `${(r.played / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Section>
  )
}

export function HistorySection({ s }: { s: Session }) {
  const list = distinctGames(s.matches).sort((a, b) => a.seq - b.seq) // one row per game, like the table and the CSV (a backup can hold a game twice)
  return (
    <Section emoji="🕘" title="Match history" hint={`${list.length} ${list.length === 1 ? 'game' : 'games'} in order`} defaultOpen={list.length <= 12}>
      {list.length === 0 ? (
        <p className="px-4 py-4 text-sm text-slate-500 dark:text-slate-400">No games were recorded.</p>
      ) : (
        <ol>
          {list.map((m) => (
            <li key={m.id} className="flex items-center gap-3 border-t border-[var(--glass-line)] px-4 py-2.5 first:border-t-0">
              <span className="w-7 shrink-0 text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">#{m.seq}</span>
              {/* One team per line (as in the History tab), so each pair gets the full width. Side by side, each name had about 70px at 320px and every pair was cut to its first name. */}
              <span className="min-w-0 flex-1 text-sm leading-snug [overflow-wrap:anywhere]">
                <span className={`block ${m.winner === 'a' ? 'font-semibold' : 'text-slate-500 dark:text-slate-400'}`}>{join(m.a.map((id) => nameOf(s, id)))}{m.winner === 'a' && <span aria-label="winner" className="ml-1.5 text-brand">✓</span>}</span>
                <span className={`block ${m.winner === 'b' ? 'font-semibold' : 'text-slate-500 dark:text-slate-400'}`}>{join(m.b.map((id) => nameOf(s, id)))}{m.winner === 'b' && <span aria-label="winner" className="ml-1.5 text-brand">✓</span>}</span>
              </span>
              <span className="min-w-[3.6rem] shrink-0 rounded-xl bg-slate-900/5 px-2 py-1 text-center text-xs font-semibold tabular-nums dark:bg-white/10">
                {m.scoreA !== null ? `${m.scoreA} – ${m.scoreB}` : m.winner ? 'won' : 'N/C'}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  )
}

/** Small highlights (best duo, hot streak, biggest win), shown above the sections. */
export function Highlights({ s }: { s: Session }) {
  const sum = summarize(s)
  const items: { icon: React.ReactNode; label: string; value: string; sub: string }[] = []
  // Only what the awards above do not already say: Best duo repeated Dynamic Duo, and Hot streak repeated On Fire.
  for (const h of highlightsNotInAwards(s)) items.push({ icon: h.key === 'duo' ? <Crown size={16} /> : <Flame size={16} />, label: h.label, value: h.value, sub: h.sub })
  if (sum.biggestWin) items.push({ icon: <Trophy size={16} />, label: 'Biggest win', value: winnerFirstScore(sum.biggestWin), sub: join((sum.biggestWin.winner === 'a' ? sum.biggestWin.a : sum.biggestWin.b).map((id) => nameOf(s, id))) })
  if (!items.length) return null
  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-3">
      {items.map((it) => (
        <div key={it.label} className="card-flat flex items-center gap-3 !rounded-[22px] px-3 py-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/20 text-brand">{it.icon}</span>
          <span className="min-w-0">
            <span className="block text-[11px] font-medium tracking-[0.09em] text-slate-500 uppercase dark:text-slate-400">{it.label}</span>
            {/* wraps instead of cutting: a tied award names everyone who shares it, and an ellipsis hid all but the first name (in the saved picture too) */}
            <span className="block text-[15px] font-medium [overflow-wrap:anywhere]">{it.value}</span>
            <span className="block text-xs text-slate-500 [overflow-wrap:anywhere] dark:text-slate-400">{it.sub}</span>
          </span>
        </div>
      ))}
    </div>
  )
}

export { Timer }
