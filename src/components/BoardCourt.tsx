import { useEffect, useRef, useState } from 'react'
import { Crown } from 'lucide-react'
import { Vs } from './art'
import { useFitText } from '../lib/fitText'
import { useHold } from '../lib/useHold'
import { winHoldMs } from '../lib/util'

/**
 * A small pickleball court seen from above, for the Board. The top half is one team and the bottom half the other;
 * each half is ONE big target that records that team's win when it is PRESSED AND HELD (a quick touch only shows a hint). The centre line splits a half into a left and a right
 * service box, one name in each (doubles), or one name across the half (singles). The net runs through the middle
 * with the VS ball on it, between the two kitchens.
 *
 * Names are drawn as large as they can be while still fitting their box: a long name shrinks, a short one is capped,
 * all names on a court share one size so they look even, and it re-fits when the court is resized (turning the tablet,
 * more courts on screen) or the names change.
 */
export default function BoardCourt({
  a, b, king, locked, label, onWinA, onWinB, onLockedPress,
}: {
  a: { names: string[]; label: string }
  b: { names: string[]; label: string }
  king?: boolean
  locked?: boolean
  label: string
  onWinA: () => void
  onWinB: () => void
  /** A press while the Board is locked: the Board explains why nothing happens. */
  onLockedPress?: () => void
}) {
  const doubles = a.names.length > 1 || b.names.length > 1
  const all = [...a.names, ...b.names]
  // each name sits in one service box (half the court wide) in doubles, or the whole half in singles
  const { ref, size } = useFitText(all, { min: 13, max: 60, maxHeight: 62, weight: 600 })

  return (
    <div ref={ref} role="group" aria-label={label} className="board-court relative rounded-[1.4rem] p-3 sm:p-4">
      {/* gold corner brackets */}
      <span aria-hidden className="absolute top-1 left-1 h-6 w-9 rounded-tl-2xl border-t-[3px] border-l-[3px] border-accent/80" />
      <span aria-hidden className="absolute top-1 right-1 h-6 w-9 rounded-tr-2xl border-t-[3px] border-r-[3px] border-accent/80" />
      <span aria-hidden className="absolute bottom-1 left-1 h-6 w-9 rounded-bl-2xl border-b-[3px] border-l-[3px] border-accent/80" />
      <span aria-hidden className="absolute right-1 bottom-1 h-6 w-9 rounded-br-2xl border-b-[3px] border-r-[3px] border-accent/80" />

      <div className="relative overflow-hidden rounded-2xl border-2 border-accent/25 bg-gradient-to-b from-[#141824] via-[#0d1017] to-[#090b11] shadow-[inset_0_1px_0_rgba(255,255,255,0.1),inset_0_0_40px_rgba(0,0,0,0.4)]">
        <Half side="top" teamNo={1} team={a} fontSize={size} doubles={doubles} king={king} locked={locked} onWin={onWinA} onLockedPress={onLockedPress} />
        {/* the kitchens and the net */}
        <div className="board-net relative grid h-[4.25rem] grid-cols-2 border-y-2 border-accent/30 bg-[repeating-linear-gradient(135deg,rgba(247,198,21,0.07)_0_2px,transparent_2px_7px)] sm:h-[4.75rem]" aria-hidden>
          {/* the net is the dashed line through the exact middle of the strip, with the VS ball on it. The KITCHEN labels sit either
              side of the ball, level with it (they used to hang below the line, which pulled the ball up and made it look off-centre). */}
          <span className="board-kitchen self-center justify-self-center pr-8 text-xs font-bold tracking-[0.3em] text-slate-400">KITCHEN</span>
          <span className="board-kitchen self-center justify-self-center pl-8 text-xs font-bold tracking-[0.3em] text-slate-400">KITCHEN</span>
          <span className="absolute inset-x-0 top-1/2 h-0 -translate-y-1/2 border-t-[3px] border-dashed border-accent/70" />
          <span className="absolute top-1/2 -left-0.5 h-3 w-3 -translate-y-1/2 rounded-full bg-accent/80" />
          <span className="absolute top-1/2 -right-0.5 h-3 w-3 -translate-y-1/2 rounded-full bg-accent/80" />
          <span className="absolute top-1/2 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2"><Vs big /></span>
        </div>
        <Half side="bottom" teamNo={2} team={b} fontSize={size} doubles={doubles} locked={locked} onWin={onWinB} onLockedPress={onLockedPress} />
      </div>
    </div>
  )
}

/** A touch that wanders further than this is a scroll or a drag, not a press. */
const MOVE_LIMIT = 10

function Half({
  side, teamNo, team, fontSize, doubles, king, locked, onWin, onLockedPress,
}: {
  side: 'top' | 'bottom'
  teamNo: 1 | 2
  team: { names: string[]; label: string }
  fontSize: number
  doubles: boolean
  king?: boolean
  locked?: boolean
  onWin: () => void
  onLockedPress?: () => void
}) {
  const [hint, setHint] = useState(false)
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const down = useRef<{ x: number; y: number } | null>(null)
  const { progress, start, stop } = useHold(winHoldMs(), onWin)
  useEffect(() => () => { if (hintTimer.current) clearTimeout(hintTimer.current) }, [])

  function showHint() {
    setHint(true)
    if (hintTimer.current) clearTimeout(hintTimer.current)
    hintTimer.current = setTimeout(() => setHint(false), 1600)
  }
  /** Finger or key lifted before the hold finished: nothing is recorded, and a person who only tapped is told what to do. */
  function release(showTheHint: boolean) {
    down.current = null
    if (stop() && showTheHint) showHint()
  }
  /** The hold was abandoned for another reason (the finger wandered off, the touch was taken over by a scroll): no hint. */
  const cancel = () => release(false)

  return (
    <button
      type="button"
      aria-label={`${team.label} won`}
      aria-description="Press and hold to record the win"
      aria-disabled={locked || undefined}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        if (locked) { onLockedPress?.(); return }
        down.current = { x: e.clientX, y: e.clientY }
        start()
      }}
      onPointerMove={(e) => {
        const d = down.current
        if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_LIMIT) cancel()
      }}
      onPointerUp={() => release(true)}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onBlur={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault()
          if (locked) { onLockedPress?.(); return }
          start()
        }
      }}
      onKeyUp={(e) => { if (e.key === 'Enter' || e.key === ' ') release(true) }}
      onClick={(e) => e.preventDefault()}
      style={{ touchAction: 'pan-y', WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
      className={`group relative block w-full text-center transition ${locked ? 'cursor-not-allowed' : 'hover:bg-accent/10 focus-visible:bg-accent/10'} ${king ? 'bg-accent/10' : ''}`}
    >
      {/* the hold filling up: gold rising from the edge nearest the net, so it reads as "charging" and is seen from across the court */}
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-x-0 ${side === 'top' ? 'bottom-0' : 'top-0'} bg-accent/35`}
        style={{ height: `${progress * 100}%`, boxShadow: progress > 0 ? 'inset 0 0 0 3px rgba(247,198,21,0.85)' : undefined, opacity: progress > 0 ? 1 : 0 }}
      />
      {/* which team this half is, in words (colour is never the only cue): Team 1 gold, Team 2 blue */}
      {king && <Crown aria-hidden size={18} className={`pointer-events-none absolute ${side === 'top' ? 'top-1.5 right-2' : 'right-2 bottom-1.5'} text-accent`} />}
      {/* the centre line between the two service boxes */}
      {doubles && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 w-0 border-l-2 border-accent/25" />}
      {side === 'top' && <span aria-hidden className={`pointer-events-none relative block px-4 pt-2 text-left text-[11px] leading-none font-semibold tracking-[0.12em] uppercase ${teamNo === 1 ? 'text-accent' : 'text-team2'}`}>Team {teamNo}</span>}
      <span className={`grid ${doubles ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {team.names.map((n, i) => (
          <span key={i} data-fit-box className="relative flex min-h-[4.5rem] items-center justify-center py-5 pr-3.5 pl-5 sm:min-h-[5.5rem]">
            {/* the team's guide bar beside the name: gold for Team 1, blue for Team 2 */}
            <span aria-hidden className={`pointer-events-none absolute top-1/2 left-2 h-[46%] w-[3px] -translate-y-1/2 rounded-full ${teamNo === 1 ? 'bg-accent' : 'bg-team2'}`} />
            <span
              data-fit-text
              // The size is fitted for ONE line (useFitText), so ordinary names are untouched. A name too long for one line even at the smallest size (a full name on a
              // 1366x768 laptop, or any long name on a phone) wraps between its words onto a second line instead of ending in "…", so nobody's name is cut off.
              className={`block w-full overflow-hidden font-bold tracking-tight [overflow-wrap:break-word] ${fontSize <= 13.5 ? 'line-clamp-2' : 'text-ellipsis whitespace-nowrap'} ${king ? 'text-green-200' : 'text-white'}`}
              style={{ fontSize, lineHeight: 1.1 }}
              title={n}
            >
              {n}
            </span>
          </span>
        ))}
      </span>
      {side !== 'top' && <span aria-hidden className={`pointer-events-none relative block px-4 pb-2 text-left text-[11px] leading-none font-semibold tracking-[0.12em] uppercase ${teamNo === 1 ? 'text-accent' : 'text-team2'}`}>Team {teamNo}</span>}
      {hint && (
        <span role="status" className="pointer-events-none absolute inset-x-3 top-1/2 z-10 -translate-y-1/2 rounded-2xl bg-[#0a0c12]/95 px-3 py-2 text-base font-bold text-accent shadow-lg ring-1 ring-accent/60 sm:text-lg">
          Hold to record the win
        </span>
      )}
    </button>
  )
}
