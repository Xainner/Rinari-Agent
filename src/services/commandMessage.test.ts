// Un rechazo del Engine que dice por qué como dato (`details.reason`) se dice
// en el idioma de la app, no como «Choca con algo…: <inglés>» (0.4.6, nietas).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '../stores/ui'
import { commandMessage } from './engine'

afterEach(() => { useUIStore.setState({ lang: 'es' }); vi.restoreAllMocks() })

describe('commandMessage', () => {
  it('says a refusal by its reason, with its data, in the app language', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    useUIStore.setState({ lang: 'es' })
    const depth = { code: 'CONFLICT', message: 'This conversation is already a child of a child: leave a note instead.', details: { reason: 'child_depth' } }
    expect(commandMessage(depth)).toBe('Esta conversación ya es hija de una hija: desde aquí no se abren más sesiones. Deja una nota.')
    const limit = { code: 'CONFLICT', message: '4 child sessions are already working', details: { reason: 'child_limit', limit: 4 } }
    expect(commandMessage(limit)).toBe('Ya hay 4 sesiones hijas trabajando: espera a que termine una o deja una nota.')
    useUIStore.setState({ lang: 'en' })
    expect(commandMessage(limit)).toBe('4 child sessions are already working: wait for one to finish or leave a note.')
  })

  it('a reason it does not know falls back to the code', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    useUIStore.setState({ lang: 'es' })
    const other = { code: 'CONFLICT', message: 'Something else.', details: { reason: 'nothing_we_know' } }
    expect(commandMessage(other)).toBe('Choca con algo que cambió mientras tanto. Vuelve a intentarlo: Something else.')
  })
})
