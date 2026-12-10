import { useMemo, useState } from 'react'
import { ArrowLeft, Play, Plus, X } from 'lucide-react'
import { createSession, nameKey, norm, sessionReady, type NewPlayer } from '../engine/session'
import { DEFAULT_CONFIG, FORMAT_INFO, MODE_INFO, type Config, type Format, type Mode } from '../engine/types'
import { addSession, useData } from '../store'
import { Segmented, Stepper, Toggle } from './ui'
import ThemeSwitch from './ThemeSwitch'
import { ScreenTitle } from './TeamPanel'
import { cut, isEnter } from '../lib/util'

const LEVELS = [2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5]

/**
 * True when the night will keep replaying the same groups, in a mode that promises variety (Round robin, Mystery mix): the players exactly fill the courts, or
 * exactly ONE spare group is waiting (12 players on 2 courts, 16 on 3). With nobody waiting each court's four can only change their teams; with exactly one group
 * waiting the queue has no choice either (the same four always come next), so the groups just take turns. Measured: 12 players on 2 courts meet only 3 different
 * groups of four in 120 games, while 13 players meet 114. Fixed teams are not about mixing partners.
 */
export function courtsExactlyFull(mode: Mode, format: Format, courts: number, players: number): boolean {
  if (mode !== 'robin' && mode !== 'mystery') return false
  if (format === 'teams') return false
  const perCourt = format === 'singles' ? 2 : 4
  const spare = players - perCourt * courts
  return players >= perCourt && courts >= 1 && (spare === 0 || spare === perCourt)
}

function parseNames(text: string): string[] {
  // norm drops invisible characters, so a pasted blank-looking name (a zero-width space, the Hangul filler) is skipped like an empty one
  return text.split(/[\n,;]+/).map(norm).filter(Boolean)
}

export default function Setup({ onCancel }: { onCancel: () => void }) {
  const { roster } = useData()
  const [name, setName] = useState('')
  const [cfg, setCfg] = useState<Config>(DEFAULT_CONFIG)
  const [players, setPlayers] = useState<NewPlayer[]>([])
  const [pairs, setPairs] = useState<[NewPlayer, NewPlayer][]>([])
  const [draft, setDraft] = useState('')
  const [pairDraft, setPairDraft] = useState<[string, string]>(['', ''])
  const [advanced, setAdvanced] = useState(false)
  const set = (patch: Partial<Config>) => setCfg((c) => ({ ...c, ...patch }))

  const isTeams = cfg.format === 'teams'
  // names are compared the way the engine compares them (nameKey), so "José" typed two ways or full-width "Ａｎａ" are caught here, not only after Start
  // Only the list that is on screen counts: in Fixed teams the players list is hidden but still held, and its names made a new team say "Ana is already on a team" with nobody visible.
  const taken = useMemo(() => new Set((isTeams ? pairs.flat() : [...players, ...pairs.flat()]).map((p) => nameKey(p.name))), [players, pairs, isTeams])
  const MAX_PLAYERS = 80
  const [note, setNote] = useState<string | null>(null)
  const skill = cfg.mode === 'skill'
  // Manual start empties a court after every game, which is the opposite of Winners stay (the winners keep the court), so the two cannot be combined.
  const canManual = cfg.mode !== 'winners' && !cfg.challengerCourt

  /** The people a block of typed or pasted text would add (new names only, within the cap). */
  function freshFrom(text: string, already: NewPlayer[] = players): NewPlayer[] {
    const fresh: NewPlayer[] = []
    const seen = new Set([...taken, ...already.map((p) => nameKey(p.name))])
    for (const raw of parseNames(text)) {
      const n = norm(cut(raw, 30)) // cut BEFORE the duplicate check, so two long names that share their first 30 letters are one name
      if (!n || seen.has(nameKey(n))) continue
      seen.add(nameKey(n))
      const known = roster.find((r) => nameKey(r.name) === nameKey(n))
      fresh.push({ name: n, level: known?.level ?? 3.5 })
    }
    return fresh
  }

  function addNames(text: string) {
    const fresh = freshFrom(text, [])
    const room = Math.max(0, MAX_PLAYERS - players.length)
    if (fresh.length > room) setNote(`Up to ${MAX_PLAYERS} players per session. ${fresh.length - room} not added.`)
    else setNote(null)
    if (fresh.length) setPlayers((p) => [...p, ...fresh.slice(0, room)])
    setDraft('')
  }

  // A name typed but not yet confirmed with Enter still counts: tapping Start must not silently drop it.
  const pendingPlayers = isTeams ? [] : freshFrom(draft, []).slice(0, Math.max(0, MAX_PLAYERS - players.length))
  const pendingPair = (() => {
    const [x, y] = pairDraft.map((n) => norm(cut(n, 30)))
    if (!isTeams || !x || !y || nameKey(x) === nameKey(y) || taken.has(nameKey(x)) || taken.has(nameKey(y))) return null
    return [x, y] as const
  })()
  // A pair that was started but cannot be used (one box empty, the same person twice, or someone already on a team) is not counted. Start used to leave that person out with no
  // word; now it says what is wrong and waits until the pair is finished or cleared.
  const draftIssue = (() => {
    if (!isTeams) return null
    const [x, y] = pairDraft.map((n) => norm(cut(n, 30)))
    if (!x && !y) return null
    if (!x || !y) return 'Finish the pair (both names), or clear it.'
    if (nameKey(x) === nameKey(y)) return 'A team needs two different people.'
    const twice = [x, y].find((n) => taken.has(nameKey(n)))
    return twice ? `${twice} is already on a team.` : null
  })()
  const allPlayers = [...players, ...pendingPlayers]
  const allPairs = pendingPair ? [...pairs, [{ name: pendingPair[0], level: roster.find((r) => nameKey(r.name) === nameKey(pendingPair[0]))?.level ?? 3.5 }, { name: pendingPair[1], level: roster.find((r) => nameKey(r.name) === nameKey(pendingPair[1]))?.level ?? 3.5 }] as [NewPlayer, NewPlayer]] : pairs
  const problem = draftIssue ?? sessionReady(cfg, allPlayers.length, allPairs.length)

  function addPair() {
    const [x, y] = pairDraft.map((n) => norm(cut(n, 30)))
    if (!x || !y) return
    if (nameKey(x) === nameKey(y)) { setNote('A team needs two different people.'); return }
    const twice = [x, y].find((n) => taken.has(nameKey(n)))
    if (twice) { setNote(`${twice} is already on a team.`); return }
    setNote(null)
    const lv = (n: string) => roster.find((r) => nameKey(r.name) === nameKey(n))?.level ?? 3.5
    setPairs((p) => [...p, [{ name: x, level: lv(x) }, { name: y, level: lv(y) }]])
    setPairDraft(['', ''])
  }

  function start() {
    if (problem) return
    addSession(createSession(cut(name.trim(), 60), { ...cfg, challengerCourt: cfg.courts >= 2 ? cfg.challengerCourt : false, manualStart: cfg.courts >= 2 && canManual && !!cfg.manualStart }, allPlayers, allPairs))
    onCancel() // leave the setup screen; the new session is now the active one
  }

  // Regulars not already in the list. An old roster can hold names that look the same (a composed and a decomposed accent) or a blank-looking one: show each person
  // once under their cleaned name, so "Add all" adds exactly as many people as there are chips.
  const suggestions = (() => {
    const seenKeys = new Set<string>()
    const out: typeof roster = []
    for (const r of roster) {
      const n = norm(r.name)
      if (!n || taken.has(nameKey(n)) || seenKeys.has(nameKey(n))) continue
      seenKeys.add(nameKey(n))
      out.push({ name: n, level: r.level })
      if (out.length >= 14) break
    }
    return out
  })()
  const dupe = taken.has(nameKey(draft))

  return (
    <main className="mx-auto w-full max-w-2xl px-4 pt-4 pb-32">
      <div className="mb-2 flex items-center justify-between">
        <button className="btn-ghost -ml-3" onClick={onCancel}><ArrowLeft size={18} /> Back</button>
        <ThemeSwitch />
      </div>
      <ScreenTitle title="New session" sub="Pick a format, add the players, and start." />

      <div className="mt-5 space-y-4">
        <section className="card p-4">
          <label className="label" htmlFor="sname">Session name</label>
          <input id="sname" className="input" placeholder="Saturday open play" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </section>

        <section className="card space-y-4 p-4">
          <div>
            <div className="label">Format</div>
            <Segmented<Format>
              value={cfg.format}
              onChange={(f) => set({ format: f })}
              options={(Object.keys(FORMAT_INFO) as Format[]).map((f) => ({ value: f, label: FORMAT_INFO[f].label, sub: FORMAT_INFO[f].blurb }))}
            />
          </div>
          <div>
            <div className="label">How players are matched</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(MODE_INFO) as Mode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => set({ mode: m })}
                  aria-pressed={cfg.mode === m}
                  className={`min-h-11 rounded-2xl border p-3 text-left transition ${
                    cfg.mode === m ? 'border-accent bg-accent/10' : 'border-[var(--glass-line)] bg-[var(--glass-flat)] hover:bg-accent/5'
                  }`}
                >
                  <div className="text-[15px] font-semibold">{MODE_INFO[m].label}{m === 'fair' && <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-ink">Recommended</span>}</div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{MODE_INFO[m].blurb}</div>
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="label !mb-0">Courts</div>
            <Stepper label="courts" value={cfg.courts} min={1} max={12} onChange={(n) => set(n < 2 ? { courts: n, challengerCourt: false } : { courts: n })} />
          </div>
          {courtsExactlyFull(cfg.mode, cfg.format, cfg.courts, allPlayers.length) && (
            <p role="note" className="-mt-2 text-xs text-slate-500 dark:text-slate-400">With exactly this many players the same groups will keep meeting. A few players more or fewer, but not a whole extra group, lets everyone mix{canManual && cfg.courts >= 2 && !cfg.manualStart ? '. Or turn on "I send each game to the court myself" below.' : '.'}</p>
          )}
          {cfg.courts >= 2 && (
            <div>
              <Toggle
                checked={!!cfg.manualStart && canManual}
                onChange={(b) => set({ manualStart: b })}
                disabled={!canManual}
                label="I send each game to the court myself"
                hint={canManual
                  ? 'Courts start empty and stay empty after each game until you tap Send. When another court finishes, everyone waiting can be mixed, so the same four do not keep playing each other.'
                  : 'Not available with Winners stay or a Challenger court, because the winners stay on the court there.'}
              />
            </div>
          )}
          <div>
            <div className="label">Play to</div>
            <Segmented<number> value={cfg.target} onChange={(n) => set({ target: n })} options={[11, 15, 21].map((n) => ({ value: n, label: String(n) }))} />
          </div>
          <button type="button" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand" onClick={() => setAdvanced((v) => !v)} aria-expanded={advanced}>
            {advanced ? 'Hide' : 'Show'} more rules
          </button>
          {advanced && (
            <div className="space-y-3 border-t border-[var(--glass-line)] pt-3">
              <Toggle checked={cfg.winBy2} onChange={(b) => set({ winBy2: b })} label="Win by 2" hint="Turn off for rally-style first-to-target" />
              {cfg.mode !== 'winners' && cfg.courts >= 2 && (
                <Toggle checked={!!cfg.challengerCourt} onChange={(b) => set({ challengerCourt: b })} label="Challenger court" hint="Court 1 keeps the winners on and announces win streaks. Other courts rotate as normal" />
              )}
              {(cfg.mode === 'winners' || cfg.challengerCourt) && (
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold">Max wins in a row</div>
                    <div className="text-xs text-slate-500">Winners leave the court after this many</div>
                  </div>
                  <Stepper label="wins in a row" value={cfg.maxStreak} min={1} max={10} onChange={(n) => set({ maxStreak: n })} />
                </div>
              )}
              {(cfg.mode === 'winners' || cfg.challengerCourt) && cfg.format === 'doubles' && (
                <Toggle checked={!!cfg.winnersSplit} onChange={(b) => set({ winnersSplit: b })} label="Split the winners" hint="Winners go to opposite sides and each partners a newcomer. Off keeps the winning pair together" />
              )}
              <Toggle checked={cfg.lateJoinMedian} onChange={(b) => set({ lateJoinMedian: b })} label="Fair late joins" hint="Late arrivals start at the average games played so they do not hog courts" />
              <Toggle checked={(cfg.maxInRow ?? 0) > 0} onChange={(b) => set({ maxInRow: b ? 2 : 0 })} label="Limit games in a row" hint="After 2 games in a row, someone who sat out goes first among players with the same number of games. Never leaves a court empty" />
              <Toggle checked={cfg.breakReturn === 'back'} onChange={(b) => set({ breakReturn: b ? 'back' : 'keep' })} label="Back of the line after a break" hint="Off: someone returning from a break comes back level with the group. On: they also wait behind everyone already in line for their first game" />
            </div>
          )}
        </section>

        <section className="card p-4">
          <div className="mb-2 flex items-baseline justify-between">
            <div className="label !mb-0">{isTeams ? `Teams (${pairs.length})` : `Players (${players.length})`}</div>
            {problem && <div className="text-xs font-semibold text-amber-800 dark:text-amber-400">{problem}</div>}
          </div>
          {note && <div role="status" className="mb-2 rounded-xl bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">{note}</div>}

          {isTeams ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input className="input" placeholder="Player 1" aria-label="Player 1 name" maxLength={30} value={pairDraft[0]} onChange={(e) => setPairDraft([e.target.value, pairDraft[1]])} />
                <input className="input" placeholder="Player 2" aria-label="Player 2 name" maxLength={30} value={pairDraft[1]} onChange={(e) => setPairDraft([pairDraft[0], e.target.value])} onKeyDown={(e) => isEnter(e) && addPair()} />
              </div>
              <button className="btn-soft w-full" onClick={addPair} disabled={!pairDraft[0].trim() || !pairDraft[1].trim()}><Plus size={18} /> Add team</button>
              <ul className="space-y-1.5 pt-1">
                {pairs.map(([x, y], i) => (
                  <li key={i} className="card-flat flex items-center justify-between gap-2 !rounded-2xl px-3 py-2 text-[15px] font-medium">
                    {skill ? (
                      // Skill balanced rates every person, and a team's two people are two people: each gets the level choice a single player has
                      <span className="min-w-0 flex-1 space-y-1">
                        {([x, y] as const).map((p, k) => (
                          <span key={k} className="flex min-w-0 items-center gap-2">
                            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
                            <select
                              aria-label={`${p.name} level`}
                              className="select text-xs"
                              value={p.level}
                              onChange={(e) => setPairs((arr) => arr.map((pr, j) => (j === i ? (k === 0 ? [{ ...pr[0], level: Number(e.target.value) }, pr[1]] : [pr[0], { ...pr[1], level: Number(e.target.value) }]) as [NewPlayer, NewPlayer] : pr)))}
                            >
                              {LEVELS.map((l) => <option key={l} value={l}>{l.toFixed(1)}</option>)}
                            </select>
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="min-w-0 [overflow-wrap:anywhere]">{x.name} &amp; {y.name}</span>
                    )}
                    <button className="-my-1 -mr-2 grid h-11 w-11 place-items-center text-slate-500 hover:text-red-600" onClick={() => setPairs((p) => p.filter((_, j) => j !== i))} aria-label={`Remove team ${x.name} and ${y.name}`}><X size={18} /></button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <input
                  className="input"
                  placeholder="Type a name, then Enter"
                  aria-label="Player name"
                  maxLength={400}
                  value={draft}
                  autoCapitalize="words"
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => isEnter(e) && addNames(draft)}
                  onPaste={(e) => {
                    const t = e.clipboardData.getData('text')
                    if (/[\n,;]/.test(t)) { e.preventDefault(); addNames(t) }
                  }}
                />
                <button className="btn-primary !px-4" onClick={() => addNames(draft)} disabled={!draft.trim() || dupe} aria-label="Add player"><Plus size={20} /></button>
              </div>
              {dupe
                ? <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">{draft.trim()} is already in the list.</p>
                : <p className="mt-1.5 text-xs text-slate-500">Tip: paste a whole list (one name per line) to add everyone at once.</p>}
              {suggestions.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1.5 text-xs font-semibold text-slate-500">Regulars</div>
                  <div className="flex flex-wrap gap-x-1.5 gap-y-3">
                    {suggestions.map((r) => (
                      <button key={r.name} className="chip" onClick={() => setPlayers((p) => (p.length >= MAX_PLAYERS ? p : [...p, { name: r.name, level: r.level }]))}>
                        + {r.name}
                      </button>
                    ))}
                    {suggestions.length > 1 && (
                      <button className="chip-accent" onClick={() => setPlayers((p) => [...p, ...suggestions.map((r) => ({ name: r.name, level: r.level }))].slice(0, MAX_PLAYERS))}>
                        Add all
                      </button>
                    )}
                  </div>
                </div>
              )}
              <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-1.5 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
                {players.map((p, i) => (
                  <li key={p.name} className="card-flat flex items-center gap-2 !rounded-2xl px-3 py-1.5 text-[15px] font-medium">
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {skill && (
                      <select
                        aria-label={`${p.name} level`}
                        className="select -my-1.5 text-xs"
                        value={p.level}
                        onChange={(e) => setPlayers((arr) => arr.map((x, j) => (j === i ? { ...x, level: Number(e.target.value) } : x)))}
                      >
                        {LEVELS.map((l) => <option key={l} value={l}>{l.toFixed(1)}</option>)}
                      </select>
                    )}
                    <button className="-my-1 -mr-2 grid h-11 w-11 shrink-0 place-items-center text-slate-500 hover:text-red-600" onClick={() => setPlayers((arr) => arr.filter((_, j) => j !== i))} aria-label={`Remove ${p.name}`}><X size={18} /></button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {/* on its own surface: it used to print straight over the cards scrolling behind it, hard to read */}
        {problem && <p role="status" className="glass-strong mx-auto mb-2 w-fit max-w-full rounded-full px-3 py-1 text-center text-xs font-semibold text-amber-800 dark:text-amber-300">{problem}</p>}
        <div className="glass-strong mx-auto max-w-2xl !rounded-full p-1.5">
          <button className="btn-primary w-full !min-h-12 !rounded-full text-base" disabled={!!problem} onClick={start}>
            <Play size={20} /> Start session
          </button>
        </div>
      </div>
    </main>
  )
}
