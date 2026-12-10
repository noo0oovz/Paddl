// Finds literal invisible or confusable characters in the source (zero-width, bidi controls, tags, ...). Source files are written in plain characters; a name that needs one
// is built with String.fromCodePoint. The pattern below is itself written with escapes, so this file stays plain. Usage: node e2e/invisible.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const BAD = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\u2800\\u3164\\ufe00-\\ufe0d\\ufeff\\uffa0\\ufff0-\\ufffc]|[\\u{e0000}-\\u{e007f}\\u{e0100}-\\u{e01ef}\\u{1bca0}-\\u{1bca3}\\u{1d173}-\\u{1d17a}]', 'u')
// the CSV file starts with a byte order mark ON PURPOSE, so that Excel opens it as UTF-8: these three lines are the only allowed ones
const ALLOWED = new Set(['src/lib/csv.ts', 'src/lib/csv.test.ts'])
let n = 0
const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.name === 'node_modules' || f.name === 'dist' || f.name.startsWith('.')) continue; const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs|js|css|html|json|md)$/.test(f.name)) check(p) } }
const check = (p) => {
  const rel = path.relative(root, p).split(path.sep).join('/')
  fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((line, i) => {
    const m = line.match(BAD)
    if (!m) return
    if (ALLOWED.has(rel) && m[0] === String.fromCodePoint(0xfeff)) return
    n++
    console.log(`${rel}:${i + 1}: U+${m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`)
  })
}
walk(path.join(root, 'src')); walk(path.join(root, 'e2e')); walk(path.join(root, 'public'))
console.log(n ? `${n} line(s) with an invisible character` : 'clean: no literal invisible characters')
process.exit(n ? 1 : 0)
