import { expect, it } from 'vitest'
import { modelDisplayName, modelTechnicalId, providerDisplayName } from './modelDisplay'

const opus = {
  alias: 'opus',
  provider_model_id: 'opus',
  capabilities: { label: 'Opus 5.5', resolved_model: 'claude-opus-5-5' },
}

it('muestra el nombre real cuando el alias es el que puso Rinari', () => {
  expect(modelDisplayName(opus)).toBe('Opus 5.5')
  expect(modelDisplayName({ ...opus, alias: 'claude-opus-4-6', provider_model_id: 'claude-opus-4-6', capabilities: { label: 'Opus 4.6' } })).toBe('Opus 4.6')
})

it('respeta el alias que eligió el usuario', () => {
  // Es el nombre con el que lo busca y lo usa en comandos: no se pisa.
  expect(modelDisplayName({ ...opus, alias: 'mi-opus' })).toBe('mi-opus')
})

it('sin nombre publicado, nada cambia respecto de antes', () => {
  expect(modelDisplayName({ alias: 'gpt-5', provider_model_id: 'gpt-5', capabilities: {} })).toBe('gpt-5')
  expect(modelDisplayName({ alias: 'local', provider_model_id: 'qwen3', capabilities: null })).toBe('local')
})

it('el subtítulo dice a qué modelo concreto resuelve un alias', () => {
  expect(modelTechnicalId(opus)).toBe('claude-opus-5-5')
  expect(modelTechnicalId({ provider_model_id: 'gpt-5', capabilities: {} })).toBe('gpt-5')
})

it('names a provider by its product when the alias is the one Rinari proposed', () => {
  expect(providerDisplayName({ alias: 'opencode-go', product_id: 'opencode-go', product_name: 'OpenCode Go' })).toBe('OpenCode Go')
})

it('tells two accounts of the same provider apart by what their alias adds', () => {
  const openai = { product_id: 'openai', product_name: 'OpenAI' }
  expect(providerDisplayName({ ...openai, alias: 'openai' })).toBe('OpenAI')
  expect(providerDisplayName({ ...openai, alias: 'openai-work' })).toBe('OpenAI · work')
  expect(providerDisplayName({ ...openai, alias: 'openai-' })).toBe('openai-')
})

it('keeps the alias the user chose, and the one of an endpoint of their own', () => {
  expect(providerDisplayName({ alias: 'Work', product_id: 'openai', product_name: 'OpenAI' })).toBe('Work')
  expect(providerDisplayName({ alias: 'custom-lab', product_id: 'custom', product_name: 'Custom endpoint' })).toBe('custom-lab')
  // An Engine that does not say the product: nothing changes.
  expect(providerDisplayName({ alias: 'opencode-go' })).toBe('opencode-go')
})
