import { describe, expect, it } from 'vitest'

import { assertHandsView, sameHandsView } from './hands'

const view = { active: true, label: 'Hizo clic en «Enviar»', chats: 1, paused: false, lang: 'es', calm: false }

describe('the hands frame view crosses IPC only whole and small', () => {
  it('keeps a good view as it is', () => {
    expect(assertHandsView(view)).toEqual(view)
    expect(assertHandsView({ ...view, label: null })).toMatchObject({ label: null })
    expect(sameHandsView(assertHandsView(view), assertHandsView({ ...view }))).toBe(true)
  })

  it('refuses anything odd', () => {
    for (const bad of [null, [], { ...view, active: 'yes' }, { ...view, chats: -1 }, { ...view, chats: 1.5 }, { ...view, lang: 'fr' }, { ...view, label: 'x'.repeat(301) }, { ...view, paused: undefined }]) {
      expect(() => assertHandsView(bad)).toThrow()
    }
  })
})
