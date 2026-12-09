import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The two "... won" buttons on a live court must look the same. When Team 1's was solid gold and Team 2's was plain, the gold one read as "this team already won"
 * (reported by the host from a screenshot). Only the trophy icon carries the team colour. Read from the source because the look is a class name.
 */
describe('the result buttons on a court card', () => {
  const src = readFileSync(new URL('./Live.tsx', import.meta.url), 'utf8')
  const button = (side: 'a' | 'b') => {
    const at = src.indexOf(`data-win="${side}"`)
    expect(at, `button for team ${side}`).toBeGreaterThan(-1)
    const start = src.lastIndexOf('<button', at)
    return src.slice(start, src.indexOf('</button>', at))
  }
  const cls = (b: string) => b.match(/className="([^"]*)"/)![1].split(' ').filter((c) => c.startsWith('btn-')).join(' ')
  it('both use the same button style, and neither is the solid gold primary one', () => {
    expect(cls(button('a'))).toBe(cls(button('b')))
    expect(cls(button('a'))).toBe('btn-soft')
    expect(button('a')).not.toContain('btn-primary')
    expect(button('b')).not.toContain('btn-primary')
  })
  it('the trophy icon is the only thing that differs: gold for Team 1, blue for Team 2, darker in the light theme so it can be seen on white', () => {
    expect(button('a')).toMatch(/Trophy[^>]*text-amber-700 dark:text-accent/)
    expect(button('b')).toMatch(/Trophy[^>]*text-sky-700 dark:text-team2/)
  })
})
