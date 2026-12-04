import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { splitTitle } from '../components/TeamPanel'

/** The big two-tone screen title: how a session name is split into a white part and a gold part. */
describe('splitTitle', () => {
  it('one word is all white', () => {
    expect(splitTitle('Saturday')).toEqual({ plain: 'Saturday', gold: '' })
  })
  it('two words: the first is white, the second is gold', () => {
    expect(splitTitle('Open play')).toEqual({ plain: 'Open', gold: 'play' })
    expect(splitTitle('Saturday Open')).toEqual({ plain: 'Saturday', gold: 'Open' })
  })
  it('three or more words: the last two are gold', () => {
    expect(splitTitle('Saturday Open Play')).toEqual({ plain: 'Saturday', gold: 'Open Play' })
    expect(splitTitle('2nd Dec ODC pickleball')).toEqual({ plain: '2nd Dec', gold: 'ODC pickleball' })
  })
  it('extra spaces and edges are ignored', () => {
    expect(splitTitle('  Open    play  ')).toEqual({ plain: 'Open', gold: 'play' })
  })
  it('a name with no spaces (CJK and the like) stays whole and is never cut inside a word', () => {
    expect(splitTitle('週末ピックルボール')).toEqual({ plain: '週末ピックルボール', gold: '' })
  })
  it('a 60-character name keeps every character', () => {
    const long = 'A'.repeat(28) + ' ' + 'B'.repeat(31)
    const { plain, gold } = splitTitle(long)
    expect(`${plain} ${gold}`).toBe(long)
  })
  it('an empty name gives nothing (the screen falls back to its own default name)', () => {
    expect(splitTitle('')).toEqual({ plain: '', gold: '' })
    expect(splitTitle('   ')).toEqual({ plain: '', gold: '' })
  })
})

/**
 * The brand colour is gold now. A leftover lime literal would show a green-yellow fragment among the gold ones (and, for the dark ink, a wrong text colour),
 * so the old values must not come back into the source.
 */
describe('no lime is left in the source', () => {
  const root = path.resolve(__dirname, '..')
  const files: string[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(tsx?|css)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) files.push(p)
    }
  }
  walk(root)
  const LIME = /#b6ff3b|182\s*,\s*255\s*,\s*59|#0b1400|#3f6b00|#7fcb00|120\s*,\s*190\s*,\s*20|#f3ffc8|#6fb800/i
  it('scans a sensible number of files', () => {
    expect(files.length).toBeGreaterThan(30)
  })
  it('has no old lime colour in any component, style or helper', () => {
    const bad = files.filter((f) => LIME.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f))
    expect(bad).toEqual([])
  })
})

import { cut } from './util'

/** A name is cut to 30 characters when it is typed or pasted. The cut must never leave half of an emoji (it showed as a broken box and was saved that way). */
describe('cut', () => {
  it('leaves short text alone', () => {
    expect(cut('Tan', 30)).toBe('Tan')
    expect(cut('a'.repeat(30), 30)).toBe('a'.repeat(30))
  })
  it('cuts long plain text to the limit', () => {
    expect(cut('a'.repeat(50), 30)).toBe('a'.repeat(30))
  })
  it('never leaves half of an emoji at the cut', () => {
    const name = 'a'.repeat(29) + '😀' + 'b' // the emoji is two units: positions 29 and 30
    const out = cut(name, 30)
    expect(out).toBe('a'.repeat(29)) // the whole emoji is dropped, not half of it
    expect([...out].every((ch) => ch.codePointAt(0)! < 0xd800 || ch.codePointAt(0)! > 0xdfff)).toBe(true)
  })
  it('keeps an emoji that fits completely', () => {
    expect(cut('a'.repeat(28) + '😀' + 'b', 30)).toBe('a'.repeat(28) + '😀')
  })
  it('is safe for CJK and empty text', () => {
    expect(cut('週末'.repeat(20), 30).length).toBe(30)
    expect(cut('', 30)).toBe('')
  })
})
