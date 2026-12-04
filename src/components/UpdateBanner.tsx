import { RefreshCw } from 'lucide-react'
import { applyUpdate, useUpdateReady } from '../lib/update'

/** Shown when a new version is ready. Never reloads by itself, so a game in progress is not interrupted. */
export default function UpdateBanner() {
  const ready = useUpdateReady()
  if (!ready) return null
  return (
    // At the BOTTOM, above the tab bar: at the top it sat on the header and covered End, More and Undo (which could not be tapped until the host pressed Update),
    // and under the status bar of an installed app. The safe-area inset keeps it clear of the home indicator.
    <div role="status" className="paddl-in fixed inset-x-3 bottom-[calc(6.25rem+env(safe-area-inset-bottom))] z-[80] mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-accent/50 border-l-4 border-l-accent bg-slate-900/90 px-4 py-3 text-white shadow-[0_0_40px_-10px_rgba(247,198,21,0.6)] backdrop-blur-xl md:bottom-6">
      <RefreshCw size={18} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1 text-sm font-medium">A new version of Paddl is ready. Your session is saved.</span>
      <button className="btn-primary hit !min-h-9 shrink-0 !px-3" onClick={applyUpdate}>Update</button>
    </div>
  )
}
