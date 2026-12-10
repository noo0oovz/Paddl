import { useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Illustration } from './art'
import { useDialog } from '../lib/dialogStack'

/** Bottom sheet on phones, centred dialog on larger screens. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useDialog(box, onClose)
  return (
    <div className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4" onMouseDown={onClose}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="sheet-in glass-strong flex max-h-[92dvh] w-full flex-col rounded-t-[32px] shadow-2xl sm:max-w-lg sm:rounded-[32px]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div aria-hidden className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-slate-500/40 sm:hidden" />
        <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="btn-ghost hit !min-h-9 !px-2" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>
  )
}

export function Segmented<T extends string | number>({
  value, options, onChange,
}: { value: T; options: { value: T; label: string; sub?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={o.value === value}
          className={`min-h-11 rounded-2xl border px-2 py-2 text-sm font-semibold transition ${
            o.value === value
              ? 'border-accent bg-accent text-accent-ink shadow-[0_6px_20px_-8px_rgba(247,198,21,0.7)]'
              : 'border-[var(--glass-line)] bg-[var(--glass)] hover:bg-[var(--glass-strong)]'
          }`}
        >
          {o.label}
          {o.sub && <span className={`block text-xs font-normal ${o.value === value ? 'text-accent-ink/75' : 'text-slate-500'}`}>{o.sub}</span>}
        </button>
      ))}
    </div>
  )
}

export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    // The buttons are 44 px in CSS pixels, not rem: w-11 is 2.75rem, which is 88 px each when the text size is set to 200%, and the row then ran past the right edge of a 320 px screen.
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" className="btn-soft !px-0 w-[44px] shrink-0 text-lg" disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={`Fewer ${label}`}>−</button>
      <div className="min-w-[40px] text-center text-xl font-semibold tabular-nums">{value}</div>
      <button type="button" className="btn-soft !px-0 w-[44px] shrink-0 text-lg" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={`More ${label}`}>+</button>
    </div>
  )
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (b: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className={`flex w-full items-center justify-between gap-3 py-1 text-left ${disabled ? 'cursor-not-allowed opacity-55' : ''}`}>
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        {hint && <span className="block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
      </span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${checked ? 'bg-accent shadow-[0_0_14px_rgba(247,198,21,0.55)]' : 'bg-slate-400/40 dark:bg-white/20'}`}>
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-md transition-all duration-300 [transition-timing-function:var(--spring)] ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
    </button>
  )
}

export function Empty({ title, hint, scene }: { title: string; hint?: string; scene?: 'start' | 'games' | 'players' | 'free' }) {
  return (
    <div className="card min-w-0 p-6 text-center min-[400px]:p-8">
      {scene && <div className="mb-2 text-slate-500 dark:text-slate-300"><Illustration scene={scene} /></div>}
      <div className="font-semibold">{title}</div>
      {hint && <div className="mx-auto mt-1 max-w-xs text-sm text-slate-500 dark:text-slate-400">{hint}</div>}
    </div>
  )
}
