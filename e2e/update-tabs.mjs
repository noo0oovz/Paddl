// Two tabs of the same installed app, and one new version.
//   1) a tab that was open during the VERY FIRST install (it had no service worker when it loaded) must still be able to update later;
//   2) when one tab updates, the other is NOT reloaded behind the host's back (it may hold a half-filled form), and its own Update button then works at once.
// Serves dist/ on its own port with sw.js altered in memory, so a "new version" can arrive while the pages are open. Needs `npm run build` first.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, reporter, sleep } from './lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(here, '..', 'dist')
const PORT = 4195
let swExtra = ''
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' }
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (p.endsWith('/')) p += 'index.html'
  const file = path.join(dist, p)
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('no'); return }
  let body = fs.readFileSync(file)
  if (p === '/sw.js') body = Buffer.from(body.toString('utf8') + swExtra)
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
  res.end(body)
})
await new Promise((r) => server.listen(PORT, r))

const b = await launch()
const r = reporter('two tabs and one update')
const URLX = `http://localhost:${PORT}/`
const banner = (p) => p.evaluate(() => /new version of Paddl is ready/i.test(document.body.innerText)).catch(() => false)
const pressUpdate = (p) => p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Update')?.click())
const waitFor = async (fn, ms = 12000) => { for (let t = 0; t < ms; t += 400) { if (await fn()) return true; await sleep(400) } return false }
try {
  const ctx = await b.createBrowserContext()
  const open = async () => {
    const p = await ctx.newPage()
    await p.evaluateOnNewDocument(() => { try { localStorage.setItem('paddl:tour', 'done') } catch { /* */ } })
    await p.goto(URLX, { waitUntil: 'networkidle0' })
    return p
  }
  // Tab A is the first visit ever: it loads with NO service worker and is then claimed by the first install. It is never reloaded.
  const A = await open()
  await A.evaluate(() => navigator.serviceWorker.ready)
  await sleep(1500)
  r.check('tab A was claimed by the first install without being reloaded', await A.evaluate(() => !!navigator.serviceWorker.controller))
  // Tab B opens afterwards, already controlled.
  const B = await open()
  await sleep(500)
  r.check('tab B is controlled from the start', await B.evaluate(() => !!navigator.serviceWorker.controller))
  await A.evaluate(() => { window.__mark = 'A-original' })
  await B.evaluate(() => { window.__mark = 'B-original' })
  // a half-filled Setup screen in tab B: it must survive tab A updating
  await B.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'New session')?.click())
  await B.waitForSelector('input[aria-label="Player name"]')
  await B.type('input[aria-label="Player name"]', 'Half typed')

  // a new version of the app: sw.js changes
  swExtra = `\n// new version ${Date.now()}\n`
  await Promise.all([A, B].map((p) => p.evaluate(() => navigator.serviceWorker.getRegistration().then((reg) => reg.update()))))
  r.check('both tabs offer the update', await waitFor(async () => (await banner(A)) && (await banner(B))))

  // Update in tab A (the one that was open during the first install)
  await pressUpdate(A)
  r.check('tab A, open since the first install, reloads onto the new version', await waitFor(async () => (await A.evaluate(() => window.__mark).catch(() => 'reloading')) !== 'A-original', 8000))

  // tab B is left alone: still the old page, still its half-typed name, banner still offered
  await sleep(1500)
  const bMark = await B.evaluate(() => window.__mark).catch(() => 'reloaded')
  const typed = await B.evaluate(() => document.querySelector('input[aria-label="Player name"]')?.value).catch(() => null)
  r.check("tab B was NOT reloaded behind the host's back", bMark === 'B-original', String(bMark))
  r.check('and its half-typed form is still there', typed === 'Half typed', JSON.stringify(typed))
  r.check('and it still offers the update', await banner(B))

  // pressing Update in tab B now works at once (the new version is already in control: nothing to wait for)
  await pressUpdate(B)
  r.check("tab B's Update button reloads it onto the new version", await waitFor(async () => (await B.evaluate(() => window.__mark).catch(() => 'reloading')) !== 'B-original', 8000))
  await ctx.close()
} catch (e) { r.check('the update check ran to the end', false, String(e.message || e).split('\n')[0].slice(0, 160)) }
process.exitCode = r.done() ? 1 : 0
await b.close()
server.close()
