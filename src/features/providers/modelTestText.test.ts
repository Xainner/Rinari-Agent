import { expect, it } from 'vitest'
import type { ModelTest } from '../../types/protocol.generated'
import { es } from '../../i18n/es'
import { modelTestText } from './modelTestText'

const say = (ok: boolean, purpose: ModelTest['purpose'], checks: Record<string, string>) => modelTestText(
  { ok, detail: 'said by the provider', test: { at: '2026-12-23T00:00:00Z', ok, purpose, checks: Object.fromEntries(Object.entries(checks).map(([name, result]) => [name, { result, reason: '' }])) } },
  (key) => es[key],
)

it('one that answers says whether it uses tools', () => {
  const answers = { reached: 'yes', signed_in: 'yes', listed: 'yes', answered: 'yes' }
  expect(say(true, 'text', { ...answers, tools: 'yes' })).toEqual({ tone: 'success', text: 'Funciona y usa herramientas.' })
  expect(say(true, 'text', { ...answers, tools: 'no' })).toEqual({ tone: 'success', text: 'Funciona, pero no acepta herramientas.' })
  expect(say(true, 'text', { ...answers, tools: 'unknown' })).toEqual({ tone: 'success', text: 'Funciona.' })
})

it('one that was not asked is no failure, unless its provider says so', () => {
  const asked = { reached: 'yes', signed_in: 'yes', listed: 'yes', answered: 'not_tried', tools: 'not_tried' }
  expect(say(false, 'image', asked)).toEqual({ tone: 'info', text: 'Hace imágenes: no le pedí ninguna porque cada una se cobra. Su proveedor responde y lo ofrece.' })
  expect(say(false, 'video', { ...asked, listed: 'unknown' }).text).toBe('Hace videos: no le pedí ninguno porque cada uno se cobra. Su proveedor responde.')
  expect(say(false, 'audio', { ...asked, reached: 'unknown', listed: 'unknown' }).text).toBe('Hace audio: no le pedí ninguno porque cada uno se cobra.')
  expect(say(false, 'image', { ...asked, reached: 'no' })).toEqual({ tone: 'error', text: 'Su proveedor no responde.' })
  expect(say(false, 'image', { ...asked, signed_in: 'no' })).toEqual({ tone: 'error', text: 'Su proveedor rechazó la clave.' })
  expect(say(false, 'image', { ...asked, listed: 'no' })).toEqual({ tone: 'error', text: 'Su proveedor ya no lo ofrece.' })
})

it('one that failed says what its provider answered', () => {
  expect(say(false, 'text', { reached: 'yes', answered: 'no' })).toEqual({ tone: 'error', text: 'said by the provider' })
  expect(modelTestText({ ok: true, detail: 'Responde' }, (key) => es[key])).toEqual({ tone: 'success', text: 'Responde' })
  expect(modelTestText({ ok: false, detail: 'No' }, (key) => es[key])).toEqual({ tone: 'error', text: 'No' })
})
