import { useEffect, useRef, useState } from 'react'
import { CircleDot, Flag, HardDriveDownload, HelpCircle, Smartphone, History as HistoryIcon, Home as HomeIcon, Plus, Trophy } from 'lucide-react'
import { endSession } from './engine/session'
import { MODE_INFO, type Session } from './engine/types'
import { damagedAtStartup, openSession, updateActive, useData } from './store'
import { fmtDate, plural } from './lib/util'
import { useWakeLock } from './lib/util'
import Setup from './components/Setup'
import Live from './components/Live'
import Standings from './components/Standings'
import History from './components/History'
import Summary from './components/Summary'
import ThemeSwitch from './components/ThemeSwitch'
import HapticsToggle from './components/HapticsToggle'
import Help from './components/Help'
import DataSheet from './components/DataSheet'
import InstallGuide from './components/InstallGuide'
import { currentEnv } from './lib/install'
import UpdateBanner from './components/UpdateBanner'
import SaveWarning from './components/SaveWarning'
import { useConfirm } from './components/Confirm'
import MoreMenu from './components/MoreMenu'
import Tour, { tourSeen } from './components/Tour'
import { CourtLines, Logo } from './components/art'
import { ScreenTitle } from './components/TeamPanel'
import UndoButton, { SaveStatus } from './components/UndoButton'

type Tab = 'live' | 'standings' | 'history'

export default function App() {
  const { sessions, activeId } = useData()
  const [creating, setCreating] = useState(false)
  const [help, setHelp] = useState(false)
  const [data, setData] = useState(false)
  const [install, setInstall] = useState(false)
  const [tour, setTour] = useState(() => !tourSeen())
  const [tab, setTab] = useState<Tab>('live')
  const active = sessions.find((s) => s.id === activeId) ?? null
  // A session that has just been started or opened always shows its courts: the tab picked in the PREVIOUS session (History, Standings) used to carry over, so a new
  // session could open on "No games yet" with no courts in sight.
  const activeKey = active?.id ?? null
  const lastKey = useRef(activeKey)
  useEffect(() => {
    if (lastKey.current !== activeKey) { lastKey.current = activeKey; setTab('live') }
  }, [activeKey])

  useWakeLock(!!active && !active.endedAt)

  // When the screen changes (Home, Setup, a live night, the results) the button that was tapped is gone and focus fell to the page body: a keyboard user started again from the
  // top and a screen reader said nothing about the new screen. Focus goes to the new screen's title instead. Not on the first load (that would steal focus from the page), and not
  // when only a tab changes.
  const screenKind = creating ? 'setup' : active?.endedAt ? 'summary' : !active ? 'home' : 'live'
  const screenId = screenKind + ':' + (screenKind === 'home' || screenKind === 'setup' ? '' : active?.id ?? '')
  const lastScreen = useRef(screenId)
  useEffect(() => {
    if (lastScreen.current === screenId) return
    lastScreen.current = screenId
    const t = window.setTimeout(() => {
      // a dialog that is open keeps its own focus
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      document.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }, 0)
    return () => window.clearTimeout(t)
  }, [screenId])

  let screen
  if (creating) screen = <Setup onCancel={() => setCreating(false)} />
  else if (active?.endedAt) screen = <Summary s={active} onBack={() => openSession(null)} />
  else if (!active) screen = <Home onNew={() => setCreating(true)} onHelp={() => setHelp(true)} onData={() => setData(true)} onInstall={() => setInstall(true)} />
  else screen = <Shell s={active} tab={tab} setTab={setTab} onHelp={() => setHelp(true)} onData={() => setData(true)} onInstall={() => setInstall(true)} />
  return (
    <>
      {screen}
      {help && <Help onClose={() => setHelp(false)} onTour={() => setTour(true)} onInstall={() => setInstall(true)} />}
      {data && <DataSheet onClose={() => setData(false)} />}
      {install && <InstallGuide onClose={() => setInstall(false)} />}
      <UpdateBanner />
      <SaveWarning />
      {tour && <Tour onDone={() => setTour(false)} />}
    </>
  )
}

function Shell({ s, tab, setTab, onHelp, onData, onInstall }: { s: Session; tab: Tab; setTab: (t: Tab) => void; onHelp: () => void; onData: () => void; onInstall: () => void }) {
  const tabs: { id: Tab; label: string; icon: typeof Flag }[] = [
    { id: 'live', label: 'Courts', icon: CircleDot },
    { id: 'standings', label: 'Standings', icon: Trophy },
    { id: 'history', label: 'History', icon: HistoryIcon },
  ]
  const { ask, dialog } = useConfirm()
  // Choosing another tab opens it at the top: the page keeps one scroll position, so Standings used to open half way down with its title out of sight. Not on the first show.
  const shownTab = useRef(tab)
  useEffect(() => {
    if (shownTab.current === tab) return
    shownTab.current = tab
    window.scrollTo(0, 0)
  }, [tab])
  function finish() {
    const n = s.matches.length
    // Games still being played when the night ends are NOT counted: ending clears every court. Say so, so the last results
    // are recorded first (or the host knows to expect them missing) instead of finding out from the results screen.
    const live = s.courts.filter((c) => c.match).length
    const liveNote = live > 0 ? ` ${live} ${live === 1 ? 'game is' : 'games are'} still being played on court and will not be counted. Tap Cancel and record ${live === 1 ? 'its result' : 'their results'} first if you want ${live === 1 ? 'it' : 'them'} in the standings.` : ''
    ask({
      title: 'End this session?',
      body: (n === 0 ? 'No games have been recorded yet.' : `You will see the final results, standings and pictures to share. ${n} ${n === 1 ? 'game is' : 'games are'} saved, and you can reopen the session if you end it by mistake.`) + liveNote,
      confirmLabel: 'End session',
      danger: true,
      onConfirm: () => updateActive((x) => endSession(x)),
    })
  }
  return (
    <div className="flex min-h-full flex-col md:flex-row">
      {dialog}
      <nav className="glass-strong sticky top-0 z-20 hidden min-h-0 w-60 shrink-0 flex-col gap-1 self-start overflow-y-auto overscroll-contain !rounded-none !border-y-0 !border-l-0 p-3 md:flex md:h-dvh">
        <button className="mb-2 px-2 text-left" onClick={() => openSession(null)} title="All sessions">
          <div className="text-xl font-bold tracking-tight text-brand italic">Paddl</div>
          <div className="truncate text-xs text-slate-500">{s.name}</div>
          <div className="text-xs text-slate-400">{MODE_INFO[s.config.mode].label}</div>
        </button>
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={`flex min-h-11 items-center gap-3 rounded-2xl px-3 text-sm font-semibold ${tab === t.id ? 'bg-accent text-accent-ink shadow-[0_6px_20px_-8px_rgba(247,198,21,0.7)]' : 'text-slate-600 hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/10'}`}>
            <t.icon size={18} /> {t.label}
          </button>
        ))}
        <div className="mt-auto space-y-1">
          <button className="btn-ghost w-full justify-start" onClick={onHelp}><HelpCircle size={18} /> How to use</button>
          <button className="btn-ghost w-full justify-start" onClick={onInstall}><Smartphone size={18} /> Add to home screen</button>
          <button className="btn-ghost w-full justify-start" onClick={onData}><HardDriveDownload size={18} /> Backup and restore</button>
          <UndoButton full />
          <SaveStatus className="block px-1 pb-1" />
          <div className="pb-1"><ThemeSwitch fill /></div>
          <HapticsToggle />
          <button className="btn-ghost w-full justify-start" onClick={() => openSession(null)}><HomeIcon size={18} /> All sessions</button>
          <button className="btn-danger w-full" onClick={finish}><Flag size={18} /> End session</button>
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="app-header sticky top-0 z-20 flex items-center justify-between gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-1.5 md:hidden">
          <button className="hit min-w-0 py-1 pl-1 text-left" onClick={() => openSession(null)} title={`${s.name} · ${MODE_INFO[s.config.mode].label}`}>
            <div className="text-lg font-bold tracking-tight text-brand italic">Paddl</div>
            <div className="sr-only">{s.name}</div>
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <UndoButton />
            <MoreMenu onHelp={onHelp} onHome={() => openSession(null)} onData={onData} onInstall={onInstall} />
            <button className="btn-danger hit !min-h-9 !px-3" onClick={finish}><Flag size={16} /> End</button>
          </div>
        </header>

        <main className="flex-1 pb-28 md:pb-0">
          {/* keyed by tab so each one fades in when chosen (tab-in is switched off for people who prefer reduced motion) */}
          <div key={tab} className="tab-in">
            {tab === 'live' && <Live s={s} />}
            {tab === 'standings' && <Standings s={s} />}
            {tab === 'history' && <History s={s} />}
          </div>
        </main>

        <nav className="glass-strong fixed inset-x-4 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 grid grid-cols-[repeat(3,minmax(0,1fr))] gap-1 !rounded-full p-1.5 md:hidden">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[10.5px] font-medium ${tab === t.id ? 'border border-[var(--glass-line)] bg-white/10 text-brand shadow-[inset_0_1px_0_var(--glass-hi)]' : 'text-slate-500 dark:text-slate-400'}`}>
              <t.icon size={22} /> <span className="max-w-full truncate">{t.label}</span>
            </button>
          ))}
        </nav>
      </div>
    </div>
  )
}

function Home({ onNew, onHelp, onData, onInstall }: { onNew: () => void; onHelp: () => void; onData: () => void; onInstall: () => void }) {
  // Offer the install card on phones and tablets that have not installed Paddl yet.
  const env = currentEnv()
  const showInstall = env.platform !== 'desktop' && !env.installed
  const { sessions } = useData()
  const live = sessions.filter((s) => !s.endedAt)
  const past = sessions.filter((s) => s.endedAt)
  const [resume, ...otherLive] = live
  return (
    <main className="mx-auto w-full max-w-2xl px-4 pt-4 pb-16">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex gap-2">
          <button className="btn-soft hit !min-h-10 whitespace-nowrap" onClick={onHelp} aria-label="How to use" title="How to use"><HelpCircle size={18} /> <span className="hidden min-[430px]:inline">How to use</span></button>
          <button className="btn-soft hit !min-h-10" onClick={onData} aria-label="Backup and restore" title="Backup and restore"><HardDriveDownload size={18} /></button>
        </div>
        <ThemeSwitch />
      </div>

      {damagedAtStartup > 0 && (
        <div role="alert" className="mt-2 rounded-2xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
          Some saved data was damaged and set aside (not deleted) so Paddl could open. Everything that could be read is still here.
        </div>
      )}
      {resume && (
        <section className="card mt-4 border-accent/40 p-4">
          <h2 className="label">Pick up where you left off</h2>
          <button className="flex w-full items-center gap-3 text-left" onClick={() => openSession(resume.id)}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{resume.name}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">{plural(resume.players.length, 'player')} · {plural(resume.matches.length, 'game')} played · {MODE_INFO[resume.config.mode].label}</span>
            </span>
            <span className="btn-primary !min-h-12 shrink-0 px-5">Resume</span>
          </button>
        </section>
      )}
      <section className="relative mt-4 overflow-hidden">
        <CourtLines className="pointer-events-none absolute inset-x-0 bottom-0 h-24 w-full text-slate-400/20 [mask-image:linear-gradient(to_top,#000,transparent)] dark:text-accent/15" />
        <div className="relative">
          <div className="flex items-center gap-2">
            <Logo size={44} />
            <span aria-hidden className="text-xl font-semibold tracking-tight text-brand italic">Paddl</span><span className="sr-only">PADDL</span>
          </div>
          <ScreenTitle className="mt-4" title="Open play" sub="Fair pickleball queues for open play. No sign-up. Works offline." />
          <button className={`${resume ? 'btn-soft' : 'btn-primary'} mt-6 w-full !min-h-14 text-base`} onClick={onNew}><Plus size={22} /> New session</button>
        </div>
      </section>

      {otherLive.length > 0 && (
        <section className="mt-8">
          <h2 className="label">🟢 Also in progress</h2>
          <div className="space-y-2">{otherLive.map((s) => <Row key={s.id} s={s} live />)}</div>
        </section>
      )}
      {past.length > 0 && (
        <section className="mt-8">
          <h2 className="label">🏆 Past sessions</h2>
          <div className="space-y-2">{past.map((s) => <Row key={s.id} s={s} />)}</div>
        </section>
      )}
      {showInstall && (
        <button className="card mt-6 flex w-full items-center gap-3 border-accent/30 p-4 text-left transition hover:border-accent/60" onClick={onInstall}>
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent/15 text-brand"><Smartphone size={22} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">Add Paddl to your home screen</span>
            <span className="block text-xs text-slate-500 dark:text-slate-400">One tap to open, full screen, works offline.</span>
          </span>
          <span className="rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink">Show me how</span>
        </button>
      )}
      {sessions.length === 0 && (
        <section className="mt-8">
          <h2 className="label">How it works</h2>
          <ol className="grid gap-2 sm:grid-cols-3">
            {[
              ['👥', 'Add players', 'Paste your list and pick your courts and a mode.'],
              ['🏆', 'Tap the winner', 'When a game ends, tap the button that names the winning team. The next match starts itself.'],
              ['📸', 'Share the recap', 'End the session for standings, history and images for the group chat.'],
            ].map(([e, title, text], i) => (
              <li key={title} className="card-flat !rounded-[22px] p-4">
                <div className="flex items-center gap-2"><span className="text-2xl">{e}</span><span className="label !mb-0 text-brand">Step {i + 1}</span></div>
                <div className="mt-1 text-[15px] font-semibold">{title}</div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{text}</div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  )
}

function Row({ s, live }: { s: Session; live?: boolean }) {
  return (
    <button className="card-flat flex w-full items-center gap-3 !rounded-[22px] p-4 text-left transition hover:border-accent/50" onClick={() => openSession(s.id)}>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-medium">{s.name}</div>
        <div className="text-xs text-slate-500">{fmtDate(s.createdAt)} · {plural(s.players.length, 'player')} · {plural(s.matches.length, 'game')} · {MODE_INFO[s.config.mode].label}</div>
      </div>
      <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${live ? 'bg-accent text-accent-ink' : 'border border-[var(--glass-line)] text-slate-600 dark:text-slate-300'}`}>{live ? 'Resume' : 'Results'}</span>
    </button>
  )
}
