import { useRef, useState } from 'react'
import { Download, RotateCcw, ShieldCheck, Upload } from 'lucide-react'
import { backupFileName, parseBackup, type Backup } from '../lib/backup'
import { download } from '../lib/exportImage'
import { fmtDate, plural } from '../lib/util'
import { exportAll, hasSafetyCopy, restoreBackup, undoRestore, useData, type RestoreReport } from '../store'
import { Sheet } from './ui'

/** Back up everything to a file, and restore it on this or another device. */
export default function DataSheet({ onClose }: { onClose: () => void }) {
  const { sessions, roster } = useData()
  const input = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<{ backup: Backup; warnings: string[]; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<RestoreReport | null>(null)
  const [saved, setSaved] = useState(false)
  const [reverted, setReverted] = useState(false)
  const [undoFailed, setUndoFailed] = useState(false)
  const [confirmReplace, setConfirmReplace] = useState(false)
  const safety = hasSafetyCopy()

  function save() {
    const blob = new Blob([JSON.stringify(exportAll(), null, 1)], { type: 'application/json' })
    download(blob, backupFileName())
    setSaved(true)
  }

  async function choose(file: File | undefined) {
    setError(null)
    setPicked(null)
    setDone(null)
    if (!file) return
    if (file.size > 25 * 1024 * 1024) return setError('That file is too large to be a Paddl backup.')
    const text = await file.text()
    const r = parseBackup(text)
    if (!r.ok) return setError(r.error)
    setPicked({ backup: r.backup, warnings: r.warnings, name: file.name })
  }

  function restore(mode: 'merge' | 'replace') {
    if (!picked) return
    setDone(restoreBackup(picked.backup, mode))
    setReverted(false) // a new restore has its own safety copy and its own undo: what happened to the last one no longer applies
    setUndoFailed(false)
    setPicked(null)
    setConfirmReplace(false)
  }

  const games = picked ? picked.backup.sessions.reduce((n, s) => n + s.matches.length, 0) : 0

  return (
    <Sheet title="Backup and restore" onClose={onClose}>
      <div className="space-y-5">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Paddl keeps everything on this device. Save a backup file so a cleared browser or a new phone does not lose your sessions and regulars.
        </p>

        <section className="card-flat p-4">
          <div className="flex items-center gap-2 text-[15px] font-semibold"><Download size={18} className="text-brand" /> Save a backup</div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{sessions.length} {sessions.length === 1 ? 'session' : 'sessions'} and {roster.length} saved {roster.length === 1 ? 'player' : 'players'}.</p>
          <button className="btn-primary mt-3 w-full" onClick={save} disabled={!sessions.length && !roster.length}><Download size={18} /> Download backup file</button>
          {saved && <p className="mt-2 text-sm font-medium text-emerald-700 dark:text-emerald-300" role="status">Saved. Keep the file somewhere safe, such as your email or cloud drive.</p>}
        </section>

        <section className="card-flat p-4">
          <div className="flex items-center gap-2 text-[15px] font-semibold"><Upload size={18} className="text-brand" /> Restore from a backup</div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Choose a Paddl backup file. You will see what is inside before anything changes.</p>
          <input ref={input} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = '' }} aria-label="Backup file" />
          <button className="btn-soft mt-3 w-full" onClick={() => input.current?.click()}><Upload size={18} /> Choose backup file</button>

          {error && <p className="mt-3 rounded-2xl border border-red-500/30 bg-red-50 px-3 py-2 text-sm font-medium text-red-800 dark:bg-red-950/50 dark:text-red-200" role="alert">{error}</p>}

          {picked && (
            <div className="card-flat mt-3 space-y-3 p-3">
              <div className="text-[15px] font-semibold">{picked.name}</div>
              <ul className="text-sm text-slate-600 dark:text-slate-300">
                <li>🗓 Saved {fmtDate(picked.backup.exportedAt)}</li>
                <li>📋 {plural(picked.backup.sessions.length, 'session')}, {plural(games, 'game')}</li>
                <li>👥 {picked.backup.roster.length} saved players</li>
              </ul>
              {picked.warnings.length > 0 && (
                <div className="rounded-2xl border border-amber-500/30 bg-amber-100 px-3 py-2 text-xs font-medium text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                  <div className="font-bold">Some items could not be read and will be left out:</div>
                  <ul className="mt-1 list-disc pl-4">{picked.warnings.slice(0, 4).map((w) => <li key={w}>{w}</li>)}</ul>
                  {picked.warnings.length > 4 && <div className="mt-1">…and {picked.warnings.length - 4} more.</div>}
                </div>
              )}
              <button className="btn-primary w-full" onClick={() => restore('merge')}>
                <ShieldCheck size={18} /> Add to what is on this device
              </button>
              <p className="-mt-1 text-xs text-slate-500 dark:text-slate-400">Safest. Keeps everything you have and adds or updates sessions from the file.</p>
              {!confirmReplace ? (
                <button className="btn-ghost w-full text-red-600" onClick={() => setConfirmReplace(true)}>Replace everything with this backup…</button>
              ) : (
                <div className="rounded-2xl border border-red-500/50 bg-red-50 p-3 dark:bg-red-950/50">
                  <p className="text-sm font-semibold text-red-900 dark:text-red-200">Replace everything on this device?</p>
                  <p className="mt-1 text-xs text-red-800 dark:text-red-300">Sessions not in the file are removed. A safety copy of what is here now is kept so you can undo this.</p>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button className="btn-soft" onClick={() => setConfirmReplace(false)}>Keep mine</button>
                    <button className="btn-danger" onClick={() => restore('replace')}>Yes, replace</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {done && done.saved && (
            <p className="mt-3 rounded-2xl border border-emerald-500/30 bg-emerald-100 px-3 py-2 text-sm font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" role="status">
              {done.mode === 'replace'
                ? `Done. This device now has the ${done.sessions} sessions from the backup.`
                : `Done. ${done.added} added, ${done.updated} updated, ${done.kept} already up to date.`}
            </p>
          )}
          {/* The device could not hold the restored sessions: they are on screen only and are gone after a reload, and what was saved before is still there. Never say Done. */}
          {done && !done.saved && (
            <p className="mt-3 rounded-2xl border border-red-500/40 bg-red-100 px-3 py-2 text-sm font-semibold text-red-800 dark:bg-red-950/50 dark:text-red-200" role="alert">
              Not saved. There is not enough room on this device for the restored sessions, so they will be gone when the page is reloaded. Free some space, or save a backup file of what you need first, then try again.
            </p>
          )}
        </section>

        {/* Offered only when there really is a safety copy to go back to (the device can be too full to save one), and a failed undo says so instead of doing nothing. */}
        {safety !== null && !reverted && !(done && !done.saved) && (
          <section className="text-sm text-slate-500 dark:text-slate-400">
            <button
              className="btn-ghost w-full"
              onClick={() => { if (undoRestore()) { setReverted(true); setDone(null); setUndoFailed(false) } else setUndoFailed(true) }}
            >
              <RotateCcw size={16} /> Undo the last restore ({fmtDate(safety)})
            </button>
            {undoFailed && <p role="alert" className="mt-1 text-red-600 dark:text-red-400">Could not undo the restore. The copy of what was here before could not be read.</p>}
          </section>
        )}
        {done && done.saved && safety === null && !reverted && (
          <p className="text-sm text-amber-800 dark:text-amber-300" role="note">There was not enough room on this device to keep a copy of what was here before, so this restore cannot be undone.</p>
        )}
        {reverted && <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300" role="status">Put back exactly as it was before the restore.</p>}
      </div>
    </Sheet>
  )
}
