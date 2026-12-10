// Fifth end-to-end pass: one check for each screen fix, measured in real Chrome. Every number below was a failure before the fix.
import { clickText, fixture, freshPage, launch, loadSession, pasteNames, reporter, sleep, startSession, stored } from './lib.mjs'

const b = await launch()
const r = reporter('pass 5: layout, focus and wording fixes')
const { check } = r
const EIGHT = ['Ana', 'Ben', 'Cara', 'Dan', 'Eli', 'Fay', 'Gus', 'Hana']
const TEN = [...EIGHT, 'Ivy', 'Jo']
const noErrors = (label, errors) => check(label + ': no page errors', errors.length === 0, errors.join(' | ').slice(0, 200))

/** True when nothing makes the page scroll sideways. */
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)

// ---------------------------------------------------------------------------------------------------------------------------------------------
try {
console.log('\n1) Add court says what really happened')
{
  const { ctx, page, errors } = await freshPage(b)
  await startSession(page, TEN) // 10 players on 2 courts: 2 are left waiting, a third court cannot start
  const flashText = async () => page.evaluate(() => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(' | '))
  await clickText(page, 'button', 'Add court', { exact: false })
  await sleep(250)
  const t = await flashText()
  check('with only 2 waiting the note does not promise "straight away"', !/straight away/.test(t) && /starts when 4 players are free/.test(t), t.slice(0, 160))
  const s = await stored(page)
  check('the third court is really empty', s.sessions[0].courts.length === 3 && s.sessions[0].courts[2].match === null)
  await ctx.close()
  const w = await freshPage(b)
  await startSession(w.page, [...TEN, 'Kai', 'Lia']) // 12 on 2 courts: 4 waiting, the new court fills at once
  await clickText(w.page, 'button', 'Add court', { exact: false })
  await sleep(250)
  const t2 = await w.page.evaluate(() => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(' | '))
  const s2 = await stored(w.page)
  check('with 4 waiting the new court fills and the note says so', !!s2.sessions[0].courts[2].match && /filled from the queue/.test(t2), t2.slice(0, 160))
  await w.ctx.close()
}
} catch (e) { check('section 1 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n2) Setup: Fixed teams + Skill balanced has level choices; a half-typed pair is not dropped in silence; the problem line has a surface')
{
  const { ctx, page, errors } = await freshPage(b)
  await clickText(page, 'button', 'New session')
  await page.waitForSelector('input[aria-label="Player name"]')
  await clickText(page, 'button', 'Fixed teams', { exact: false })
  await clickText(page, 'button', 'Skill balanced', { exact: false })
  const add = async (x, y) => {
    await page.type('input[aria-label="Player 1 name"]', x)
    await page.type('input[aria-label="Player 2 name"]', y)
    await clickText(page, 'button', 'Add team', { exact: false })
  }
  await add('Ana', 'Ben')
  await add('Cy', 'Di')
  const sel = await page.$$eval('select[aria-label$=" level"]', (els) => els.map((e) => e.getAttribute('aria-label')))
  check('each person on a team has a level choice', sel.length === 4 && sel.includes('Ana level') && sel.includes('Di level'), JSON.stringify(sel))
  await page.select('select[aria-label="Ben level"]', '5')
  await page.type('input[aria-label="Player 1 name"]', 'Eve')
  await sleep(150)
  const msg = await page.evaluate(() => document.querySelector('[role="status"]')?.textContent || '')
  const startDisabled = await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => /Start session/.test(x.textContent))?.disabled)
  check('a half-typed pair is explained and Start waits', /Finish the pair/.test(msg) && startDisabled === true, `${msg} | disabled=${startDisabled}`)
  const surface = await page.evaluate(() => { const p = document.querySelector('[role="status"]'); const bg = getComputedStyle(p).backgroundColor, bd = getComputedStyle(p).backdropFilter; return { bg, bd } })
  check('the problem line sits on its own surface (a background or blur)', !/rgba\(0, 0, 0, 0\)|transparent/.test(surface.bg) || (surface.bd && surface.bd !== 'none'), JSON.stringify(surface))
  noErrors('setup', errors)
  await ctx.close()
  // the chosen level reaches the session (a fresh page, so no half-typed pair is in the way)
  const l = await freshPage(b)
  await clickText(l.page, 'button', 'New session')
  await l.page.waitForSelector('input[aria-label="Player name"]')
  await clickText(l.page, 'button', 'Fixed teams', { exact: false })
  await clickText(l.page, 'button', 'Skill balanced', { exact: false })
  for (const [x, y] of [['Ana', 'Ben'], ['Cy', 'Di']]) {
    await l.page.type('input[aria-label="Player 1 name"]', x)
    await l.page.type('input[aria-label="Player 2 name"]', y)
    await clickText(l.page, 'button', 'Add team', { exact: false })
  }
  await l.page.select('select[aria-label="Ben level"]', '5')
  await clickText(l.page, 'button', 'Start session', { exact: false })
  await sleep(300)
  const st = await stored(l.page)
  const levels = Object.fromEntries((st?.sessions?.[0]?.players ?? []).map((p) => [p.name, p.level]))
  check("Ben's level 5 is kept into the session, the others stay 3.5", levels.Ben === 5 && levels.Ana === 3.5, JSON.stringify(levels))
  await l.ctx.close()
}
} catch (e) { check('section 2 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n3) Setup at 200% text size: no sideways scroll, the title stays readable')
for (const w of [320, 360, 390]) {
  const { ctx, page } = await freshPage(b, { width: w, height: 740, fontPx: 32 })
  await clickText(page, 'button', 'New session')
  await page.waitForSelector('input[aria-label="Player name"]')
  await sleep(200)
  const m = await page.evaluate(() => { const h = document.querySelector('h1'); const r = h.getBoundingClientRect(); return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, h1w: Math.round(r.width), h1h: Math.round(r.height) } })
  check(`${w}px at 32px text: no sideways scroll`, m.sw <= m.cw + 1, `scrollWidth ${m.sw} vs ${m.cw}`)
  check(`${w}px at 32px text: the title is wider than 120 px (it was 32 px and one letter per line)`, m.h1w >= 120, `${m.h1w} x ${m.h1h}`)
  await ctx.close()
}
} catch (e) { check('section 3 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n4) More menu on a short screen: every item can be reached and tapped')
for (const [w, h] of [[667, 375], [700, 400], [390, 600]]) {
  const { ctx, page } = await freshPage(b, { width: w, height: h })
  await startSession(page, EIGHT)
  await page.click('button[aria-label="More options"]')
  await sleep(250)
  const box = await page.evaluate(() => {
    const panel = [...document.querySelectorAll('div')].find((d) => /Theme/.test(d.textContent) && getComputedStyle(d).position === 'absolute' && d.querySelector('button'))
    const r = panel.getBoundingClientRect()
    const tabbar = document.querySelector('nav.fixed')?.getBoundingClientRect()
    return { bottom: Math.round(r.bottom), tabTop: tabbar ? Math.round(tabbar.top) : null, scrolls: panel.scrollHeight > panel.clientHeight, h: window.innerHeight }
  })
  check(`${w}x${h}: the menu ends above the tab bar`, box.tabTop === null || box.bottom <= box.tabTop + 1, JSON.stringify(box))
  // scroll the menu to the end and tap "All sessions" with a real touch
  await page.evaluate(() => { const panel = [...document.querySelectorAll('div')].find((d) => /Theme/.test(d.textContent) && getComputedStyle(d).position === 'absolute' && d.querySelector('button')); panel.scrollTop = panel.scrollHeight })
  await sleep(100)
  // the desktop sidebar has its own (hidden) copy of this button: take the one that is on screen
  const target = await page.evaluate(() => { const bt = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Backup and restore') && x.offsetParent !== null); const r = bt.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { x: r.x + r.width / 2, y: r.y + r.height / 2, hit: top === bt || bt.contains(top) } })
  check(`${w}x${h}: "Backup and restore" is what a tap lands on (not the tab bar)`, target.hit, JSON.stringify(target))
  await page.touchscreen.tap(target.x, target.y)
  await sleep(300)
  const dlg = await page.evaluate(() => !!document.querySelector('[role="dialog"]'))
  check(`${w}x${h}: tapping it opens the Backup sheet`, dlg)
  await ctx.close()
}
} catch (e) { check('section 4 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n5) The welcome tour on a phone held sideways: Skip and Next are fully on screen')
for (const [w, h] of [[667, 375], [740, 360], [568, 320], [812, 375]]) {
  const { ctx, page } = await freshPage(b, { width: w, height: h, skipTour: false })
  await sleep(500)
  const m = await page.evaluate(() => { const q = [...document.querySelectorAll('button')].filter((x) => /^(Skip|Next)$/.test(x.textContent.trim())).map((x) => x.getBoundingClientRect()); return { n: q.length, maxBottom: Math.round(Math.max(...q.map((r) => r.bottom))), h: window.innerHeight } })
  check(`${w}x${h}: both buttons end inside the screen`, m.n === 2 && m.maxBottom <= m.h, JSON.stringify(m))
  await ctx.close()
}
} catch (e) { check('section 5 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n6) Switching tabs opens the new tab at the top')
{
  const { ctx, page, errors } = await freshPage(b, { width: 390, height: 700 })
  await startSession(page, [...TEN, 'Kai', 'Lia', 'Mo', 'Ned', 'Oz', 'Pia'], async (p) => { await clickText(p, 'button', 'Round robin', { exact: false }) })
  await page.evaluate(() => window.scrollTo(0, 600))
  await sleep(150)
  const before = await page.evaluate(() => window.scrollY)
  await clickText(page, 'button', 'Standings')
  await sleep(350)
  const after = await page.evaluate(() => ({ y: window.scrollY, h1: document.querySelector('h1')?.getBoundingClientRect().top }))
  check('Standings opens at the top with its title in view', before > 100 && after.y === 0 && after.h1 > 0, `scrolled ${before} -> ${after.y}, title top ${after.h1}`)
  noErrors('tabs', errors)
  await ctx.close()
}
} catch (e) { check('section 6 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n7) Focus goes to the new screen\'s title when the screen changes')
{
  const { ctx, page } = await freshPage(b, { width: 390, height: 800 })
  const active = () => page.evaluate(() => ({ tag: document.activeElement?.tagName, text: (document.activeElement?.textContent || '').trim().slice(0, 30) }))
  await clickText(page, 'button', 'New session')
  await page.waitForSelector('input[aria-label="Player name"]')
  await sleep(200)
  const a1 = await active()
  check('Home to Setup: focus is on the title, not the page body', a1.tag === 'H1' && /New session/.test(a1.text), JSON.stringify(a1))
  await pasteNames(page, EIGHT)
  await clickText(page, 'button', 'Start session', { exact: false })
  await sleep(300)
  const a2 = await active()
  check('Setup to the live night: focus is on the title', a2.tag === 'H1', JSON.stringify(a2))
  const mains = await page.evaluate(() => document.querySelectorAll('main').length)
  check('the live night has exactly one main landmark', mains === 1, `mains ${mains}`)
  await ctx.close()
  const h = await freshPage(b, { width: 390, height: 800 })
  const hm = await h.page.evaluate(() => document.querySelectorAll('main').length)
  check('Home has exactly one main landmark', hm === 1, `mains ${hm}`)
  await clickText(h.page, 'button', 'New session')
  await h.page.waitForSelector('input[aria-label="Player name"]')
  check('Setup has exactly one main landmark', (await h.page.evaluate(() => document.querySelectorAll('main').length)) === 1)
  await h.ctx.close()
}
} catch (e) { check('section 7 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n8) A name that cannot break (Arabic number signs) does not widen the page')
{
  const { ctx, page } = await freshPage(b, { width: 320, height: 700 })
  const long = String.fromCodePoint(0x600).repeat(30)
  await startSession(page, ['Ana', 'Ben', 'Cara', 'Dan', 'Eli', long])
  await sleep(200)
  check('the live screen does not scroll sideways', await noSideScroll(page), `scrollWidth ${await page.evaluate(() => document.documentElement.scrollWidth)}`)
  await ctx.close()
  const t = await freshPage(b, { width: 390, height: 700 })
  await clickText(t.page, 'button', 'New session')
  await t.page.waitForSelector('input[aria-label="Player name"]')
  await t.page.evaluate((nm) => { const el = document.querySelector('input[placeholder*="Saturday"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, nm); el.dispatchEvent(new Event('input', { bubbles: true })) }, String.fromCodePoint(0x600).repeat(60))
  await pasteNames(t.page, EIGHT)
  await clickText(t.page, 'button', 'Start session', { exact: false })
  await sleep(300)
  check('a 60-character session name of such marks does not scroll the page sideways', await noSideScroll(t.page), `scrollWidth ${await t.page.evaluate(() => document.documentElement.scrollWidth)}`)
  await t.ctx.close()
}
} catch (e) { check('section 8 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n9) 200% text size on the live screen: the waiting badge stays in one piece')
{
  const { ctx, page } = await freshPage(b, { width: 390, height: 800, fontPx: 32 })
  await startSession(page, TEN)
  const m = await page.evaluate(() => { const el = [...document.querySelectorAll('span')].find((e) => /\d+ waiting$/.test(e.textContent.trim())); const r = el.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(el).lineHeight) || 24; return { h: Math.round(r.height), lh: Math.round(lh), text: el.textContent.trim() } })
  check('the "N waiting" badge is one line', m.h < m.lh * 1.6, JSON.stringify(m))
  await ctx.close()
}
} catch (e) { check('section 9 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

try {
console.log('\n10) The results screen: tied awards and podium names are readable')
{
  // a saved night in which four pairs and eight players tie for the best duo and the hot streak, with long names, opened at 320 px
  const { ctx, page, errors } = await freshPage(b, { width: 320, height: 800 })
  await loadSession(page, fixture('wide-tie-night'))
  await sleep(500)
  const onResults = await page.evaluate(() => /FINAL RESULTS/.test(document.body.innerText))
  check('the saved night opens on its results', onResults)
  check('no sideways scroll on the results', await noSideScroll(page))
  const tiles = await page.evaluate(() => [...document.querySelectorAll('div.card-flat')].filter((d) => d.querySelector('span.block.uppercase')).map((d) => { const sp = [...d.querySelectorAll('span.block')]; return { label: sp[0]?.textContent.trim(), value: sp[1]?.textContent.trim(), clipped: sp.slice(1).some((e) => e.scrollWidth > e.clientWidth + 1 || getComputedStyle(e).textOverflow === 'ellipsis') } }))
  const tied = tiles.filter((x) => /duo|streak/i.test(x.label))
  check('the tied Best duos / Hot streak tiles are on the page', tied.length >= 1, JSON.stringify(tiles.map((x) => x.label)))
  const EIGHT_NAMES = ['Alexandria', 'Bartholomew', 'Gwendolyn', 'Hieronymus', 'Christopher', 'Dominique', 'Esperanza', 'Fernanda']
  const duos = tied.find((x) => /duo/i.test(x.label))
  check('Best duos names all four tied pairs (all eight people)', !!duos && EIGHT_NAMES.every((n) => duos.value.includes(n)), duos ? duos.value : 'no tile')
  check('and no tile is cut off with an ellipsis, so every one of those names can be read', tied.length > 0 && tied.every((x) => !x.clipped), JSON.stringify(tied.map((x) => [x.label, x.clipped])))
  const podium = await page.evaluate(() => { const g = document.querySelector('[data-podium-cols]'); return g ? Number(g.getAttribute('data-podium-cols')) : null })
  check('the podium never uses more than three columns', podium === null || podium <= 3, `columns ${podium}`)
  const caps = await page.evaluate(() => [...document.querySelectorAll('[aria-label="Podium"] div')].filter((d) => d.children.length === 0 && d.scrollWidth > d.clientWidth + 1).length)
  check('nothing in the podium is wider than its card', caps === 0, `${caps} overflowing`)
  const bars = await page.evaluate(() => [...document.querySelectorAll('li span.min-w-0')].filter((e) => e.scrollWidth > e.clientWidth + 1 || getComputedStyle(e).textOverflow === 'ellipsis').length)
  check('the games-played names are not cut off', bars === 0, `${bars} cut`)
  const fair = await page.evaluate(() => (document.body.innerText.match(/each player played[^.]*\./) || [''])[0])
  check('the fairness note never says "between 50% and 50%"', !/between (\d+)% and \1%/.test(fair), fair)
  // a night in which everybody played exactly half the games: the note used to say "between 50% and 50%"
  const e = await freshPage(b, { width: 390, height: 800 })
  await loadSession(e.page, fixture('even-night'))
  await sleep(400)
  const even = await e.page.evaluate(() => (document.body.innerText.match(/Everyone who was there got an even share[^\n]*/) || [''])[0])
  check('an exactly even night reads "each player played 50%"', /each player played 50% of the games/.test(even) && !/between/.test(even), even)
  await e.ctx.close()
  noErrors('results', errors)
  await ctx.close()
}
} catch (e) { check('section 10 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }
try {
console.log('\n11) Live standings at 320 px with the Awards column: every column is on screen')
{
  const { ctx, page } = await freshPage(b, { width: 320, height: 800 })
  await startSession(page, EIGHT)
  await page.$$eval('button[aria-label$=" won"]', (els) => els[0].click())
  await sleep(900)
  await clickText(page, 'button', 'Standings')
  await sleep(300)
  const m = await page.evaluate(() => { const t = document.querySelector('table'); const wrap = t.parentElement; const th = [...t.querySelectorAll('th')].map((x) => x.getBoundingClientRect().right); return { overflow: wrap.scrollWidth - wrap.clientWidth, lastRight: Math.round(Math.max(...th)), wrapRight: Math.round(wrap.getBoundingClientRect().right) } })
  check('the table fits its card (no inner scroll)', m.overflow <= 1 && m.lastRight <= m.wrapRight, JSON.stringify(m))
  await ctx.close()
}
} catch (e) { check('section 11 ran to the end', false, String(e.message || e).split(String.fromCharCode(10))[0].slice(0, 160)) }

process.exitCode = r.done() ? 1 : 0
await b.close()
