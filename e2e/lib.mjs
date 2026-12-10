// Shared helpers for the browser checks in this folder. They drive the BUILT app in real Chrome with puppeteer-core.
//
//   (once)  cd e2e && npm install        installs puppeteer-core into e2e/node_modules (it is not part of the app itself)
//   (in the project folder)  npm run build  and  npm run preview -- --port 4173
//   node e2e/run.mjs                     every check          (or one file: node e2e/pass5.mjs)
//
// Chrome is found at the CHROME environment variable or the usual install paths. The app is expected at PADDL_URL (default http://localhost:4173/).
import fs from 'node:fs'
import puppeteer from 'puppeteer-core'

export const APP_URL = process.env.PADDL_URL || 'http://localhost:4173/'
const CHROME_PATHS = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function launch() {
  const executablePath = CHROME_PATHS.find((p) => fs.existsSync(p))
  if (!executablePath) throw new Error('Chrome not found: set CHROME to its path')
  return puppeteer.launch({ executablePath, headless: true })
}

/** A tiny reporter: check(label, ok, detail) prints ok / FAIL and remembers the failures; done() prints the summary and returns how many failed. */
export function reporter(name) {
  const problems = []
  console.log(`\n== ${name}`)
  return {
    check(label, ok, detail = '') {
      console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? '  ' + detail : ''}`)
      if (!ok) problems.push(label + (detail ? ' ' + detail : ''))
    },
    problems,
    done() {
      console.log(problems.length ? `\n${problems.length} PROBLEM(S):\n - ` + problems.join('\n - ') : '\nno problems')
      return problems.length
    },
  }
}

/** A fresh page in its own browser context (its own storage): the welcome tour is skipped, and page errors are collected in `errors`. */
export async function freshPage(browser, { width = 390, height = 844, touch = true, reducedMotion = false, fontPx = 0, theme, skipTour = true } = {}) {
  const ctx = await browser.createBrowserContext()
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()) })
  await page.setViewport({ width, height, isMobile: touch, hasTouch: touch, deviceScaleFactor: 1 })
  if (reducedMotion) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  // paddl:test-no-arming switches off the short delay after a court is shown during which a tap on a result button is ignored (it stops double taps); a script taps at once
  await page.evaluateOnNewDocument((t, skip) => { try { localStorage.setItem('paddl:test-no-arming', '1'); if (skip) localStorage.setItem('paddl:tour', 'done'); if (t) localStorage.setItem('paddl:theme', t) } catch { /* private window */ } }, theme || '', skipTour)
  await page.goto(APP_URL, { waitUntil: 'networkidle0' })
  if (fontPx) await page.evaluate((px) => { document.documentElement.style.fontSize = px + 'px' }, fontPx)
  return { ctx, page, errors }
}

/** What the app has stored. */
export const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('paddl:v1') || 'null'))

/** Clicks the first VISIBLE element of that tag whose text is (or contains) the given text. */
export async function clickText(page, tag, text, { exact = true } = {}) {
  const ok = await page.evaluate((tg, t, ex) => {
    const els = [...document.querySelectorAll(tg)].filter((e) => (ex ? e.textContent.trim() === t : e.textContent.includes(t)) && e.offsetParent !== null)
    if (!els.length) return false
    els[0].click()
    return true
  }, tag, text, exact)
  if (!ok) throw new Error(`no visible <${tag}> with text "${text}"`)
}

/** Pastes a list (one name per line) into the player box, the way the host does. */
export async function pasteNames(page, names) {
  await page.focus('input[aria-label="Player name"]')
  await page.evaluate((list) => {
    const el = document.querySelector('input[aria-label="Player name"]')
    const dt = new DataTransfer()
    dt.setData('text', list.join('\n'))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, names)
  await sleep(150)
}

/** Puts a saved night (a session object from e2e/fixtures) on this device as the open session, then reloads, so the app starts on it. */
export async function loadSession(page, session) {
  await page.evaluate((s) => { localStorage.setItem('paddl:v1', JSON.stringify({ sessions: [s], activeId: s.id, roster: [] })) }, session)
  await page.reload({ waitUntil: 'networkidle0' })
}
export const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))

/** New session, paste the names, Start. `before` runs on the setup screen first (to choose a mode, courts, and so on). */
export async function startSession(page, names, before) {
  await clickText(page, 'button', 'New session')
  await page.waitForSelector('input[aria-label="Player name"]')
  if (before) await before(page)
  await pasteNames(page, names)
  await clickText(page, 'button', 'Start session', { exact: false })
  await sleep(300)
}
