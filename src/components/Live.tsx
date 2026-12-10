import { Fragment, useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, Megaphone, Send, Settings2, Trash2, ArrowUpToLine, Ban, Clock, Crown, LogIn, LogOut, Moon, Monitor, Plus, Repeat2, Shuffle, Trophy, Undo2, UserPlus, Users, Volume2, VolumeX } from 'lucide-react'
import { COURT_TAGS, tagHint, type Court, type CourtTag, type Session } from '../engine/types'
import { previewQueue, waitingUnits, unitsNeeded } from '../engine/queue'
import { countMatches, playedOf, nameOf } from '../engine/stats'
import { etaIn, etaText, groupWaitMs, longestWait, queueEta, rivalryFor, streakCall, streakHolders, waitText } from '../engine/insights'
import { TIME_MARK_MIN, chime, setSound, useSound } from '../lib/cues'
import Board from './Board'
import { useConfirm } from './Confirm'
import { MatchTeams, PlayerRow, ScreenTitle, TeamPanel, VsMark } from './TeamPanel'
import {
  addCourt, addPlayer, addTeam, cancelMatch, clearPriority, finishMatch, playNext, pullOut, remixCourt, remixNext, renamePlayer, sendBack, planCourtRemoval, removeCourt, MAX_COURTS, setLevel,
  setStatus, substitute, swapOutOfNext, toggleCourtTag, nameTaken, nameKey, norm, isKing, courtsReadyToStart, startAllEmptyCourts, startCourtById, type Result,
} from '../engine/session'
import { validateScore } from '../engine/validate'
import { changeCount, latestSession, undoIfUnchanged, updateActive } from '../store'
import { buzz } from '../lib/haptics'
import { cut, elapsed, gameIsArmed, isEnter, join, plural, sendIsArmed, useNow } from '../lib/util'
import { Empty, Sheet } from './ui'
import VoiceSheet from './VoiceSheet'
import { courtCall, upNextCall } from '../lib/announce'
import { useAnnouncer } from '../lib/useAnnouncer'
import { useNewlyOnDeck } from '../lib/useNewlyOnDeck'
import { hintsSeen, markHintsSeen } from '../lib/hints'

export default function Live({ s }: { s: Session }) {
  const now = useNow()
  const [scoring, setScoring] = useState<string | null>(null)
  const [people, setPeople] = useState(false)
  const [adding, setAdding] = useState(false)
  const [subFor, setSubFor] = useState<{ court: string; id: string } | null>(null)
  const [waitFor, setWaitFor] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The toast offered after a result is recorded, so a mis-tap can be taken back right where it happened.
  const [won, setWon] = useState<{ text: string; id: number; at: number } | null>(null)
  const wonTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [board, setBoard] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  // What each call-out is about: the game on that court (or the upcoming match). It stops if that changes.
  const nextUp = previewQueue(s, 1)[0]
  const contexts: Record<string, string> = Object.fromEntries([
    ...s.courts.map((c) => [c.id, c.match ? String(c.match.gid ?? c.match.startedAt) : 'idle']),
    ['next', nextUp ? [...nextUp.a, ...(nextUp.b ?? [])].join() : 'none'],
  ])
  const { speakingId, announce: speakNow } = useAnnouncer(contexts)
  function announce(id: string, text: string) {
    if (!speakNow(id, text)) flash('This browser cannot speak out loud. Try Chrome or Safari.')
  }
  const [tagFor, setTagFor] = useState<string | null>(null)
  const sound = useSound()

  // Cues: a chime when a new match is locked in on a court, and a ping when a court hits the time mark.
  const startedKey = s.courts.map((c) => (c.match ? c.match.startedAt : 0)).join(',')
  const lastStarted = useRef(startedKey)
  useEffect(() => {
    if (lastStarted.current !== startedKey && s.courts.some((c) => c.match && Date.now() - c.match.startedAt < 4000)) chime('match')
    lastStarted.current = startedKey
  }, [startedKey, s.courts])
  useEffect(() => {
    for (const c of s.courts) {
      const st = c.match?.startedAt
      // one ping per game for its whole life (the record lives outside this screen: it used to be lost whenever the Courts tab was left, so every return to it rang again)
      const key = c.match ? `${s.id}:${c.match.gid ?? st}` : null
      if (st && key && !pingedGames.has(key) && now - st >= TIME_MARK_MIN * 60000) {
        pingedGames.add(key)
        chime('timer')
      }
    }
  }, [now, s.courts, s.id])

  function flash(msg: string) {
    if (noteTimer.current) clearTimeout(noteTimer.current)
    setNote(msg)
    noteTimer.current = setTimeout(() => setNote(null), 3500)
  }

  /** A result was recorded: show who won with an Undo button next to it (the same as on the Board). */
  function showWon(text: string) {
    if (wonTimer.current) clearTimeout(wonTimer.current)
    // changeCount() is read AFTER the result was saved, so it names exactly that change.
    setWon({ text, id: Date.now(), at: changeCount() })
    wonTimer.current = setTimeout(() => setWon(null), 6000)
  }
  useEffect(() => () => { if (noteTimer.current) clearTimeout(noteTimer.current); if (wonTimer.current) clearTimeout(wonTimer.current) }, [])
  // The toast says "Undo this result", so it must only stay while that result is still the latest thing that happened.
  useEffect(() => {
    if (won && changeCount() !== won.at) setWon(null)
  }, [s, won])

  /** Run a remix; tell the host when no different match-up was possible. */
  function remix(fn: (x: Session) => Session, what: string) {
    const changed = fn(s) !== s
    if (changed) updateActive(fn)
    // With nobody waiting, a Reshuffle cannot change anything either (the only free players are the four who just finished), so do not send the host there.
    flash(changed
      ? `${what} redrawn.`
      : waitingPlayers === 0
        ? `No different match-up is possible: everyone who is free has to play. Add a spare player, or bring someone back from a break, to get more variety.`
        : `No different match-up is possible for ${what.toLowerCase()} with the players waiting. To mix more, tap Reshuffle on a court game, or add a player.`)
  }

  /** One tap: send a player out of the next match to the back of the line; the next in line steps up. */
  function swapNext(id: string) {
    const changed = swapOutOfNext(s, id) !== s
    if (changed) updateActive((x) => swapOutOfNext(x, id))
    flash(changed ? `${nameOf(s, id)} sent to the back. Next in line steps up.` : 'Nobody else is waiting to take that spot.')
  }

  const counts = countMatches(s.matches)
  const waiting = waitingUnits(s)
  const waitingPlayers = waiting.reduce((n, u) => n + u.ids.length, 0)
  const longest = longestWait(s, waiting.map((u) => u.ids), now)
  const onDeckNow = useNewlyOnDeck(nextUp ? [...nextUp.a, ...(nextUp.b ?? [])] : [])
  const need = unitsNeeded(s.config.format)
  const upcoming = previewQueue(s, 4)
  const eta = queueEta(s, now)
  const resting = s.players.filter((p) => p.status === 'resting')
  const freeCourts = s.courts.filter((c) => !c.match).length
  const manual = !!s.config.manualStart
  // With manual start, the players of the game that Send would start next are shown in the "Next to send" box on the empty court, so their chips in the waiting line
  // do not each repeat "ready to send" (four chips with the same words said nothing).
  const readyNow = new Set(manual && nextUp ? [...nextUp.a, ...(nextUp.b ?? [])] : [])
  const firstEmpty = s.courts.find((c) => !c.match)

  /** Manual start: send the next players to ONE court. Focus moves to the new game's win button so a keyboard or screen-reader user lands on it. */
  function send(courtId: string) {
    // the second tap of a double tap on a "won" button lands on this button (the court card has just shrunk): it must not send the same four straight back
    if (!sendIsArmed(s.courts.find((x) => x.id === courtId)?.emptiedAt)) return
    if (!updateActive((x) => startCourtById(x, courtId))) { flash('Not enough players are free to start a game here yet.'); return }
    buzz('win')
    refocusCourt = courtId
  }
  /** Manual start: send players to EVERY empty court, in order, each drawn from whoever is still free. */
  function sendAll() {
    const started = courtsReadyToStart(s)
    if (!updateActive((x) => startAllEmptyCourts(x))) { flash('Not enough players are free to start a game yet.'); return }
    buzz('win')
    if (started < freeCourts) flash(`${started} of the ${freeCourts} empty courts started. The others need more players to be free.`)
  }
  // How many of the empty courts a "send to all" would really start right now. Asked of the engine (the same draw, on a copy), not worked out from the number of
  // waiting players: a Fixed team is two players but one unit, so that sum said "all 4 empty courts" when only 2 could start.
  const readyCourts = manual ? courtsReadyToStart(s) : 0

  const court = s.courts.find((c) => c.id === scoring)

  // First-time tips go away once the host has recorded a game (they stay in Help).
  const showHints = !hintsSeen() && s.matches.length === 0
  useEffect(() => { if (s.matches.length > 0) markHintsSeen() }, [s.matches.length])

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-4 pb-6">
      <ScreenTitle
        className="mb-4"
        title={s.name}
        sub={<>{s.matches.length} {s.matches.length === 1 ? 'game' : 'games'} played · {manual ? `${s.courts.reduce((n, c) => n + (c.match ? c.match.a.length + c.match.b.length : 0), 0)} on court · ${waitingPlayers} waiting` : `${s.players.filter((p) => p.status === 'active').length} playing`}</>}
      />
      <div className="mb-3 flex flex-wrap items-center justify-end gap-x-2 gap-y-2">
        <div className="flex flex-wrap gap-2">
          <button className="btn-soft hit !min-h-10 !px-3" onClick={() => setVoiceOpen(true)} aria-label="Announcer voice settings" title="Choose the announcer voice"><Megaphone size={18} /> <span className="hidden min-[480px]:inline">Voice</span></button>
          <button className="btn-soft hit !min-h-10 !px-3" onClick={() => setSound(!sound)} aria-pressed={sound} aria-label={sound ? 'Mute chimes' : 'Turn chimes on'} title={sound ? 'Chimes on (tap to mute). This is the beep when a game starts; use the Call out buttons to announce players.' : 'Chimes off (tap to turn on)'}>
            {sound ? <Volume2 size={18} /> : <VolumeX size={18} />} <span className="hidden min-[480px]:inline">{sound ? 'Chimes on' : 'Chimes off'}</span>
          </button>
          <button className="btn-soft hit !min-h-10" onClick={() => setBoard(true)} title="Big-screen board for a tablet or TV"><Monitor size={18} /> <span className="hidden min-[420px]:inline">Board</span></button>
          <button className="btn-primary hit !min-h-10" onClick={() => setAdding(true)} aria-label={s.config.format === 'teams' ? 'Add a late team' : 'Add a late player'} title="Someone just arrived? Add them without ending the session"><UserPlus size={18} /> <span className="hidden min-[360px]:inline">{s.config.format === 'teams' ? 'Add team' : 'Add'}</span></button>
          <button className="btn-soft hit !min-h-10" onClick={() => setPeople(true)} title="Breaks, renames and who has left"><Users size={18} /> <span className="hidden min-[420px]:inline">Players</span></button>
        </div>
      </div>

      {nextUp && (
        <button
          type="button"
          onClick={() => document.getElementById('next-match')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          className="glass-strong sticky top-14 z-10 mb-2 flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-[13px] lg:hidden"
          aria-label="Up next: show the next match"
        >
          <span className="shrink-0 text-xs font-extrabold tracking-wide text-brand uppercase">Up next</span>
          <span className="line-clamp-2 min-w-0 flex-1 leading-snug font-medium [overflow-wrap:anywhere]">
            {join(nextUp.a.map((id) => nameOf(s, id)))}{nextUp.b ? ` vs ${join(nextUp.b.map((id) => nameOf(s, id)))}` : ' challenge the winners'}
            {etaText(eta.get(nextUp.a[0]), manual) && <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{etaText(eta.get(nextUp.a[0]), manual)}</span>}
          </span>
        </button>
      )}

      {waiting.length > 0 && (
        <button
          type="button"
          onClick={() => document.getElementById('waiting-line')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          className="hit card-flat mb-3 flex w-full items-center gap-2 !rounded-2xl px-3.5 py-2 text-left text-xs font-medium text-slate-600 lg:hidden dark:text-slate-300"
          title="Show the waiting line"
        >
          <Users size={14} className="shrink-0" />
          <span>{plural(waitingPlayers, 'player')} waiting</span>
          {longest && <span className="ml-auto text-brand">longest {Math.floor(longest.ms / 60000)} min</span>}
        </button>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          {/* A floating message, always on screen: it used to sit at the top of the page, so a tap on Redraw or Swap further down answered out of sight. */}
          {note && (
            <div role="status" aria-live="polite" className="paddl-in glass-strong pointer-events-none fixed inset-x-4 bottom-[calc(7.75rem+env(safe-area-inset-bottom))] z-[56] mx-auto max-w-md rounded-2xl !border-emerald-500/40 px-3.5 py-2.5 text-sm leading-snug font-medium text-emerald-700 [overflow-wrap:break-word] md:bottom-6 dark:text-emerald-300">
              {note}
            </div>
          )}
          {/* Two courts side by side only where each card gets enough room for names: a phone in landscape (640 to 767, no sidebar), or a screen wide enough for
              the 240px sidebar AND the 340px waiting column with room for an 11-letter name on one line (1340 and up, measured: at 1280 "Bartholomew" still broke). In between (768 to 1339) the sidebar and the waiting column left each card about 190px
              and names broke letter by letter ("An/a"), so there it is one column. The ranges do not overlap on purpose: Tailwind writes its rules in its own
              order, not the order they appear here, so overlapping ones (md: one column over sm: two) were won by whichever landed last in the file. */}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 min-[640px]:max-[767px]:grid-cols-[repeat(2,minmax(0,1fr))] min-[1340px]:grid-cols-[repeat(2,minmax(0,1fr))]">
            {s.courts.map((c) => (
              <CourtCard key={`${c.id}:${c.match ? c.match.startedAt : 'idle'}`} s={s} c={c} now={now} speaking={speakingId === c.id} sendNext={c.id === firstEmpty?.id ? nextUp : undefined} canSend={!!nextUp && !!nextUp.b} onSend={() => send(c.id)} onAnnounce={(text) => announce(c.id, text)} onWin={(side, gid) => { if (!c.match || !gameIsArmed(c.match.startedAt)) return; const ids = side === 'a' ? c.match?.a : c.match?.b; if (updateActive((x) => finishMatch(x, c.id, { winner: side, scoreA: null, scoreB: null, expect: gid }))) { buzz('win'); refocusCourt = c.id; showWon(`${join((ids ?? []).map((id) => nameOf(s, id)))} won on ${c.name}`) } }} onScore={() => setScoring(c.id)} onTags={() => setTagFor(c.id)} onSub={(id) => setSubFor({ court: c.id, id })} onRemix={() => remix((x) => remixCourt(x, c.id), c.name)} />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
            <span className="text-slate-500">{s.courts.length} {s.courts.length === 1 ? 'court' : 'courts'}</span>
            <button className="btn-soft hit !min-h-10" onClick={() => {
              // say what really happened: the new court only fills when enough players are free (it used to promise "straight away" with the line too short)
              let filled = false
              updateActive((x) => { const next = addCourt(x); filled = !!next.courts[next.courts.length - 1]?.match; return next })
              flash(manual ? 'Court added. Send players to it when you are ready.' : filled ? 'Court added. It filled from the queue straight away.' : `Court added. It starts when ${need} ${s.config.format === 'teams' ? 'teams are' : 'players are'} free.`)
            }} disabled={s.courts.length >= MAX_COURTS}>
              <Plus size={16} /> Add court
            </button>
            {manual && readyCourts >= 2 && (
              // "all" only when every empty court can be started; with fewer players than courts it says how many will be, so the button never promises more than it does
              <button className="btn-primary hit !min-h-10" onClick={sendAll} aria-label={readyCourts === freeCourts ? `Send players to all ${readyCourts} empty courts` : `Send players to ${readyCourts} of the ${freeCourts} empty courts`}>
                <Send size={16} /> {readyCourts === freeCourts ? `Send to all ${readyCourts} empty courts` : `Send to ${readyCourts} of the ${freeCourts} empty courts`}
              </button>
            )}
            {showHints && <span className="text-xs text-slate-500 dark:text-slate-400">To remove one, tap its <Settings2 size={12} className="inline" /> icon.</span>}
          </div>
          <NextMatch speaking={speakingId === 'next'} onAnnounce={(text) => announce('next', text)} hints={showHints} s={s} eta={eta} upcoming={upcoming} freeCourts={freeCourts} waiting={waiting.length} need={need} onPick={setWaitFor} onSwap={swapNext} onRemix={() => remix(remixNext, 'Next match')} />
        </div>

        <aside className="min-w-0 space-y-4">
          <section id="waiting-line" className="card scroll-mt-28 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold">Waiting line</h2>
              <span className="shrink-0 whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold dark:bg-slate-800">{waitingPlayers} waiting</span>
            </div>
            {waiting.length === 0 && (
              <p className="text-sm text-slate-500 dark:text-slate-400">Everyone is on court.</p>
            )}
            {waiting.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-semibold text-slate-500">Games played · how long waited · when up (tap a name to move)</div>
                {/* The name and the games played stay in one piece (a name may wrap between words, never inside one); only the wait time and the estimate drop to a
                    second line when the chip is narrow. As loose flex items the name itself used to break letter by letter ("Un/a") beside a 340px column. */}
                <div className="flex flex-wrap gap-x-1.5 gap-y-3">
                  {waiting.map((u, i) => (
                    <button key={u.key} onClick={() => setWaitFor(u.ids[0])} className={`chip max-w-full !flex-wrap !justify-start gap-x-1 ${longest?.index === i ? 'ring-2 ring-accent/70' : ''} ${u.ids.some((id) => onDeckNow.has(id)) ? 'chip-called' : ''}`} title={longest?.index === i ? 'Has waited the longest' : undefined}>
                      <span className="min-w-0 [overflow-wrap:break-word]">
                        {u.pri < 0 && <span title="Playing next">⏭ </span>}
                        {u.pri > 0 && <span title="Sent to back">⏬ </span>}
                        {u.ids.map((id) => nameOf(s, id)).join(' & ')} <span className="text-slate-400 whitespace-nowrap">· {s.players.filter((p) => u.ids.includes(p.id)).reduce((n, p) => Math.max(n, playedOf(p, counts)), 0)}</span>
                      </span>
                      {waitText(groupWaitMs(s, u.ids, now)) && <span className="text-xs font-normal whitespace-nowrap text-slate-500 dark:text-slate-400">{waitText(groupWaitMs(s, u.ids, now))}</span>}
                      {(!manual || !readyNow.has(u.ids[0])) && etaText(eta.get(u.ids[0]), manual) && <span className="text-xs font-normal whitespace-nowrap text-green-700 dark:text-green-400">{etaText(eta.get(u.ids[0]), manual)}</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {resting.length > 0 && (
            <section className="card p-4">
              <h2 className="mb-2 flex items-center gap-2 font-bold"><Moon size={16} /> On a break</h2>
              <div className="flex flex-wrap gap-2">
                {resting.map((p) => (
                  <button key={p.id} className="btn-soft hit !min-h-9 !px-3" onClick={() => updateActive((x) => setStatus(x, p.id, 'active'))}>
                    {p.name} <span className="text-green-700 dark:text-green-400">Back</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>

      {court?.match && <ScoreSheet s={s} court={court} onClose={() => setScoring(null)} />}
      {people && <PeopleSheet s={s} onClose={() => setPeople(false)} />}
      {adding && <AddPlayerSheet s={s} onClose={() => setAdding(false)} />}
      {voiceOpen && <VoiceSheet onClose={() => setVoiceOpen(false)} />}
      {won && (
        <div key={won.id} role="status" aria-live="polite" className="paddl-in fixed inset-x-3 top-[3.75rem] z-[55] mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-accent/40 bg-slate-900/95 px-3 py-2.5 text-white shadow-[0_0_40px_-10px_rgba(247,198,21,0.6)] backdrop-blur-xl md:top-auto md:bottom-4">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent text-accent-ink"><Trophy size={15} /></span>
          <span className="min-w-0 flex-1 text-sm leading-snug font-bold [overflow-wrap:anywhere]">{won.text}</span>
          <button className="btn-toast hit !min-h-9 shrink-0 !px-3" onClick={() => { if (undoIfUnchanged(won.at)) buzz('undo'); setWon(null) }} aria-label="Undo this result"><Undo2 size={15} /> Undo</button>
        </div>
      )}
      {board && <Board s={s} onClose={() => setBoard(false)} />}
      {tagFor && <TagSheet s={s} courtId={tagFor} onClose={() => setTagFor(null)} onNote={flash} />}
      {waitFor && <WaitSheet s={s} id={waitFor} onClose={() => setWaitFor(null)} />}
      {subFor && <SubSheet s={s} courtId={subFor.court} outId={subFor.id} onClose={() => setSubFor(null)} />}
    </div>
  )
}

/** Rename a player in the app's own dialog (the browser's prompt looks out of place and cannot explain why a name is refused). */
function RenameSheet({ s, id, onClose }: { s: Session; id: string; onClose: () => void }) {
  const p = s.players.find((x) => x.id === id)
  const [text, setText] = useState(p?.name ?? '')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.select() }, [])
  if (!p) return null
  const clean = norm(text)
  const same = clean === p.name
  const taken = !same && !!clean && nameTaken(s, clean, p.id)
  const problem = !clean ? 'A name cannot be empty.' : taken ? `${clean} is already in this session.` : null
  function save() {
    if (problem) return
    if (!same) updateActive((x) => renamePlayer(x, p!.id, cut(clean, 30)))
    onClose()
  }
  return (
    <Sheet title="Rename player" onClose={onClose}>
      <div className="space-y-3">
        <label className="label" htmlFor="rename">Name</label>
        <input id="rename" ref={input} className="input" value={text} maxLength={30} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (isEnter(e)) { e.preventDefault(); save() } }} autoCapitalize="words" />
        {problem && <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">{problem}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-soft !min-h-12" onClick={onClose}>Cancel</button>
          <button className="btn-primary !min-h-12" onClick={save} disabled={!!problem}>{same ? 'Done' : 'Save'}</button>
        </div>
      </div>
    </Sheet>
  )
}

/** The games that have already rung the over-time ping, kept for as long as the page is open (not per screen, which forgot them on every tab change). */
const pingedGames = new Set<string>()

/** After a result is recorded the court is redrawn as a new card, which drops the focus a keyboard or screen-reader user had. */
let refocusCourt: string | null = null

type Preview = ReturnType<typeof previewQueue>[number]

/** The words on a Send button: four players in doubles, two in singles, two teams in Fixed teams. */
function sendWords(format: Session['config']['format']): { text: string; count: string; need: string } {
  if (format === 'singles') return { text: 'Send 2 players to this court', count: '2 players', need: '2 players' }
  if (format === 'teams') return { text: 'Send 2 teams to this court', count: '2 teams', need: '2 teams' }
  return { text: 'Send 4 players to this court', count: '4 players', need: '4 players' }
}

function CourtCard({ s, c, now, speaking, sendNext, canSend, onSend, onAnnounce, onScore, onSub, onRemix, onWin, onTags }: { s: Session; c: Court; now: number; speaking: boolean; sendNext: Preview | undefined; canSend: boolean; onSend: () => void; onAnnounce: (text: string) => void; onScore: () => void; onSub: (id: string) => void; onRemix: () => void; onWin: (side: 'a' | 'b', gid: number | undefined) => void; onTags: () => void }) {
  const m = c.match
  const sendLabel = sendWords(s.config.format)
  const winners = isKing(s, c)
  const call = streakCall(s, c.id)
  const riv = m ? rivalryFor(s, m.a, m.b) : null
  const overTime = !!m && now - m.startedAt >= TIME_MARK_MIN * 60000
  // Time on court as a bar: cyan, then orange from 10 minutes, then red at the time mark (never gold: gold is the brand colour).
  const mins = m ? Math.max(0, now - m.startedAt) / 60000 : 0
  const pct = m ? Math.min(100, (mins / TIME_MARK_MIN) * 100) : 100
  const barColor = !m ? 'bg-slate-600' : mins >= TIME_MARK_MIN ? 'bg-red-600' : mins >= 10 ? 'bg-amber-400' : 'bg-sky-500'
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    if (refocusCourt !== c.id) return
    refocusCourt = null
    if (document.activeElement && document.activeElement !== document.body) return
    // after a result the card is empty again in manual mode: focus goes to its Send button; otherwise to the win button of the new game
    const el = card.current?.querySelector<HTMLElement>('button[aria-label$=" won"], button[data-send]') ?? card.current
    el?.focus({ preventScroll: true })
  }, [c.id])
  return (
    <section ref={card} tabIndex={-1} className="card paddl-in court-new overflow-hidden outline-none">
      <div className="relative flex items-center justify-between border-b border-[var(--glass-line)] px-4 py-2.5">
        <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-slate-500/20" />
        <span aria-hidden title={m ? `${Math.floor(mins)} min on court` : undefined} className={`absolute top-0 left-0 h-[3px] transition-[width] duration-1000 ${barColor}`} style={{ width: `${pct}%` }} />
        <h2 className="font-semibold whitespace-nowrap">{c.name}</h2>
        <button onClick={onTags} className="hit ml-2 grid h-8 w-8 place-items-center rounded-full bg-slate-500/15 hover:bg-slate-500/25" aria-label={`${c.name} settings`} title="Court settings: badges and remove"><Settings2 size={15} /></button>
        {m && (
          <button
            onClick={() => onAnnounce(courtCall(c.name, m.a.map((id) => nameOf(s, id)), m.b.map((id) => nameOf(s, id))))}
            className={`hit ml-3 grid h-8 w-8 place-items-center rounded-full ${speaking ? 'speaking-pulse bg-accent text-accent-ink' : 'bg-slate-500/15 hover:bg-slate-500/25'}`}
            aria-label={speaking ? `Stop announcing ${c.name}` : `Call out ${c.name}`}
            aria-pressed={speaking}
            title={speaking ? 'Calling out the players. Tap to stop.' : 'Call out the players on this court'}
          >
            <Volume2 size={15} />
          </button>
        )}
        <span className="flex-1" />
        {m && (
          <span className="flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-300">
            {winners && m.streak > 0 && <span className="mr-1 flex items-center gap-1 rounded-full bg-accent/20 px-2 py-0.5 text-green-700 dark:text-accent"><Crown size={12} /> {m.streak} in a row</span>}
            <Clock size={12} /> {elapsed(m.startedAt, now)}
          </span>
        )}
      </div>
      {!!c.tags?.length && (
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-800/50">
          {c.tags.map((tag) => (
            <span key={tag} title={tagHint(tag, s.config.manualStart)} className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 shadow-sm dark:bg-slate-700 dark:text-slate-100">{COURT_TAGS[tag].emoji} {COURT_TAGS[tag].label}</span>
          ))}
        </div>
      )}
      {m && overTime && <div className="bg-amber-100 px-3 py-1 text-center text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">⏱ Over {TIME_MARK_MIN} minutes on this court</div>}
      {call && <div className="flex items-center gap-1.5 bg-amber-50 px-3 py-1.5 text-sm font-bold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200"><Crown size={15} /> {call}</div>}
      {m ? (
        <div className="p-3">
          {/* Two team panels side by side. Partners are stacked INSIDE their own panel, so nobody can read it as Tan with Yna. */}
          <MatchTeams label={`${c.name} court`}>
            <Half s={s} ids={m.a} team={1} kings={winners && m.streak > 0 ? streakHolders(m) : undefined} onSub={onSub} />
            <VsMark />
            <Half s={s} ids={m.b} team={2} onSub={onSub} />
          </MatchTeams>
          <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
            {/* Both result buttons look the same: a solid gold one read as "this team already won". Only the trophy carries the team colour (gold Team 1, blue Team 2), like the guide bars in the panels. */}
            <button className="btn-soft !min-h-12 min-w-0 !justify-start !px-4" data-win="a" onClick={() => onWin('a', m.gid)} aria-label={`${join(m.a.map((id) => nameOf(s, id)))} won`}>
              <Trophy size={18} className="shrink-0 text-amber-700 dark:text-accent" aria-hidden /> <span className="truncate">{join(m.a.map((id) => nameOf(s, id)))} won</span>
            </button>
            <button className="btn-soft !min-h-12 min-w-0 !justify-start !px-4" data-win="b" onClick={() => onWin('b', m.gid)} aria-label={`${join(m.b.map((id) => nameOf(s, id)))} won`}>
              <Trophy size={18} className="shrink-0 text-sky-700 dark:text-team2" aria-hidden /> <span className="truncate">{join(m.b.map((id) => nameOf(s, id)))} won</span>
            </button>
          </div>
          {riv && <p className="mt-3 rounded-xl bg-sky-100 px-3 py-1.5 text-center text-sm font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-300">{riv.text}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn-soft hit flex-1 !min-h-9" onClick={onScore} title="Enter the score, or mark no contest / cancel">Score…</button>
            <button className="btn-soft hit flex-1 !min-h-9 whitespace-nowrap" onClick={onRemix} title="Reshuffle this game: the four on court go back to the line and a different four are picked" aria-label={`Reshuffle ${c.name}`}>
              <Shuffle size={16} /> Reshuffle
            </button>
          </div>
        </div>
      ) : s.config.manualStart ? (
        // Manual start: the court stays empty until the host sends the next players. Only the FIRST empty court shows who would go (sendNext): that is exactly what
        // its Send starts. A second empty court is drawn from whoever is left AFTER the first is sent, so it is not shown a list that would then change.
        <div className="p-4 text-center text-sm text-slate-500 dark:text-slate-400">
          {canSend ? (
            <>
              {sendNext && (
                <>
                  <p className="mb-1 text-xs font-medium tracking-[0.09em] uppercase">Next to send</p>
                  <p className="mb-3 [overflow-wrap:anywhere] font-semibold text-slate-800 dark:text-slate-100">
                    {join(sendNext.a.map((id) => nameOf(s, id)))} <span className="font-normal text-slate-500 dark:text-slate-400">vs</span> {join((sendNext.b ?? []).map((id) => nameOf(s, id)))}
                  </p>
                </>
              )}
              <button data-send className="btn-primary !min-h-12 w-full" onClick={onSend} aria-label={`Send ${sendLabel.count} to ${c.name}`}>
                <Send size={18} className="shrink-0" /> {sendLabel.text}
              </button>
            </>
          ) : (
            <p>Waiting for {sendLabel.need} to be free. Then send them here.</p>
          )}
        </div>
      ) : (
        <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
          {c.hold ? (
            <>
              <div className="mb-1 font-semibold text-slate-700 dark:text-slate-200">{join(c.hold.ids.map((id) => nameOf(s, id)))}</div>
              holding the court, waiting for challengers
            </>
          ) : (
            'Waiting for players'
          )}
        </div>
      )}
    </section>
  )
}

/** One team's panel on a court: its players stacked, each a button that opens the swap sheet. */
function Half({ s, ids, team, kings, onSub }: { s: Session; ids: string[]; team: 1 | 2; kings?: string[]; onSub: (id: string) => void }) {
  return (
    <TeamPanel team={team}>
      {ids.map((id) => (
        <PlayerRow key={id} team={team}>
          <button
            onClick={() => onSub(id)}
            title="Tap to swap this player"
            className={`flex min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-xl px-1 text-left text-[15px] leading-tight font-medium [overflow-wrap:anywhere] transition active:scale-[0.97] ${
              kings?.includes(id) ? 'bg-accent text-accent-ink' : 'hover:bg-white/10'
            }`}
          >
            {kings?.includes(id) && <Crown size={14} className="shrink-0" aria-label="on a winning streak" />}
            <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{nameOf(s, id)}</span>
          </button>
        </PlayerRow>
      ))}
    </TeamPanel>
  )
}

function ScoreSheet({ s, court, onClose }: { s: Session; court: Court; onClose: () => void }) {
  const { ask, dialog } = useConfirm()
  const m = court.match!
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const nameA = join(m.a.map((id) => nameOf(s, id)))
  const nameB = join(m.b.map((id) => nameOf(s, id)))
  const haveScores = a !== '' && b !== ''
  const error = haveScores ? validateScore(Number(a), Number(b), s.config) : null

  function done(r: Result) {
    if (updateActive((x) => finishMatch(x, court.id, r))) buzz('win')
    onClose()
  }
  const submitScore = () => {
    if (!haveScores || error) return
    const sa = Number(a)
    const sb = Number(b)
    done({ winner: sa > sb ? 'a' : 'b', scoreA: sa, scoreB: sb })
  }

  return (
    <>
    <Sheet title={`${court.name}: score or result`} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
          {(['a', 'b'] as const).map((side) => (
            <Fragment key={side}>
              {side === 'b' && <VsMark />}
              <button
                onClick={() => done({ winner: side, scoreA: null, scoreB: null })}
                className={['card-flat flex min-h-20 flex-col items-center justify-center p-3 text-center text-[15px] font-medium transition active:scale-[0.97]', side === 'a' ? '!border-accent/40 !bg-accent/[0.07] hover:!border-accent' : '!border-team2/40 !bg-team2/[0.07] hover:!border-team2'].join(' ')}
              >
                {side === 'a' ? nameA : nameB}
                <span className="mt-1 block text-xs font-medium text-slate-500 dark:text-slate-400">won</span>
              </button>
            </Fragment>
          ))}
        </div>

        <p className="py-1 text-center text-xs text-slate-500 dark:text-slate-400">tap a winner above, or enter the score for point difference</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label truncate">{nameA}</span>
            <input inputMode="numeric" pattern="[0-9]*" className="input text-center text-2xl font-semibold" value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, '').slice(0, 2))} />
          </label>
          <label className="block">
            <span className="label truncate">{nameB}</span>
            <input inputMode="numeric" pattern="[0-9]*" className="input text-center text-2xl font-semibold" value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, '').slice(0, 2))} onKeyDown={(e) => { if (isEnter(e)) { e.preventDefault(); submitScore() } }} />
          </label>
        </div>
        {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
        <button className="btn-primary w-full !min-h-12" disabled={!haveScores || !!error} onClick={submitScore}>Save score</button>

        <div className="flex gap-2 border-t border-[var(--glass-line)] pt-3">
          <button className="btn-soft flex-1" onClick={() => done({ winner: null, scoreA: null, scoreB: null })}><Ban size={16} /> No contest</button>
          <button
            className="btn-ghost flex-1 text-red-600"
            onClick={() => ask({
              title: 'Cancel this game?',
              body: 'It will not be recorded, and everyone goes back to the queue.',
              confirmLabel: 'Cancel game',
              danger: true,
              onConfirm: () => { updateActive((x) => cancelMatch(x, court.id)); onClose() },
            })}
          >
            Cancel game
          </button>
        </div>
      </div>
    </Sheet>
    {dialog}
    </>
  )
}

function SubSheet({ s, courtId, outId, onClose }: { s: Session; courtId: string; outId: string; onClose: () => void }) {
  const { ask, dialog } = useConfirm()
  const waiting = waitingUnits(s).flatMap((u) => u.ids)
  const counts = countMatches(s.matches)
  const teams = s.config.format === 'teams'
  return (
    <>
    <Sheet title={`${nameOf(s, outId)} is on court`} onClose={onClose}>
      <div className="space-y-3">
        {waiting.length > 0 && (
          <button className="btn-primary w-full" onClick={() => { updateActive((x) => pullOut(x, outId)); onClose() }}>
            <LogOut size={18} /> Pull out: next in line takes over
          </button>
        )}
        {!teams && (
          <>
            <p className="text-sm text-slate-500 dark:text-slate-400">Or pull in someone specific (they replace {nameOf(s, outId)}, who goes back in line):</p>
            {waiting.length === 0 && <p className="text-sm font-medium">Nobody is waiting.</p>}
            <div className="grid grid-cols-2 gap-2">
              {waiting.map((id) => (
                <button key={id} className="btn-soft" onClick={() => { updateActive((x) => substitute(x, courtId, outId, id)); onClose() }}>
                  {nameOf(s, id)} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">· {playedOf(s.players.find((p) => p.id === id)!, counts)}</span>
                </button>
              ))}
            </div>
          </>
        )}
        <div className="flex gap-2 border-t border-[var(--glass-line)] pt-3">
          <button className="btn-soft flex-1" onClick={() => { updateActive((x) => setStatus(x, outId, 'resting')); onClose() }}><Moon size={16} /> Take a break</button>
          <button className="btn-ghost flex-1 text-red-600" onClick={() => ask({ title: s.config.format === 'teams' ? `${s.teams.find((tm) => tm.playerIds.includes(outId))?.name ?? nameOf(s, outId)} are leaving?` : `${nameOf(s, outId)} is leaving?`, body: s.config.format === 'teams' ? 'The whole team is taken off the court and out of the queue. Their results stay.' : 'They are taken off the court and out of the queue. Their results stay.', confirmLabel: 'They left', danger: true, onConfirm: () => { updateActive((x) => setStatus(x, outId, 'left')); onClose() } })}>Left</button>
        </div>
      </div>
    </Sheet>
    {dialog}
    </>
  )
}

/** Someone just turned up: add them straight into the line without ending the session. Stays open for the next one. */
function AddPlayerSheet({ s, onClose }: { s: Session; onClose: () => void }) {
  const [name, setName] = useState('')
  const [name2, setName2] = useState('')
  const [level, setLevelState] = useState(3.5)
  // `ids` are the new players' own ids, found by what was added, never by splitting the label on " & " (a name can contain one: "Tom & Jerry" is one player).
  const [joined, setJoined] = useState<{ id: string; label: string; ids: string[] }[]>([])
  const teams = s.config.format === 'teams'
  const dupe = !!norm(name) && (nameTaken(s, name) || (teams && (nameTaken(s, name2) || nameKey(name) === nameKey(name2))))
  const ready = teams ? !!norm(name) && !!norm(name2) : !!norm(name)
  const now = useNow()
  const eta = queueEta(s, now)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { first.current?.focus() }, [])

  function add() {
    if (!ready || dupe) return
    const before = new Set(s.players.map((p) => p.id))
    const changed = updateActive((x) => (teams ? addTeam(x, { name, level }, { name: name2, level }) : addPlayer(x, name, level)))
    if (!changed) return
    const added = (latestSession()?.players ?? []).filter((p) => !before.has(p.id)).map((p) => p.id)
    setJoined((j) => [...j, { id: 'added:' + added.join('+') + ':' + j.length, label: teams ? norm(name) + ' & ' + norm(name2) : norm(name), ids: added }])
    setName('')
    setName2('')
    first.current?.focus()
  }

  // Where each person who just joined is in the line right now (it changes as games finish).
  function status(ids: string[]): string {
    if (!ids.length) return ''
    if (s.courts.some((c) => c.match && ids.some((id) => [...c.match!.a, ...c.match!.b].includes(id)))) return 'playing now'
    const t = etaText(eta.get(ids[0]), !!s.config.manualStart)
    return t ? t : 'in the waiting line'
  }

  return (
    <Sheet title={teams ? 'Add a late team' : 'Add a late player'} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {teams ? 'The new team joins the waiting line.' : 'They join the waiting line right away. Games on court are not interrupted.'}
          {s.config.lateJoinMedian ? ' They start at the average games played, so they are not ahead or behind.' : ''}
        </p>
        <div className="flex gap-2">
          <input ref={first} className="input" placeholder={teams ? 'Player 1' : 'Name'} value={name} maxLength={30} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => isEnter(e) && add()} aria-label={teams ? 'Player 1 name' : 'Name of the new player'} />
          {teams && <input className="input" placeholder="Player 2" value={name2} maxLength={30} onChange={(e) => setName2(e.target.value)} onKeyDown={(e) => isEnter(e) && add()} aria-label="Player 2 name" />}
        </div>
        {s.config.mode === 'skill' && (
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            Skill level
            <select className="select" value={level} onChange={(e) => setLevelState(Number(e.target.value))}>
              {[2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5].map((l) => <option key={l} value={l}>{l.toFixed(1)}</option>)}
            </select>
          </label>
        )}
        {dupe && <p role="alert" className="text-xs font-medium text-red-600">That name is already in this session. Add a last initial, like "Sam R".</p>}
        <button className="btn-primary w-full !min-h-12" onClick={add} disabled={!ready || dupe}><UserPlus size={18} /> {teams ? 'Add team' : 'Add to the line'}</button>
        {joined.length > 0 && (
          <ul className="space-y-1.5" aria-label="Just added">
            {joined.map((j, i) => (
              <li key={i} className="card-flat flex min-h-11 items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate font-medium"><span className="text-emerald-700 dark:text-emerald-300">✓</span> {j.label}</span>
                <span className="shrink-0 text-xs font-medium text-brand">{status(j.ids)}</span>
              </li>
            ))}
          </ul>
        )}
        <button className="btn-soft w-full" onClick={onClose}>{joined.length ? 'Done' : 'Cancel'}</button>
      </div>
    </Sheet>
  )
}

function PeopleSheet({ s, onClose }: { s: Session; onClose: () => void }) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [name2, setName2] = useState('')
  const teams = s.config.format === 'teams'
  const dupe = !!norm(name) && (nameTaken(s, name) || (teams && (nameTaken(s, name2) || nameKey(name) === nameKey(name2))))
  const ready = teams ? !!norm(name) && !!norm(name2) : !!norm(name)
  const counts = countMatches(s.matches)
  const onCourt = new Set(s.courts.flatMap((c) => (c.match ? [...c.match.a, ...c.match.b] : [])))

  function add() {
    if (!ready || dupe) return
    updateActive((x) => (teams ? addTeam(x, { name }, { name: name2 }) : addPlayer(x, name)))
    setName('')
    setName2('')
  }

  return (
    <>
    <Sheet title="Players" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <div className="label">{teams ? 'Add a late team' : 'Add a late player'}</div>
          <div className="flex gap-2">
            <input className="input" maxLength={30} placeholder={teams ? 'Player 1' : 'Name'} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => isEnter(e) && add()} aria-label={teams ? 'Player 1 name' : 'Name of the new player'} />
            {teams && <input className="input" maxLength={30} placeholder="Player 2" value={name2} onChange={(e) => setName2(e.target.value)} onKeyDown={(e) => isEnter(e) && add()} aria-label="Player 2 name" />}
            <button className="btn-primary !px-4" onClick={add} disabled={!ready || dupe} aria-label="Add"><UserPlus size={20} /></button>
          </div>
          {dupe && <p role="alert" className="mt-1 text-xs font-medium text-red-600">That name is already in this session.</p>}
          {s.config.lateJoinMedian && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">New arrivals start at the average games played, so they join the line fairly.</p>}
        </div>
        <ul className="space-y-1.5">
          {s.players.map((p) => (
            <li key={p.id} className="card-flat flex items-center gap-2 px-3 py-1.5">
              <div className="min-w-0 flex-1">
                <button
                  className="block min-h-11 w-full truncate text-left text-[15px] font-medium leading-[2.75rem]"
                  title="Tap to rename"
                  onClick={() => setRenaming(p.id)}
                >
                  {p.name}
                </button>
                <div className="-mt-1.5 pb-1 text-xs text-slate-500 dark:text-slate-400">
                  {plural(playedOf(p, counts), 'game')}{onCourt.has(p.id) ? ' · on court' : ''}{p.status !== 'active' ? ` · ${p.status === 'resting' ? 'on a break' : 'left'}` : ''}
                </div>
              </div>
              {s.config.mode === 'skill' && p.status === 'active' && (
                <select aria-label={`${p.name} level`} className="select text-xs" value={p.level} onChange={(e) => updateActive((x) => setLevel(x, p.id, Number(e.target.value)))}>
                  {[2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5].map((l) => <option key={l} value={l}>{l.toFixed(1)}</option>)}
                </select>
              )}
              {p.status === 'active' ? (
                <button className="btn-soft hit !min-h-9 !px-3" onClick={() => updateActive((x) => setStatus(x, p.id, 'resting'))}><Moon size={14} /> Break</button>
              ) : (
                <button className="btn-soft hit !min-h-9 !px-3" onClick={() => updateActive((x) => setStatus(x, p.id, 'active'))}><Plus size={14} /> Back in</button>
              )}
            </li>
          ))}
        </ul>
        {s.players.length === 0 && <Empty title="No players yet" />}
      </div>
    </Sheet>
    {renaming && <RenameSheet s={s} id={renaming} onClose={() => setRenaming(null)} />}
    </>
  )
}

function NextMatch({ s, eta, upcoming, freeCourts, waiting, need, onPick, onSwap, onRemix, speaking, onAnnounce, hints }: {
  speaking: boolean
  onAnnounce: (text: string) => void
  hints: boolean
  s: Session
  eta: ReturnType<typeof queueEta>
  upcoming: ReturnType<typeof previewQueue>
  freeCourts: number
  waiting: number
  need: number
  onPick: (id: string) => void
  onSwap: (id: string) => void
  onRemix: () => void
}) {
  const next = upcoming[0]
  const winners = s.config.mode === 'winners'
  const unitWord = s.config.format === 'teams' ? 'team' : 'player'
  return (
    <section id="next-match" key={next ? [...next.a, ...(next.b ?? [])].join() : 'none'} className="scroll-mt-28 card paddl-in !border-accent/45 p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[11px] font-medium tracking-[0.09em] text-green-700 uppercase dark:text-accent">{s.config.mode === 'mystery' ? 'Next match (a surprise: teams are re-mixed when it starts)' : 'Next match'}</h2>
        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-slate-500 sm:inline">{s.config.manualStart ? (freeCourts ? 'send it to a free court' : 'when you send it') : freeCourts ? 'starting on a free court' : 'when a court frees up'}</span>
          {next && (
            <button className="btn-soft hit !min-h-9 !px-3" onClick={onRemix} title="Redraw the next match: different partners and opponents from the people already waiting" aria-label="Redraw next match">
              <Shuffle size={16} /> Redraw next
            </button>
          )}
        </div>
      </div>
      {next ? (
        <MatchTeams label="Next match">
          <TeamBox s={s} team={1} ids={next.a} onPick={onPick} onSwap={onSwap} canSwap={waiting > need} />
          {next.b ? <VsMark /> : <span className="grid place-items-center text-[10px] font-semibold tracking-widest text-slate-500 dark:text-slate-400">VS</span>}
          {next.b ? (
            <TeamBox s={s} team={2} ids={next.b} onPick={onPick} onSwap={onSwap} canSwap={waiting > need} />
          ) : (
            <div className="grid place-items-center rounded-2xl border border-dashed border-slate-400/60 p-3 text-center text-sm text-slate-500 dark:text-slate-400">the winners holding the court</div>
          )}
        </MatchTeams>
      ) : (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {waiting === 0
            ? 'Everyone is on court right now.'
            : winners
              ? 'Waiting for a challenger.'
              : `Need ${plural(Math.max(1, need - waiting), unitWord)} more to make the next match.`}
        </p>
      )}
      {next && (
        <button
          className={`btn-soft mt-3 w-full !min-h-12 ${speaking ? 'speaking-pulse !border-accent !bg-accent/15 text-brand' : ''}`}
          onClick={() => onAnnounce(upNextCall(next.a.map((id) => nameOf(s, id)), next.b ? next.b.map((id) => nameOf(s, id)) : null))}
          aria-label={speaking ? 'Calling out, tap to stop the next match announcement' : 'Call out the players up next'}
          aria-pressed={speaking}
          title="Call out the players who are up next"
        >
          <Volume2 size={18} /> {speaking ? 'Calling out… tap to stop' : 'Call out the players up next'}
        </button>
      )}
      {next?.b && (() => {
        const riv = rivalryFor(s, next.a, next.b)
        const t = etaIn(eta.get(next.a[0]), !!s.config.manualStart)
        return (
          <>
            {t && !freeCourts && <p className="mt-2 text-sm font-semibold text-green-700 dark:text-green-400">⏱ Up in {t}</p>}
            {riv && <p className="mt-2 rounded-xl bg-sky-100 px-3 py-1.5 text-sm font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-300">{riv.text}</p>}
          </>
        )
      })()}
      {hints && next && waiting <= need && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Nobody extra is waiting, so there is no one to swap in yet. Tap a name to make someone play next or pull a player in.</p>
      )}
      {next && upcoming[1] && (
        <p className="mt-2 truncate text-xs text-slate-500">
          Then: {join(upcoming[1].a.map((id) => nameOf(s, id)))}
          {upcoming[1].b ? ` vs ${join(upcoming[1].b.map((id) => nameOf(s, id)))}` : ''}
        </p>
      )}
    </section>
  )
}

function TeamBox({ s, team, ids, onPick, onSwap, canSwap }: { s: Session; team: 1 | 2; ids: string[]; onPick: (id: string) => void; onSwap: (id: string) => void; canSwap: boolean }) {
  return (
    <TeamPanel team={team}>
      {ids.map((id) => (
        <PlayerRow key={id} team={team} className="flex-wrap min-[360px]:flex-nowrap">
          {/* break-word: a name wraps BETWEEN words and is only split inside a word when it truly cannot fit (anywhere split "Ann" into "An/n" at 320px) */}
          <button onClick={() => onPick(id)} className="min-h-11 min-w-0 flex-1 basis-[calc(100%-1rem)] rounded-xl px-1 text-left text-[15px] leading-tight font-medium [overflow-wrap:break-word] hover:bg-white/10 min-[360px]:basis-auto" title="More options">
            <span className="line-clamp-2 [overflow-wrap:anywhere]" title={nameOf(s, id)}>{nameOf(s, id)}</span>
          </button>
          {canSwap && (
            <button
              onClick={() => onSwap(id)}
              className="hit grid h-9 w-9 shrink-0 place-items-center rounded-full text-slate-500 hover:bg-white/10 hover:text-green-700 max-[359px]:ml-auto dark:text-slate-400 dark:hover:text-accent"
              aria-label={`Swap ${nameOf(s, id)} out`}
              title="Swap out: next in line steps up"
            >
              <Repeat2 size={16} />
            </button>
          )}
        </PlayerRow>
      ))}
    </TeamPanel>
  )
}

function WaitSheet({ s, id, onClose }: { s: Session; id: string; onClose: () => void }) {
  const { ask, dialog } = useConfirm()
  const p = s.players.find((x) => x.id === id)
  const teams = s.config.format === 'teams'
  const live = s.courts.filter((c) => c.match)
  const done = (fn: (x: Session) => Session) => {
    updateActive(fn)
    onClose()
  }
  if (!p) return null
  const title = teams ? (s.teams.find((t) => t.playerIds.includes(id))?.name ?? p.name) : p.name
  return (
    <>
    <Sheet title={title} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-primary" onClick={() => done((x) => playNext(x, id))}><ArrowUpToLine size={18} /> Play next</button>
          <button className="btn-soft" onClick={() => done((x) => sendBack(x, id))}><ArrowDownToLine size={18} /> Send to back</button>
        </div>
        {p.prio && <button className="btn-ghost w-full" onClick={() => done((x) => clearPriority(x, id))}>Reset to normal position</button>}

        <div>
          <div className="label">Pull into a game now</div>
          {live.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400">No games are running.</p>}
          <div className="space-y-3">
            {live.map((c) => (
              <div key={c.id} className="card-flat p-2">
                <div className="mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">{c.name}: replace who?</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {[...c.match!.a, ...c.match!.b].map((outId) => (
                    <button key={outId} className="btn-soft truncate" onClick={() => done((x) => substitute(x, c.id, outId, id))}>
                      <LogIn size={14} /> {nameOf(s, outId)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {teams && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">The whole team comes in and replaces the team on that side.</p>}
        </div>

        <div className="flex gap-2 border-t border-[var(--glass-line)] pt-3">
          <button className="btn-soft flex-1" onClick={() => done((x) => setStatus(x, id, 'resting'))}><Moon size={16} /> Take a break</button>
          <button className="btn-ghost flex-1 text-red-600" onClick={() => ask({ title: `${teams ? title : p.name} ${teams ? 'are' : 'is'} leaving?`, body: teams ? 'The whole team is taken out of the queue. Their results stay.' : 'They are taken out of the queue. Their results stay.', confirmLabel: 'They left', danger: true, onConfirm: () => done((x) => setStatus(x, id, 'left')) })}>Left</button>
        </div>
        {teams && <p className="-mt-2 text-xs text-slate-500 dark:text-slate-400">A team plays as one, so a break or leaving applies to both players.</p>}
      </div>
    </Sheet>
    {dialog}
    </>
  )
}

function TagSheet({ s, courtId, onClose, onNote }: { s: Session; courtId: string; onClose: () => void; onNote: (m: string) => void }) {
  const c = s.courts.find((x) => x.id === courtId)
  const [confirm, setConfirm] = useState(false)
  if (!c) return null
  const plan = planCourtRemoval(s, c.id)
  return (
    <Sheet title={`${c.name} settings`} onClose={onClose}>
      <div className="space-y-2">
        <p className="text-sm text-slate-500 dark:text-slate-400">Badges show on the court card and the board so everyone knows what to expect before stepping on.</p>
        {(Object.keys(COURT_TAGS) as CourtTag[]).map((tag) => {
          const on = !!c.tags?.includes(tag)
          return (
            <button
              key={tag}
              role="switch"
              aria-checked={on}
              onClick={() => updateActive((x) => toggleCourtTag(x, c.id, tag))}
              className={`card-flat flex min-h-14 w-full items-center gap-3 p-3 text-left transition ${on ? '!border-accent !bg-accent/10' : ''}`}
            >
              <span className="text-2xl">{COURT_TAGS[tag].emoji}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">{COURT_TAGS[tag].label}</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">{tagHint(tag, s.config.manualStart)}</span>
              </span>
              <span aria-hidden className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? 'bg-accent shadow-[0_0_14px_rgba(247,198,21,0.55)]' : 'bg-slate-300 dark:bg-slate-700'}`}>
                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
              </span>
            </button>
          )
        })}

        <div className="border-t border-[var(--glass-line)] pt-3">
          <div className="label">Remove this court</div>
          {!plan ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">You need at least one court, so the last one cannot be removed.</p>
          ) : !confirm ? (
            <button className="btn-ghost w-full justify-start text-red-600" onClick={() => setConfirm(true)}><Trash2 size={16} /> Remove {c.name}</button>
          ) : (
            <div className="rounded-2xl border border-red-500/50 bg-red-50 p-3 dark:bg-red-950/50">
              <p className="text-sm font-semibold text-red-900 dark:text-red-200">Remove {c.name}?</p>
              <p className="mt-1 text-xs text-red-800 dark:text-red-300">
                {plan.kind === 'idle' && 'Nothing is playing on it, so nobody is affected.'}
                {plan.kind === 'moved' && `A game is in progress. It will carry on, with the same players and clock, on ${plan.to}.`}
                {plan.kind === 'queued' && `A game is in progress and no other court is free. It will not be recorded, and its ${plan.players} players go to the front of the line so they do not lose their turn.`}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button className="btn-soft" onClick={() => setConfirm(false)}>Keep it</button>
                <button
                  className="btn-danger"
                  onClick={() => {
                    updateActive((x) => removeCourt(x, c.id))
                    onNote(`${c.name} removed.${plan.kind === 'moved' ? ` The game moved to ${plan.to}.` : plan.kind === 'queued' ? ' Its players are first in line.' : ''} Undo is at the top.`)
                    onClose()
                  }}
                >
                  Yes, remove
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Sheet>
  )
}
