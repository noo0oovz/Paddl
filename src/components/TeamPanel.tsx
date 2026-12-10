import type { ReactNode } from 'react'

/**
 * Who plays with whom, drawn so it cannot be misread.
 *
 * Two glass panels side by side with a small "vs" between them. Partners are stacked INSIDE their own panel, so a name only ever sits next to its
 * partner and never in a row with an opponent. (Two aligned columns of loose names read as "Tan with Yna, Jess with Bry".) Each panel has a
 * "Team 1" / "Team 2" label and its own coloured guide bar, so colour is never the only cue.
 *
 * A panel is a plain div, never a button: the names inside it are the buttons.
 */
export function MatchTeams({ children, label, className = '' }: { children: ReactNode; label?: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-1.5 ${className}`}>
      {children}
    </div>
  )
}

/** The small "vs" between two panels. */
export function VsMark() {
  return <span aria-label="versus" className="grid w-6 shrink-0 place-items-center text-[10.5px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">vs</span>
}

export function TeamPanel({ team, label, children, className = '' }: { team: 1 | 2; label?: string; children: ReactNode; className?: string }) {
  return (
    <div
      data-team={team}
      className={`flex min-w-0 flex-col gap-0.5 rounded-2xl border px-2.5 py-2 ${team === 1 ? 'border-accent/35 bg-accent/[0.07]' : 'border-team2/35 bg-team2/[0.07]'} ${className}`}
      style={{ boxShadow: 'inset 0 1px 0 var(--glass-hi)' }}
    >
      <div className="text-[10.5px] font-medium tracking-[0.09em] text-slate-500 uppercase dark:text-slate-400">{label ?? `Team ${team}`}</div>
      {children}
    </div>
  )
}

/** One player's row inside a panel: a coloured guide bar, then the name (wraps to two lines on a narrow phone, never cut to nothing). */
export function PlayerRow({ team, children, className = '' }: { team: 1 | 2; children: ReactNode; className?: string }) {
  return (
    <div className={`flex min-h-10 min-w-0 items-center gap-2 ${className}`}>
      <span aria-hidden className={`h-5 w-[3px] shrink-0 rounded-full ${team === 1 ? 'bg-accent' : 'bg-team2'}`} />
      {children}
    </div>
  )
}

/**
 * Splits a session name for the big two-tone title: the last two words are the gold part. One word is all white; two words are one white and one gold.
 * It splits on spaces only (never inside a word), so names with no spaces (CJK and so on) stay whole.
 */
export function splitTitle(name: string): { plain: string; gold: string } {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return { plain: '', gold: '' }
  if (words.length === 1) return { plain: words[0], gold: '' }
  const goldCount = words.length === 2 ? 1 : 2
  return { plain: words.slice(0, words.length - goldCount).join(' '), gold: words.slice(words.length - goldCount).join(' ') }
}

/** The big italic screen title: "Saturday" in white, "Open Play" in gold, then an optional small line. It leaves the top-right clear for the ball in the photo. */
export function ScreenTitle({ title, sub, className = '' }: { title: string; sub?: ReactNode; className?: string }) {
  const { plain, gold } = splitTitle(title)
  return (
    // 7rem leaves the ball in the photo clear, but rem grows with the text size: at 200% it was 224 px of a 320 px screen and the title broke into one letter per line
    <div className={`min-w-0 pr-[min(7rem,26vw)] ${className}`}>
      <h1 tabIndex={-1} className="title-display outline-none text-[28px] [overflow-wrap:anywhere] text-slate-900 min-[400px]:text-[32px] dark:text-white">
        {plain && <span>{plain} </span>}
        {gold && <span className="text-[var(--title-gold)]">{gold}</span>}
      </h1>
      {/* slate-600 in the light theme: slate-500 measured 4.37:1 over the lightest part of the photo veil, just under the 4.5:1 a 13px line needs */}
      {sub && <div className="mt-2 text-[13px] text-slate-600 dark:text-slate-400">{sub}</div>}
    </div>
  )
}
