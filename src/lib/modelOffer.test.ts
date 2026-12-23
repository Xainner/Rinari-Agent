import { expect, it } from 'vitest'
import type { ModelSummary } from '../services/engine'
import { isUnlisted, offersModel } from './modelOffer'

const model = (provider_model_id: string, more: Partial<ModelSummary> = {}): ModelSummary => ({
  id: provider_model_id, alias: provider_model_id, provider_id: 'p', provider: 'p', provider_model_id, capabilities: null, availability: 'available', settings: {}, active: false, ...more,
})
const said = (uses: Record<string, boolean | null>) => ({ reason: 'listed' as const, verified: true, actions: [], uses })

it('an older Rinari says nothing, and each list does what it did', () => {
  expect(offersModel(model('a'), 'chat')).toBe(true)
  expect(offersModel(model('a'), 'chat', false)).toBe(false)
})

it('what Rinari says goes before the guess by name, which stays where it does not know', () => {
  expect(offersModel(model('text-embedding-3', { selectable: true, selection: said({ chat: true }) }), 'chat')).toBe(true)
  expect(offersModel(model('plain', { selectable: true, selection: said({ chat: false }) }), 'chat')).toBe(false)
  expect(offersModel(model('text-embedding-3', { selectable: true, selection: said({ chat: null }) }), 'chat')).toBe(false)
  expect(offersModel(model('plain', { selectable: true, selection: said({ chat: null }) }), 'chat')).toBe(true)
  expect(offersModel(model('plain', { selectable: true, selection: said({ subagent: false, chat: true }) }), 'subagent')).toBe(false)
})

it('one that left its list is offered nowhere', () => {
  const gone = model('old', { selectable: false, selection: { reason: 'unlisted', verified: false, actions: ['test'], uses: { chat: true } } })
  expect(offersModel(gone, 'chat')).toBe(false)
  expect(isUnlisted(gone)).toBe(true)
})
