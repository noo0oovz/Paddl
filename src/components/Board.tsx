import { useEffect, useRef, useState } from 'react'
import { Check, Crown, Lock, LockOpen, Maximize2, Minimize2, Send, Tv, Undo2, Volume2, VolumeX, X } from 'lucide-react'
import type { Session } from '../engine/types'
import { COURT_TAGS } from '../engine/types'
import { previewQueue, waitingUnits } from '../engine/queue'
import { finishMatch, startCourtById } from '../engine/session'
import { boardStats, etaText, groupWaitMs, longestWait, queueEta, rivalryFor, streakCall, waitText } from '../engine/insights'
import { nameOf } from '../engine/stats'
import { setSound, useSound } from '../lib/cues'
import { buzz } from '../lib/haptics'
import { UNLOCK_HOLD_MS, elapsed, fmtTime, gameIsArmed, join, plural, sendIsArmed, useNow } from '../lib/util'
import { useHold } from '../lib/useHold'
import { useAutoScroll } from '../lib/autoScroll'
import { changeCount, undo, undoIfUnchanged, updateActive, useData } from '../store'
import { CourtLines, PaddleBall } from './art'
import { TeamPanel, VsMark } from './TeamPanel'
import VoiceSheet from './VoiceSheet'
import BoardCourt from './BoardCourt'
import { courtCall, upNextCall } from '../lib/announce'
import { useAnnouncer } from '../lib/useAnnouncer'
import { useDialog } from '../lib/dialogStack'
import { TIME_MARK_MIN } from '../lib/cues'

/**
 * Big-screen scoreboard and queue board: high contrast, large type. Prop a tablet near the courts or cast the tab
 * to a TV. Press and hold the winning team on a court to record the result and bring on the next match without leaving
 * (a quick touch only shows a hint, so a stray touch can never count a game).
 */
export default function Board({ s, onClose }: { s: Session; onClose: () => void }) {
  const now = useNow(5000)
  const { undo: undoDepth } = useData()
  const sound = useSound()
  const [full, setFull] = useState(false)
  // Locked: a bystander or a child cannot record a result by touching the screen. It only lives while the Board is
  // open, so reloading always starts unlocked and nobody can be shut out of their own session.
  const [locked, setLocked] = useState(false)
  // Display mode is the lock plus a quieter screen: no how-to line, because nobody is meant to touch it. Unlocking ends it.
  const [display, setDisplay] = useState(false)
  const [nudge, setNudge] = useState(false)
  const nudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const upcoming = previewQueue(s, 4)
  const contexts: Record<string, string> = Object.fromEntries([
    ...s.courts.map((c) => [c.id, c.match ? String(c.match.gid ?? c.match.startedAt) : 'idle']),
    ['next', upcoming[0] ? [...upcoming[0].a, ...(upcoming[0].b ?? [])].join() : 'none'],
  ])
  const { speakingId, announce: speakNow } = useAnnouncer(contexts)
  const announce = (id: string, text: string) => { speakNow(id, text) }
  const [toast, setToast] = useState<{ text: string; id: number; at: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const eta = queueEta(s, now)
  const firstEmptyId = s.courts.find((c) => !c.match)?.id
  const waiting = waitingUnits(s)
  const longest = longestWait(s, waiting.map((u) => u.ids), now)
  const stats = boardStats(s, now)

  const boardRef = useRef<HTMLDivElement>(null)
  // Display mode is for a screen on a wall that nobody scrolls: with more courts than fit, it glides down and back up on its own (see lib/autoScroll.ts).
  useAutoScroll(boardRef, display)

  // The page behind the Board is locked while it is open, so a swipe always scrolls the Board.
  useEffect(() => {
    const html = document.documentElement
    const body = document.body
    const prev = { h: html.style.overflow, b: body.style.overflow }
    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    return () => { html.style.overflow = prev.h; body.style.overflow = prev.b }
  }, [])

  // Turning the tablet changes the visible height. Re-measure, and keep the scroll position inside the new range,
  // so the Board is never left stuck at a position it can no longer scroll from.
  useEffect(() => {
    const fix = () => {
      const el = boardRef.current
      if (!el) return
      el.style.height = window.innerHeight + 'px'
      requestAnimationFrame(() => {
        el.style.height = '100dvh'
        el.scrollTop = Math.min(el.scrollTop, Math.max(0, el.scrollHeight - el.clientHeight))
      })
    }
    window.addEventListener('resize', fix)
    window.addEventListener('orientationchange', fix)
    window.visualViewport?.addEventListener('resize', fix)
    return () => {
      window.removeEventListener('resize', fix)
      window.removeEventListener('orientationchange', fix)
      window.visualViewport?.removeEventListener('resize', fix)
    }
  }, [])

  // Escape, focus-in, Tab trapping and focus-back are shared with the sheets (useDialog keeps the latest onClose in a ref).
  useDialog(boardRef, onClose)
  // This effect must run ONCE for as long as the Board is open. The parent hands in a new onClose on every render (every
  // game, every clock tick), so if this depended on it, its cleanup would run each time: it would leave full screen and
  // cancel the result toast's timer, so the Board dropped out of full screen after every win and the toast never went away.
  useEffect(() => {
    const onFs = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onFs)
    return () => {
      document.removeEventListener('fullscreenchange', onFs)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  function toggleFull() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void document.documentElement.requestFullscreen?.().catch(() => {})
  }

  function show(text: string) {
    if (timer.current) clearTimeout(timer.current)
    // changeCount() is read AFTER the result was saved, so it names exactly that change
    setToast({ text, id: Date.now(), at: changeCount() })
    timer.current = setTimeout(() => setToast(null), 6000)
  }

  /** A press while the Board is locked: say why nothing happens, so it never looks broken. */
  function nudgeLocked() {
    setNudge(true)
    if (nudgeTimer.current) clearTimeout(nudgeTimer.current)
    nudgeTimer.current = setTimeout(() => setNudge(false), 2500)
  }

  /** Record the win for one side of a court (called when the hold on that team completes). The court refills from the queue straight away. */
  function win(courtId: string, side: 'a' | 'b') {
    if (locked) { nudgeLocked(); return }
    const c = s.courts.find((x) => x.id === courtId)
    if (!c?.match) return
    if (!gameIsArmed(c.match.startedAt)) return // a double tap landing on the game that has just started
    const ids = side === 'a' ? c.match.a : c.match.b
    const gid = c.match.gid
    if (!updateActive((x) => finishMatch(x, courtId, { winner: side, scoreA: null, scoreB: null, expect: gid }))) return // an ignored stale tap
    buzz('win')
    show(`${join(ids.map((id) => nameOf(s, id)))} won on ${c.name}`)
  }

  /** Unlock takes a deliberate press and hold (about a second), so a stray touch cannot undo the lock. */
  const { progress: hold, start: startHold, stop: cancelHold } = useHold(UNLOCK_HOLD_MS, () => { setLocked(false); setDisplay(false) })
  useEffect(() => () => { if (nudgeTimer.current) clearTimeout(nudgeTimer.current) }, [])
  // The toast offers "Undo" for one result, so it must go as soon as anything else happens (a Send, another result): an Undo that can no longer work is worse than none.
  useEffect(() => {
    if (toast && changeCount() !== toast.at) setToast(null)
  }, [s, toast])

  function doUndo() {
    if (undo()) buzz('undo')
    setToast(null)
  }
  /** The toast's Undo takes back the RESULT it names, and only while that is still the latest change: with manual start the host may have sent the next players since,
   *  and a plain undo would then take back that start instead. */
  function undoResult() {
    if (toast && undoIfUnchanged(toast.at)) buzz('undo')
    setToast(null)
  }

  /** Manual start: send the next players to one empty court. A plain tap: starting a game is harmless and can be undone, unlike recording a result. */
  function send(courtId: string) {
    if (locked) { nudgeLocked(); return }
    // a held press on the winning team ends under the Send button of the emptied court: ignore a Send that arrives right after the court was emptied
    if (!sendIsArmed(s.courts.find((x) => x.id === courtId)?.emptiedAt)) return
    if (updateActive((x) => startCourtById(x, courtId))) buzz('win')
  }

  const iconBtn = 'btn border border-white/15 bg-[var(--glass-flat)] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:bg-white/10'

  return (
    <div ref={boardRef} className="board-scroll fixed inset-x-0 top-0 z-[60] overflow-y-auto overscroll-contain bg-[#0a0c12] p-4 text-white sm:p-6" style={{ height: '100dvh', touchAction: 'pan-y', WebkitOverflowScrolling: 'touch' }} role="dialog" aria-modal="true" aria-label="Court board">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(50rem_30rem_at_8%_-10%,rgba(247,198,21,0.1),transparent_60%),radial-gradient(46rem_28rem_at_100%_0%,rgba(127,208,255,0.07),transparent_60%),linear-gradient(180deg,#0d1019,#0a0c12_40%,#07090e)]" />
      <div className="mx-auto max-w-[1600px] min-[1900px]:max-w-[2300px]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.25em] text-accent"><span className="live-dot" /> PADDL · LIVE BOARD</div>
            <div className="title-display truncate text-3xl sm:text-5xl">{s.name}</div>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-base font-medium text-slate-300 sm:text-lg" aria-label="Session summary">
              <span className="tabular-nums text-white">{fmtTime(now)}</span>
              <span>{plural(stats.games, 'game')} played</span>
              <span>{stats.playing} playing</span>
              {stats.waiting > 0 && <span>{stats.waiting} waiting</span>}
              {stats.longestWaitMs !== null && <span className="text-accent">longest wait {Math.floor(stats.longestWaitMs / 60000)} min</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={doUndo} disabled={!undoDepth} className={iconBtn} aria-label="Undo last action" title="Undo"><Undo2 size={20} /> <span className="hidden sm:inline">Undo</span></button>
            <button onClick={() => setSound(!sound)} className={iconBtn} aria-pressed={sound} aria-label={sound ? 'Mute chimes' : 'Turn chimes on'} title="Chimes (the beep when a game starts)">
              {sound ? <Volume2 size={20} /> : <VolumeX size={20} />}
            </button>
            {!locked && (
              <button onClick={() => { setLocked(true); setDisplay(true) }} className={iconBtn} aria-label="Display mode" title="Display mode: lock the board and hide the how-to line, for a screen on the wall"><Tv size={20} /> <span className="hidden sm:inline">Display</span></button>
            )}
            {locked ? (
              <button
                onPointerDown={startHold} onPointerUp={cancelHold} onPointerLeave={cancelHold} onPointerCancel={cancelHold} onBlur={cancelHold}
                onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); startHold() } }} onKeyUp={cancelHold}
                className="btn relative overflow-hidden border border-amber-400/60 bg-[#2b1500] text-amber-200 select-none" style={{ touchAction: 'none' }}
                aria-label="Locked. Press and hold to unlock" aria-pressed title="Locked: taps on winners are ignored. Press and hold to unlock."
              >
                <span aria-hidden className="absolute inset-y-0 left-0 bg-amber-400/45" style={{ width: `${hold * 100}%` }} />
                <Lock size={20} className="relative" /> <span className="relative">Hold to unlock</span>
              </button>
            ) : (
              <button onClick={() => setLocked(true)} className={iconBtn} aria-label="Lock the board" title="Lock: ignore taps on winners (for a tablet others can touch)"><LockOpen size={20} /> <span className="hidden sm:inline">Lock</span></button>
            )}
            <button onClick={() => setVoiceOpen(true)} className={iconBtn} aria-label="Announcer voice settings" title="Choose the announcer voice"><Volume2 size={20} /> <span className="hidden sm:inline">Voice</span></button>
            {document.fullscreenEnabled && (
              <button onClick={toggleFull} className={iconBtn} aria-label={full ? 'Exit full screen' : 'Full screen'}>
                {full ? <Minimize2 size={20} /> : <Maximize2 size={20} />} <span className="hidden sm:inline">{full ? 'Exit' : 'Full screen'}</span>
              </button>
            )}
            <button onClick={onClose} className={iconBtn} aria-label="Close board"><X size={20} /> <span className="hidden sm:inline">Close</span></button>
          </div>
        </div>

        {s.courts.some((c) => c.match || s.config.manualStart) && !display && (
          <p className={`mb-3 text-sm font-medium ${locked ? 'text-amber-300' : 'text-slate-300'}`}>{locked ? '🔒 Locked: touching a team does nothing. Press and hold the lock button to unlock.' : s.config.manualStart ? '👆 Press and hold the winning team for 1 second to record the result. Then tap Send to put the next players on that court.' : '👆 Press and hold the winning team for 1 second to record the result and start the next match.'}</p>
        )}

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className={`grid grid-cols-[minmax(0,1fr)] gap-4 ${s.courts.length > 1 ? 'md:grid-cols-[repeat(2,minmax(0,1fr))]' : ''}`}>
            {s.courts.map((c) => {
              const m = c.match
              const call = streakCall(s, c.id)
              const riv = m ? rivalryFor(s, m.a, m.b) : null
              const mins = m ? Math.max(0, now - m.startedAt) / 60000 : 0
              const pct = m ? Math.min(100, (mins / TIME_MARK_MIN) * 100) : 100
              const barColor = !m ? 'bg-slate-700' : mins >= TIME_MARK_MIN ? 'bg-red-600' : mins >= 10 ? 'bg-amber-400' : 'bg-sky-500'
              return (
                <section key={`${c.id}:${m ? m.startedAt : 'idle'}`} className="paddl-in court-new card-flat relative flex flex-col overflow-hidden !rounded-[22px] !border-white/15 !bg-[rgba(16,19,27,0.82)]">
                  {/* The court name never breaks into lines of its own (min-w-0 + truncate for a very long one) and the badges and timer wrap onto a second row
                      instead of running past the card: on a narrow screen three badges cut "Challenger" to "Challen" and pushed the timer outside the card. */}
                  <div className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-white/10 px-5 py-3">
                    <span aria-hidden className="absolute inset-x-0 top-0 h-1.5 bg-white/10" />
                    <span aria-hidden title={m ? `${Math.floor(mins)} min on court` : undefined} className={`absolute top-0 left-0 h-1.5 transition-[width] duration-1000 ${barColor}`} style={{ width: `${pct}%` }} />
                    <h2 className="flex min-w-0 max-w-full items-center gap-2 text-2xl font-semibold tracking-tight sm:text-3xl"><span className="shrink-0"><PaddleBall size={30} glow={false} /></span> <span className="min-w-0 truncate whitespace-nowrap">{c.name}</span></h2>
                    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-sm font-medium text-slate-200">
                      {c.tags?.map((t) => <span key={t} className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 whitespace-nowrap">{COURT_TAGS[t].emoji} {COURT_TAGS[t].label}</span>)}
                      {m && <span className="whitespace-nowrap tabular-nums">⏱ {elapsed(m.startedAt, now)}</span>}
                    </div>
                  </div>
                  {m ? (
                    <div className="flex flex-1 flex-col justify-center gap-2 p-4 sm:p-5">
                      <BoardCourt
                        label={`${c.name}: ${join(m.a.map((id) => nameOf(s, id)))} versus ${join(m.b.map((id) => nameOf(s, id)))}`}
                        a={{ names: m.a.map((id) => nameOf(s, id)), label: join(m.a.map((id) => nameOf(s, id))) }}
                        b={{ names: m.b.map((id) => nameOf(s, id)), label: join(m.b.map((id) => nameOf(s, id))) }}
                        king={m.streak > 0}
                        locked={locked}
                        onWinA={() => win(c.id, 'a')}
                        onWinB={() => win(c.id, 'b')}
                        onLockedPress={nudgeLocked}
                      />
                      <button
                        onClick={() => announce(c.id, courtCall(c.name, m.a.map((id) => nameOf(s, id)), m.b.map((id) => nameOf(s, id))))}
                        aria-label={speakingId === c.id ? `Stop announcing ${c.name}` : `Call out ${c.name}`}
                        aria-pressed={speakingId === c.id}
                        className={`btn border border-white/15 bg-white/[0.07] text-white hover:bg-white/10 ${speakingId === c.id ? 'speaking-pulse !border-accent !bg-accent/15 !text-accent' : ''}`}
                      >
                        <Volume2 size={20} /> {speakingId === c.id ? 'Calling out… tap to stop' : 'Call out this court'}
                      </button>
                      {call && <div className="flex items-center gap-2 rounded-2xl border border-amber-400/30 bg-amber-500/15 px-4 py-2 text-lg font-semibold text-amber-300"><Crown size={20} /> {call}</div>}
                      {riv && <div className="rounded-2xl border border-sky-500/30 bg-sky-500/15 px-4 py-2 text-base font-medium text-sky-300">{riv.text}</div>}
                    </div>
                  ) : s.config.manualStart ? (
                    <div className="relative p-8 text-center text-xl text-slate-300">
                      <CourtLines className="pointer-events-none absolute inset-0 m-auto w-4/5 text-white/10" />
                      {upcoming[0]?.b && c.id === firstEmptyId ? (
                        <div className="relative space-y-4">
                          <p className="text-base font-medium tracking-[0.09em] text-slate-400 uppercase">Next to send</p>
                          <p className="text-2xl font-semibold [overflow-wrap:anywhere]">{join(upcoming[0].a.map((id) => nameOf(s, id)))} <span className="text-slate-400">vs</span> {join(upcoming[0].b.map((id) => nameOf(s, id)))}</p>
                        </div>
                      ) : null}
                      {upcoming[0]?.b ? (
                        <button
                          onClick={() => send(c.id)}
                          aria-disabled={locked || undefined}
                          aria-label={`Send ${s.config.format === 'doubles' ? '4 players' : s.config.format === 'teams' ? '2 teams' : '2 players'} to ${c.name}`}
                          className={`btn-primary relative mt-5 !min-h-14 w-full text-lg ${locked ? 'opacity-50' : ''}`}
                        >
                          <Send size={22} /> Send {s.config.format === 'doubles' ? '4 players' : s.config.format === 'teams' ? '2 teams' : '2 players'} to this court
                        </button>
                      ) : (
                        <span className="relative">⏳ Waiting for players</span>
                      )}
                    </div>
                  ) : (
                    <div className="relative p-10 text-center text-xl text-slate-400">
                      <CourtLines className="pointer-events-none absolute inset-0 m-auto w-4/5 text-white/10" />
                      <span className="relative">{c.hold ? `${join(c.hold.ids.map((id) => nameOf(s, id)))} hold the court, waiting for challengers` : '⏳ Waiting for players'}</span>
                    </div>
                  )}
                </section>
              )
            })}
          </div>

          <aside className="space-y-4">
            <section className="rounded-[22px] border border-accent/35 bg-[rgba(24,21,10,0.86)] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_0_40px_-18px_rgba(247,198,21,0.55)]">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-2xl font-semibold tracking-tight text-accent">⏭ ON DECK</h2>
                {upcoming[0] && (
                  <button
                    onClick={() => announce('next', upNextCall(upcoming[0].a.map((id) => nameOf(s, id)), upcoming[0].b ? upcoming[0].b.map((id) => nameOf(s, id)) : null))}
                    aria-label={speakingId === 'next' ? 'Stop announcing the next match' : 'Call out the next match'}
                    aria-pressed={speakingId === 'next'}
                    className={`btn border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 ${speakingId === 'next' ? 'speaking-pulse !border-accent !bg-accent/15 !text-accent' : ''}`}
                  >
                    <Volume2 size={20} /> {speakingId === 'next' ? 'Stop' : 'Call out'}
                  </button>
                )}
              </div>
              {s.config.mode === 'mystery' && <p className="-mt-2 mb-3 text-sm font-medium text-amber-200/80">Mystery mix: teams are a surprise when the game starts.</p>}
              {upcoming.length === 0 ? (
                <p className="text-lg text-slate-400">{waiting.length === 0 ? '✅ Everyone is on court.' : 'Waiting for enough players.'}</p>
              ) : (
                <ol className="space-y-3">
                  {upcoming.map((m, i) => {
                    const t = etaText(eta.get(m.a[0]), !!s.config.manualStart)
                    return (
                      <li key={i} className={`rounded-2xl border p-4 ${i === 0 ? 'border-accent/50 bg-accent/[0.12] ring-2 ring-accent/50' : 'border-white/10 bg-white/[0.05]'}`}>
                        <div className="mb-2 flex items-center justify-between text-[11px] font-medium tracking-[0.09em] text-slate-400">
                          <span>{i === 0 ? 'UP NEXT' : `THEN #${i + 1}`}</span>
                          {t && <span className="text-amber-300">⏱ {t}</span>}
                        </div>
                        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-1.5">
                          <TeamPanel team={1} className="!px-3 !py-2.5">
                            {m.a.map((id) => (
                              <div key={id} className="flex min-w-0 items-center gap-2">
                                <span aria-hidden className="h-6 w-[3px] shrink-0 rounded-full bg-accent" />
                                <span className="min-w-0 text-xl leading-tight font-medium [overflow-wrap:anywhere]">{nameOf(s, id)}</span>
                              </div>
                            ))}
                          </TeamPanel>
                          {m.b ? (
                            <>
                              <VsMark />
                              <TeamPanel team={2} className="!px-3 !py-2.5">
                                {m.b.map((id) => (
                                  <div key={id} className="flex min-w-0 items-center gap-2">
                                    <span aria-hidden className="h-6 w-[3px] shrink-0 rounded-full bg-team2" />
                                    <span className="min-w-0 text-xl leading-tight font-medium [overflow-wrap:anywhere]">{nameOf(s, id)}</span>
                                  </div>
                                ))}
                              </TeamPanel>
                            </>
                          ) : (
                            <div className="col-span-2 self-center pl-2 text-base text-slate-400">challenging the winners</div>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              )}
            </section>

            {waiting.length > 0 && (
              <section className="card-flat !rounded-[22px] !bg-[rgba(16,19,27,0.82)] p-5">
                <h2 className="mb-3 text-[13px] font-medium tracking-[0.09em] text-slate-400">🕘 WAITING LINE</h2>
                <div className="flex flex-wrap gap-2">
                  {waiting.map((u, i) => {
                    const t = etaText(eta.get(u.ids[0]), !!s.config.manualStart)
                    const w = waitText(groupWaitMs(s, u.ids, now))
                    return (
                      <span key={u.key} className={`max-w-full rounded-full border px-4 py-2 text-lg font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] [overflow-wrap:anywhere] ${longest?.index === i ? 'border-accent/70 bg-accent/10' : 'border-white/15 bg-white/[0.06]'}`}>
                        {u.ids.map((id) => nameOf(s, id)).join(' & ')}
                        {w && <span className="ml-2 text-sm font-medium text-slate-300">{w}</span>}
                        {t && <span className="ml-2 text-sm font-medium text-slate-400">{t}</span>}
                      </span>
                    )
                  })}
                </div>
              </section>
            )}
          </aside>
        </div>
      </div>

      {voiceOpen && <VoiceSheet onClose={() => setVoiceOpen(false)} />}
      {nudge && (
        <div role="status" className="paddl-in fixed inset-x-4 bottom-32 z-[70] mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-amber-400/50 bg-[#1c120a] px-4 py-3 text-amber-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.15),0_12px_32px_-12px_rgba(0,0,0,0.8)]">
          <Lock size={20} className="shrink-0" /> <span className="text-base font-semibold">The board is locked. Press and hold the lock button to unlock it.</span>
        </div>
      )}
      {toast && (
        <div key={toast.id} role="status" className="paddl-in fixed inset-x-4 bottom-4 z-[70] mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-accent/40 bg-[#141620] px-4 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_0_40px_-10px_rgba(247,198,21,0.55)]">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-accent-ink"><Check size={18} /></span>
          <span className="min-w-0 flex-1 text-base font-semibold [overflow-wrap:anywhere]">🏆 {toast.text}</span>
          <button onClick={undoResult} className="btn-toast !min-h-10 shrink-0 !px-4"><Undo2 size={16} /> Undo</button>
        </div>
      )}
    </div>
  )
}
