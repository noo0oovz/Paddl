// Runs every browser check in this folder, one after another, and reports which passed. Exit code 1 if any failed.
//   node e2e/run.mjs
// Needs the built app served at PADDL_URL (default http://localhost:4173/): npm run build, then npm run preview -- --port 4173.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_URL } from './lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const CHECKS = ['pass5.mjs', 'update-tabs.mjs']

try { const r = await fetch(APP_URL); if (!r.ok) throw new Error(String(r.status)) } catch (e) {
  console.error(`The app is not being served at ${APP_URL} (${e.message}). Run: npm run build && npm run preview -- --port 4173`)
  process.exit(2)
}
let failed = 0
for (const f of CHECKS) {
  const r = spawnSync(process.execPath, [path.join(here, f)], { encoding: 'utf8', timeout: 5 * 60_000 })
  const out = (r.stdout || '') + (r.stderr || '')
  const ended = /no problems/.test(out.split('\n').slice(-4).join('\n'))
  const ok = r.status === 0 && ended
  console.log(`${ok ? 'PASS' : r.status === null ? 'TIMEOUT' : 'FAIL'}  ${f}`)
  if (!ok) { failed++; console.log(out.split('\n').filter((l) => /FAIL|PROBLEM|Error/.test(l)).slice(0, 12).join('\n')) }
}
console.log(failed ? `\n${failed} check file(s) failed` : '\nall browser checks passed')
process.exit(failed ? 1 : 0)
