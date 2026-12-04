import { Moon, Sun } from 'lucide-react'
import { setTheme, useTheme, type ThemePref } from '../lib/theme'

const OPTIONS: { id: ThemePref; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
]

/** Two-way Light / Dark switch. `compact` shows icons only; `fill` stretches it to the width of its container. */
export default function ThemeSwitch({ compact = false, fill = false }: { compact?: boolean; fill?: boolean }) {
  const pref = useTheme()
  return (
    <div
      role="radiogroup"
      aria-label="Colour theme"
      className={`glass-strong max-w-full min-w-0 rounded-[18px] p-1 ${fill ? 'flex w-full' : 'inline-flex'}`}
      // A radio group is ONE stop in the Tab order; the arrow keys move between its choices and pick one (the keyboard pattern for radios).
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const group = e.currentTarget
        const next = OPTIONS[(OPTIONS.findIndex((o) => o.id === pref) + step + OPTIONS.length) % OPTIONS.length]
        setTheme(next.id)
        requestAnimationFrame(() => (group.querySelector('[aria-checked="true"]') as HTMLElement | null)?.focus())
      }}
    >
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          role="radio"
          tabIndex={pref === o.id ? 0 : -1}
          aria-checked={pref === o.id}
          aria-label={`${o.label} theme`}
          title={`${o.label} theme`}
          onClick={() => setTheme(o.id)}
          className={`flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl px-1.5 text-xs font-semibold transition ${
            pref === o.id ? 'bg-accent text-accent-ink shadow-sm' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <o.icon size={16} />
          {!compact && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  )
}
