import { expect, it } from 'vitest'
import { commandMessage } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import { failureTab, turnFailure } from './turnFailure'

const details = { reason: 'unlisted', model: 'old', provider_alias: 'acme', actions: ['test', 'choose_another'] }

it('a model that left its list is told as that, with where to test it', () => {
  const cause = turnFailure(details, 'MODEL_NOT_LISTED')
  expect(cause).toMatchObject({ kind: 'unlisted', model: 'old', providerAlias: 'acme' })
  expect(failureTab('unlisted')).toBe('models')
  useUIStore.setState({ lang: 'es' })
  expect(commandMessage({ code: 'MODEL_NOT_LISTED', message: 'The provider no longer lists it', details }))
    .toBe('old ya no está en la lista de acme. Pruébalo en Ajustes → Proveedores o elige otro.')
})
