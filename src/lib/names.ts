/**
 * How a player's name is cleaned and compared. No imports, so the engine, the store and the backup code can all use it without a cycle.
 * Every character is written as a number so this file is plain ASCII and can be read and reviewed.
 */

/** A regular expression class from code point ranges. */
const cls = (ranges: [number, number][]) => new RegExp('[' + ranges.map(([a, b]) => `\\u{${a.toString(16)}}-\\u{${b.toString(16)}}`).join('') + ']', 'gu')

/**
 * Characters that show nothing AND are never part of how a name is spelled: control characters, the zero-width space, the left-to-right/right-to-left marks, the
 * word joiner and the other invisible format characters, the soft hyphen, the BOM, the Hangul and Braille "blank" letters, the variation selectors that only
 * belong to CJK (FE00-FE0D, E0100-E01EF), the tag characters, and the object replacement character. Removed from a name wherever they appear.
 */
const STRIP = cls([
  [0x00, 0x08], [0x0b, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180e],
  [0x200b, 0x200b], [0x200e, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0x2800, 0x2800], [0x3164, 0x3164], [0xfe00, 0xfe0d], [0xfeff, 0xfeff], [0xffa0, 0xffa0],
  [0xfff9, 0xfffc], [0xe0000, 0xe007f], [0xe0100, 0xe01ef],
])
/**
 * Characters that are part of how a name is SPELLED or drawn, so they stay inside a name: the zero-width non-joiner (U+200C: Persian, Urdu, Kurdish, Malayalam and
 * Hindi words are written with it) and the zero-width joiner (U+200D: emoji sequences and Indic conjuncts). With nothing after them (or nothing before them) they
 * show nothing and are dropped, so "Ana" + a joiner is the same person as "Ana" and a name of only joiners is blank.
 */
const JOINERS = '[\\u{200c}\\u{200d}]'
const JOINER_START = new RegExp('^' + JOINERS + '+', 'u')
const JOINER_END = new RegExp(JOINERS + '+$', 'u')
/** The emoji/text selectors (U+FE0E, U+FE0F) belong to the character before them (a red heart needs its FE0F) and stay there; with no character before them they show nothing. */
const SELECTOR_START = /^[\u{fe0e}\u{fe0f}]+/u

/** The name as it is stored and shown: invisible characters gone (stripped BEFORE composing, so the result is stable), composed (NFC), spacing collapsed. */
export const norm = (n: string): string => {
  let t = n.replace(STRIP, '').normalize('NFC').trim().replace(/\s+/g, ' ')
  for (let i = 0; i < 3; i++) t = t.replace(JOINER_START, '').replace(JOINER_END, '').replace(SELECTOR_START, '').trim()
  return t.replace(/\s+/g, ' ')
}

/** The name as it is COMPARED: two names that look the same count as one (a name typed with a composed or a decomposed accent, full-width letters, capitals, stray spaces). */
export const nameKey = (n: string): string => norm(n).normalize('NFKC').toLowerCase()
