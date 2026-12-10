import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HardDriveDownload, HelpCircle, Home, MoreHorizontal, Smartphone } from 'lucide-react'
import ThemeSwitch from './ThemeSwitch'
import HapticsToggle from './HapticsToggle'

/** Phone header "more" menu: keeps the title readable by tucking theme, help and all-sessions away. */
export default function MoreMenu({ onHelp, onHome, onData, onInstall }: { onHelp: () => void; onHome: () => void; onData: () => void; onInstall: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  /**
   * How far to slide the panel right so it stays on screen: on a narrow phone the button is not at the screen's edge, so a panel right-aligned to it ran off
   * the left. It moves by its `right` offset, not by a transform: the entrance animation owns `transform` and would hide the shift for its first 0.28 s.
   */
  const [shift, setShift] = useState(0)

  useLayoutEffect(() => {
    if (!open || !panel.current) { setShift(0); return }
    const r = panel.current.getBoundingClientRect()
    const margin = 8
    const left = r.left - shift // where it sits with no shift
    const right = r.right - shift
    const max = document.documentElement.clientWidth
    // move right if it starts off the left edge, left if it ends off the right edge, but never push either edge out
    let dx = 0
    if (left < margin) dx = margin - left
    else if (right > max - margin) dx = max - margin - right
    setShift(dx)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent | TouchEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    // Escape closes the menu and hands focus back to the button that opened it: it used to drop to the page, and a keyboard user had to start from the top again
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('mousedown', away)
    document.addEventListener('touchstart', away)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('touchstart', away)
      window.removeEventListener('keydown', esc)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button ref={trigger} className="btn-soft hit !min-h-9 !px-2.5" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label="More options" title="More"><MoreHorizontal size={18} /></button>
      {open && (
        <div ref={panel} style={shift ? { right: `${-shift}px` } : undefined} className="paddl-in absolute right-0 z-30 mt-2 w-64 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-10rem)] overflow-y-auto overscroll-contain glass-strong space-y-2 rounded-2xl p-3 shadow-2xl">
          <div className="label !mb-1">Theme</div>
          <ThemeSwitch fill />
          <HapticsToggle />
          <button className="btn-ghost w-full justify-start" onClick={() => { setOpen(false); onHelp() }}><HelpCircle size={18} /> How to use</button>
          <button className="btn-ghost w-full justify-start" onClick={() => { setOpen(false); onInstall() }}><Smartphone size={18} /> Add to home screen</button>
          <button className="btn-ghost w-full justify-start" onClick={() => { setOpen(false); onData() }}><HardDriveDownload size={18} /> Backup and restore</button>
          <button className="btn-ghost w-full justify-start" onClick={() => { setOpen(false); onHome() }}><Home size={18} /> All sessions</button>
        </div>
      )}
    </div>
  )
}
