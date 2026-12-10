import { describe, expect, it } from 'vitest'
import { courtCall, pickVoice, pickerVoices, sayNames, sentences, speakable, upNextCall, voiceScore, type VoiceLike } from './announce'

const v = (name: string, lang = 'en-US'): VoiceLike => ({ name, lang })

describe('names are read like a person would', () => {
  it('lists names with commas and "and"', () => {
    expect(sayNames([])).toBe('')
    expect(sayNames(['Ana'])).toBe('Ana')
    expect(sayNames(['Ana', 'Ben'])).toBe('Ana and Ben')
    expect(sayNames(['Ana', 'Ben', 'Cara'])).toBe('Ana, Ben and Cara')
  })
  it('cleans up names the speech engine would stumble on', () => {
    expect(speakable('Josh & Daria')).toBe('Josh and Daria')
    expect(speakable('Ana 😀')).toBe('Ana')
    expect(speakable('  Mary   Jane  ')).toBe('Mary Jane')
    expect(speakable('=HYPERLINK("x")')).not.toMatch(/[=<>]/)
    expect(speakable('<b>Bo</b>')).toBe('b Bo b')
  })
})

describe('what is announced', () => {
  it('a court that has just started', () => {
    expect(courtCall('Court 1', ['Ana', 'Ben'], ['Cara', 'Dan'])).toBe('Court 1. Ana and Ben, versus, Cara and Dan. Please head to the court.')
  })
  it('singles', () => {
    expect(courtCall('Court 2', ['Ana'], ['Ben'])).toBe('Court 2. Ana, versus, Ben. Please head to the court.')
  })
  it('the next match, and a winners-stay challenge', () => {
    expect(upNextCall(['Ana', 'Ben'], ['Cara', 'Dan'])).toBe('Up next. Ana and Ben, versus, Cara and Dan. Please get ready.')
    expect(upNextCall(['Ana', 'Ben'], null)).toBe('Up next. Ana and Ben, you are challenging the winners. Please get ready.')
  })
  it('fixed teams read as whole teams', () => {
    expect(courtCall('Court 1', ['Josh & Daria'], ['Stee & Kp'])).toBe('Court 1. Josh and Daria, versus, Stee and Kp. Please head to the court.')
  })
  it('is split into sentences so each gets its own pause', () => {
    expect(sentences(courtCall('Court 1', ['Ana', 'Ben'], ['Cara', 'Dan']))).toEqual(['Court 1.', 'Ana and Ben, versus, Cara and Dan.', 'Please head to the court.'])
  })
  // A player whose name is only emoji used to be announced as nobody: "Court 1. Ana, versus, ." The call-out must still name someone.
  it('a player whose name is only emoji or symbols is called "a player", never nobody', () => {
    expect(courtCall('Court 1', ['Ana', 'Ben'], ['\u{1F3D3}', 'Dan'])).toBe('Court 1. Ana and Ben, versus, a player and Dan. Please head to the court.')
    expect(courtCall('Court 1', ['Ana'], ['\u{1F3D3}\u{1F525}'])).toBe('Court 1. Ana, versus, a player. Please head to the court.')
    expect(upNextCall(['\u{1F3D3}'], ['Cara', '***'])).toBe('Up next. a player, versus, Cara and a player. Please get ready.')
    expect(upNextCall(['\u{1F3D3}'], null)).toBe('Up next. a player, you are challenging the winners. Please get ready.')
  })
  it('the court name is never replaced by "a player"', () => {
    expect(courtCall('\u{1F3D3}', ['Ana'], ['Ben'])).toBe('. Ana, versus, Ben. Please head to the court.')
    expect(speakable('\u{1F3D3}')).toBe('')
  })
})

describe('initials and abbreviations in a name are not the end of a sentence', () => {
  // The call is split into sentences at every full stop, so "Ana B." used to be spoken as its own sentence in the middle of a team, and "J.R." at the end of a line was followed by a second stop.
  it('a name with full stops stays inside its team line', () => {
    const call = courtCall('Court 1', ['Ana B.', 'Ben T.'], ['Cara D.', 'J.R.'])
    expect(sentences(call)).toEqual(['Court 1.', 'Ana B and Ben T, versus, Cara D and J.R.', 'Please head to the court.'])
    expect(call).not.toContain('..')
  })
  it('titles and single words the same', () => {
    expect(sentences(courtCall('Court 2', ['Dr. Smith'], ['Mr. T']))).toEqual(['Court 2.', 'Dr Smith, versus, Mr T.', 'Please head to the court.'])
    expect(sentences(upNextCall(['A.B.', 'C.D.'], ['E.F.', 'G.H.']))).toEqual(['Up next.', 'A.B and C.D, versus, E.F and G.H.', 'Please get ready.'])
    expect(speakable('Ana!')).toBe('Ana')
    expect(speakable('Who?')).toBe('Who')
    expect(speakable('J.R.')).toBe('J.R')
  })
  it('a dot inside a word stays, so a number or a dotted handle is read as one thing and never splits the call', () => {
    for (const n of ['3.5 Bob', 'Sam 3.5', 'john.smith', 'v1.2']) expect(speakable(n), n).toBe(n)
    expect(sentences(courtCall('Court 1', ['Sam 3.5', 'john.smith'], ['3.5 Bob', 'Ana']))).toEqual(['Court 1.', 'Sam 3.5 and john.smith, versus, 3.5 Bob and Ana.', 'Please head to the court.'])
  })
  it('a name made only of stops is "a player"', () => {
    expect(courtCall('Court 1', ['Ana'], ['...'])).toBe('Court 1. Ana, versus, a player. Please head to the court.')
  })
})

describe('choosing the most natural voice', () => {
  it('prefers neural / natural voices over plain ones', () => {
    const list = [v('Microsoft David - English (United States)'), v('Microsoft Aria Online (Natural) - English (United States)'), v('Microsoft Zira - English (United States)')]
    expect(pickVoice(list)!.name).toContain('Natural')
  })
  it('prefers premium and enhanced over compact on Apple devices', () => {
    const list = [v('Samantha (Compact)'), v('Samantha (Enhanced)'), v('Alex')]
    expect(pickVoice(list)!.name).toBe('Samantha (Enhanced)')
    expect(pickVoice([v('Daniel (Premium)'), v('Daniel (Compact)')])!.name).toBe('Daniel (Premium)')
  })
  it('prefers Google network voices on Android', () => {
    expect(pickVoice([v('English United States', 'en-US'), v('Google US English', 'en-US')])!.name).toBe('Google US English')
  })
  it('never picks a joke or robotic voice when a real one exists', () => {
    const list = [v('Zarvox'), v('Bad News'), v('espeak English'), v('Fred'), v('Samantha')]
    expect(pickVoice(list)!.name).toBe('Samantha')
  })
  it('never reads English names in a foreign voice', () => {
    const list = [v('Amelie Premium', 'fr-FR'), v('Google français', 'fr-FR')]
    expect(pickVoice(list)).toBeNull()
    expect(pickVoice([...list, v('Alex', 'en-US')])!.name).toBe('Alex')
  })
  it('accepts any English accent', () => {
    expect(pickVoice([v('Google UK English Female', 'en-GB')])!.name).toBe('Google UK English Female')
    expect(pickVoice([v('Karen', 'en-AU')])!.name).toBe('Karen')
  })
  it('honours the voice the host chose, if it is still available', () => {
    const list = [v('Microsoft Aria Online (Natural)'), v('Samantha')]
    expect(pickVoice(list, 'en', 'Samantha')!.name).toBe('Samantha')
    expect(pickVoice(list, 'en', 'A voice that was removed')!.name).toContain('Natural') // falls back to the best
  })
  it('returns null when the device has no voices at all', () => {
    expect(pickVoice([])).toBeNull()
  })
  it('the same input always gives the same answer', () => {
    const list = [v('Voice B'), v('Voice A'), v('Voice C')]
    expect(pickVoice(list)!.name).toBe(pickVoice([...list].reverse())!.name)
  })
  it('the picker lists good voices first and hides the joke ones', () => {
    const names = pickerVoices([v('Zarvox'), v('Samantha (Compact)'), v('Samantha (Enhanced)'), v('Google US English'), v('Amelie', 'fr-FR')]).map((x) => x.name)
    expect(names.slice(0, 2)).toEqual(['Samantha (Enhanced)', 'Google US English']) // the two good voices come first
    expect(names).not.toContain('Zarvox')
    expect(names).not.toContain('Amelie')
    expect(names).toContain('Samantha (Compact)')
  })
  it('scores are ordered the way the ranking is documented', () => {
    expect(voiceScore(v('X (Natural)'))).toBeGreaterThan(voiceScore(v('X (Premium)')))
    expect(voiceScore(v('X (Premium)'))).toBeGreaterThan(voiceScore(v('X (Enhanced)')))
    expect(voiceScore(v('X (Enhanced)'))).toBeGreaterThan(voiceScore(v('X')))
    expect(voiceScore(v('X'))).toBeGreaterThan(voiceScore(v('X (Compact)')))
  })
})
