// Lo que el orbe recuerda entre arranques: si se muestra y su sitio en cada monitor.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { loadOrbSettings, rememberSpot, saveOrbSettings } from './settings'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'orb-settings-'))
  dirs.push(dir)
  return join(dir, 'orb.json')
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('orb settings', () => {
  it('is shown by default, with no spots, when the file is missing or broken', () => {
    const path = temp()
    expect(loadOrbSettings(path)).toEqual({ shown: true, spots: {}, display: null })
    writeFileSync(path, '{not json')
    expect(loadOrbSettings(path)).toEqual({ shown: true, spots: {}, display: null })
  })

  it('round-trips and drops spots that are not well formed', () => {
    const path = temp()
    saveOrbSettings(path, { shown: false, spots: { a: { right: true, bottom: true, dx: 12, dy: 48 } }, display: 'a' })
    expect(loadOrbSettings(path)).toEqual({ shown: false, spots: { a: { right: true, bottom: true, dx: 12, dy: 48 } }, display: 'a' })
    writeFileSync(path, JSON.stringify({ shown: 'yes', spots: { a: { right: 1 }, b: { right: false, bottom: false, dx: 4, dy: 5 } } }))
    expect(loadOrbSettings(path)).toEqual({ shown: true, spots: { b: { right: false, bottom: false, dx: 4, dy: 5 } }, display: null })
    expect(readFileSync(path, 'utf8')).toContain('spots')
  })

  it('remembers each monitor and keeps the latest ones', () => {
    let settings = loadOrbSettings(temp())
    for (let index = 0; index < 20; index += 1) settings = rememberSpot(settings, `d${index}`, { right: true, bottom: true, dx: index, dy: 0 })
    expect(Object.keys(settings.spots)).toHaveLength(16)
    expect(settings.display).toBe('d19')
    settings = rememberSpot(settings, 'd5', { right: false, bottom: false, dx: 1, dy: 1 })
    expect(Object.keys(settings.spots).at(-1)).toBe('d5')
  })
})
