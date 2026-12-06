import { describe, expect, it } from 'vitest'
import { addPlayer, addTeam, createSession, nameKey, nameTaken, norm, renamePlayer } from './session'

/**
 * Names that LOOK empty or LOOK the same must be treated that way, and a real name must come out exactly as it was typed. A zero-width space or the Hangul filler
 * used to be accepted as a player (an empty row on every screen, then "That name is already in this session" for the next one), "Jose" typed as one character
 * or as e + accent became two players, and the first fix then deleted the zero-width NON-joiner that Persian, Malayalam and Hindi words are spelled with.
 * Every non-ASCII character is built from its number (ch), so this source file is plain ASCII and can be read and reviewed.
 */
const ch = (...codes: number[]) => String.fromCodePoint(...codes)
const ZWSP = ch(0x200b), ZWNJ = ch(0x200c), ZWJ = ch(0x200d), HANGUL = ch(0x3164), BRAILLE = ch(0x2800), BOM = ch(0xfeff), WJ = ch(0x2060), SHY = ch(0xad), NBSP = ch(0xa0)
const VS15 = ch(0xfe0e), VS16 = ch(0xfe0f)
const ACUTE = ch(0x301) // a combining acute accent
const JOSE_COMPOSED = 'Jos' + ch(0xe9), JOSE_DECOMPOSED = 'Jose' + ACUTE

describe('names that show nothing are not names', () => {
  it('norm gives an empty name for every kind of blank', () => {
    const blanks = [
      '', ' ', '\t', '\n', NBSP, ZWSP, HANGUL, BRAILLE, BOM, WJ, SHY, ZWSP + ZWSP, ' ' + ZWSP + HANGUL + ' ', ZWJ, ZWJ + ZWJ, ZWNJ, ZWNJ + ZWJ, VS16, VS15 + VS16,
      '\u0000\u0007',
      ch(0xfe00), ch(0xfe0d), ch(0xe0100), ch(0xe01ef), ch(0xe0001), ch(0xe007f), ch(0xfffc), ch(0x200e), ch(0x200f), ch(0x202e), ch(0x61c), ch(0x180e),
    ]
    for (const blank of blanks) expect(norm(blank), JSON.stringify(blank)).toBe('')
  })
  it('hidden characters inside a real name are removed, the name stays', () => {
    expect(norm('A' + ZWSP + 'na')).toBe('Ana')
    expect(norm('  Ana' + HANGUL + '  ')).toBe('Ana')
    expect(norm('Mary   ' + NBSP + 'Jane')).toBe('Mary Jane')
    expect(norm('An' + ch(0xe0100) + 'a')).toBe('Ana')
  })
  it('a joiner or selector hanging off the end or the start of a name shows nothing, so it is the same person', () => {
    for (const tail of [ZWJ, ZWNJ, ZWJ + ZWNJ]) expect(norm('Ana' + tail), JSON.stringify(tail)).toBe('Ana')
    // an emoji selector stays on the character before it (a red heart needs it); on its own at the start it shows nothing
    expect(norm('Ana' + VS16)).toBe('Ana' + VS16)
    expect(norm(ZWJ + 'Ana')).toBe('Ana')
    expect(norm(VS16 + 'Ana')).toBe('Ana')
    expect(nameKey('Ana' + ZWJ)).toBe(nameKey('Ana'))
    expect(nameKey(ZWNJ + 'Ana' + ZWNJ)).toBe(nameKey('Ana'))
  })
})

describe('a real name comes out exactly as it was typed', () => {
  // Words in these scripts are spelled with the zero-width non-joiner; deleting it changes the word.
  const spelled: Record<string, string> = {
    persian: ch(0x639, 0x644, 0x6cc) + ZWNJ + ch(0x631, 0x636, 0x627),
    persianVerb: ch(0x645, 0x6cc) + ZWNJ + ch(0x62e, 0x648, 0x627, 0x647, 0x645),
    malayalam: ch(0xd15, 0xd4d) + ZWNJ + ch(0xd37),
    hindi: ch(0x915, 0x94d) + ZWNJ + ch(0x937),
    hindiJoined: ch(0x915, 0x94d) + ZWJ + ch(0x937),
  }
  for (const [what, name] of Object.entries(spelled)) {
    it(`${what}: the non-joiner / joiner stays`, () => {
      expect(norm(name)).toBe(name)
      expect(norm(norm(name))).toBe(norm(name))
    })
  }
  it('emoji names survive: the joiner and the variation selector are part of the emoji', () => {
    const family = ch(0x1f468) + ZWJ + ch(0x1f469) + ZWJ + ch(0x1f467)
    const heart = ch(0x2764) + VS16
    expect(norm(family)).toBe(family)
    expect(norm(heart)).toBe(heart)
    expect(norm('Ana ' + heart)).toBe('Ana ' + heart)
    expect(norm(ch(0x1f44d, 0x1f3fd))).toBe(ch(0x1f44d, 0x1f3fd)) // a thumbs up with a skin tone
    expect(norm(ch(0x1f1f5, 0x1f1ed))).toBe(ch(0x1f1f5, 0x1f1ed)) // the flag of the Philippines
    expect(norm('1' + VS16 + ch(0x20e3))).toBe('1' + VS16 + ch(0x20e3)) // a keycap
  })
  it('names in other scripts and with accents come out unchanged (composed)', () => {
    const names = [
      JOSE_COMPOSED, 'Mu' + ch(0xf1) + 'oz', ch(0x41d, 0x438, 0x43a, 0x438, 0x442, 0x430), ch(0x391, 0x3bb, 0x3ad, 0x3be, 0x3b9, 0x3bf, 0x3c2), ch(0xe2a, 0xe21, 0xe0a, 0xe32, 0xe22),
      ch(0xd55c, 0xad6d, 0xc5b4), ch(0x5c71, 0x7530, 0x592a, 0x90ce), 'Mary Jane', 'Ana-Lisa', "O'Brien",
    ]
    for (const n of names) expect(norm(n), n).toBe(n)
  })
  it('norm is idempotent, including when removing a hidden character leaves letters that now compose', () => {
    const samples = ['Jose' + ZWSP + ACUTE, 'e' + ZWSP + ACUTE, JOSE_DECOMPOSED, 'A' + HANGUL + 'na', ZWJ + 'x' + ZWJ, VS16 + ch(0x2764) + VS16, '  a   b  ', 'Ana' + ZWJ + ZWNJ]
    for (const x of samples) expect(norm(norm(x)), JSON.stringify(x)).toBe(norm(x))
    // the composed form is the stored form, so a strict comparison of a stored name with a newly typed one agrees
    expect(norm('Jose' + ZWSP + ACUTE)).toBe(JOSE_COMPOSED)
  })
  it('a random mix of letters and hidden characters always comes out stable and without a blank-looking edge', () => {
    let seed = 7
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
    const pieces = ['A', 'n', 'a', ' ', ACUTE, ch(0xe9), ZWSP, ZWNJ, ZWJ, HANGUL, BRAILLE, WJ, SHY, VS15, VS16, ch(0x1f600), ch(0x639), ch(0xd15), 'x']
    const edge = new RegExp('^[' + ZWNJ + ZWJ + ']|[' + ZWNJ + ZWJ + ']$')
    for (let i = 0; i < 400; i++) {
      const s = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => pieces[Math.floor(rnd() * pieces.length)]).join('')
      const n = norm(s)
      expect(norm(n), JSON.stringify(s)).toBe(n)
      expect(n, JSON.stringify(s)).toBe(n.trim())
      expect(edge.test(n), JSON.stringify(s)).toBe(false)
    }
  })
})

describe('players: blank-looking names never become players', () => {
  it('a session starts without the blank-looking players, and players added later are refused', () => {
    const s = createSession('t', { courts: 1 }, [{ name: 'Ana' }, { name: ZWSP }, { name: HANGUL }, { name: 'Ben' }, { name: BRAILLE }, { name: 'Cara' }, { name: 'Dan' }])
    expect(s.players.map((p) => p.name)).toEqual(['Ana', 'Ben', 'Cara', 'Dan'])
    expect(addPlayer(s, ZWSP).players).toHaveLength(4)
    expect(addPlayer(s, ' ' + HANGUL + ' ').players).toHaveLength(4)
    expect(addPlayer(s, ZWNJ).players).toHaveLength(4)
    expect(addPlayer(s, ch(0xe0100)).players).toHaveLength(4)
  })
  it('a team with a blank-looking partner is refused', () => {
    const s = createSession('t', { courts: 1, format: 'teams' }, [], [[{ name: 'A' }, { name: 'B' }], [{ name: 'C' }, { name: 'D' }]])
    expect(addTeam(s, { name: 'E' }, { name: HANGUL }).teams).toHaveLength(2)
  })
  it('renaming to a blank-looking name is refused', () => {
    const s = createSession('t', { courts: 1 }, [{ name: 'Ana' }, { name: 'Ben' }, { name: 'Cara' }, { name: 'Dan' }])
    expect(renamePlayer(s, s.players[0].id, ZWSP).players[0].name).toBe('Ana')
  })
  it('a Persian name is stored with its non-joiner, and a name that only differs by a trailing joiner is the same person', () => {
    const persian = ch(0x639, 0x644, 0x6cc) + ZWNJ + ch(0x631, 0x636, 0x627)
    const s = createSession('t', { courts: 1 }, [{ name: persian }, { name: 'Ben' }, { name: 'Cara' }, { name: 'Dan' }, { name: 'Ana' + ZWJ }])
    expect(s.players[0].name).toBe(persian)
    expect(s.players.map((p) => p.name)).toContain('Ana')
    expect(addPlayer(s, 'Ana').players).toHaveLength(5)
  })
})

describe('names that look the same are the same', () => {
  it('"Jose" typed as one character and as e plus an accent is one name', () => {
    expect(norm(JOSE_DECOMPOSED)).toBe(JOSE_COMPOSED)
    expect(nameKey(JOSE_DECOMPOSED)).toBe(nameKey(JOSE_COMPOSED))
    const s = createSession('t', { courts: 1 }, [{ name: JOSE_COMPOSED }, { name: JOSE_DECOMPOSED }, { name: 'Ben' }, { name: 'Cara' }, { name: 'Dan' }])
    expect(s.players.map((p) => p.name)).toEqual([JOSE_COMPOSED, 'Ben', 'Cara', 'Dan'])
    expect(nameTaken(s, JOSE_DECOMPOSED)).toBe(true)
    expect(addPlayer(s, JOSE_DECOMPOSED).players).toHaveLength(4)
  })
  it('capital letters, stray spaces and full-width letters do not make a different person', () => {
    const s = createSession('t', { courts: 1 }, [{ name: 'Ana' }, { name: 'Ben' }, { name: 'Cara' }, { name: 'Dan' }])
    for (const same of ['ANA', ' ana ', ch(0xff21, 0xff4e, 0xff41), 'Ana' + ZWSP]) expect(nameTaken(s, same), JSON.stringify(same)).toBe(true)
  })
  it('different people stay different', () => {
    const s = createSession('t', { courts: 1 }, [{ name: 'Ana' }, { name: 'Ben' }, { name: 'Cara' }, { name: 'Dan' }])
    for (const other of ['Anna', 'An a', 'Ana B', 'Bena']) expect(nameTaken(s, other), other).toBe(false)
  })
  it('renaming a player to their own name in a different case is allowed, to someone else is not', () => {
    const s = createSession('t', { courts: 1 }, [{ name: 'Ana' }, { name: 'Ben' }, { name: 'Cara' }, { name: 'Dan' }])
    expect(renamePlayer(s, s.players[0].id, 'ANA').players[0].name).toBe('ANA')
    expect(renamePlayer(s, s.players[0].id, 'ben').players[0].name).toBe('Ana')
  })
})
