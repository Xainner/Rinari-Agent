// @vitest-environment jsdom
// Ajustes > Modelos (15-dic): con muchos proveedores la lista no es una
// columna interminable. Solo se abre el del modelo en uso, cada grupo dice
// cuántos tiene, y el buscador deja los que coinciden, abiertos y filtrados.
import { installMockPlatform } from '../../test/mockPlatform'
const host = installMockPlatform()
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import type { ProviderSummary } from '../../services/engine'
import ModelsView from './ModelsView'
import { modelMatches } from './ModelCatalog'

const provider = (id: string, alias: string, extra: Partial<ProviderSummary> = {}): ProviderSummary => ({
  id, alias, type: 'custom', auth_method: 'api-key', account_hint: null, endpoint: null, settings: {},
  status_connected: true, status_checked_at: null, default_model_id: null, last_used_model_id: null,
  active: false, has_credential: true, enabled: true, ...extra,
})
const model = (providerId: string, providerAlias: string, id: string, active = false) => ({
  id: `mdl_${id}`, alias: id, provider_id: providerId, provider: providerAlias, provider_model_id: id,
  capabilities: { max_context_tokens: 200_000, vision: id.includes('vision') }, availability: 'available', settings: {}, active,
})
const providers = [provider('p1', 'opencode-go', { active: true }), provider('p2', 'anthropic'), provider('p3', 'chatgpt', { enabled: false })]
const all = [
  model('p1', 'opencode-go', 'deepseek-v4.1-flash', true),
  model('p1', 'opencode-go', 'glm-5.3-flash'),
  model('p1', 'opencode-go', 'kimi-k3'),
  model('p2', 'anthropic', 'claude-opus-5-5'),
  model('p2', 'anthropic', 'claude-sonnet-5-5-vision'),
  model('p3', 'chatgpt', 'gpt-5.5'),
]

beforeEach(() => {
  host.invoke.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
    if (name === 'model_list') {
      const alias = args.provider as string | null
      return { models: alias ? all.filter((m) => m.provider === alias) : all }
    }
    if (name === 'model_hidden_list') return { hidden: [] }
    return {}
  })
})
afterEach(() => { cleanup(); host.bridge.calls.length = 0 })

const view = () => render(<I18nProvider lang="es"><ModelsView providers={providers} onChanged={vi.fn()} onAddProvider={vi.fn()} /></I18nProvider>)

it('solo abre el proveedor del modelo en uso; los demás dicen cuántos tienen', async () => {
  view()
  await screen.findByText('6 modelos en 3 proveedores')
  const groups = screen.getAllByTestId('model-group')
  expect(groups).toHaveLength(3)
  expect(groups[0].textContent).toContain('3 modelos guardados')
  expect(groups[0].textContent).toContain('en uso: deepseek-v4.1-flash')
  await waitFor(() => expect(within(groups[0]).getAllByTestId('model-row')).toHaveLength(3))
  // El modelo en uso va primero.
  expect(within(groups[0]).getAllByTestId('model-row')[0].textContent).toContain('deepseek-v4.1-flash')
  expect(within(groups[1]).queryAllByTestId('model-row')).toHaveLength(0)
  expect(groups[1].textContent).toContain('2 modelos guardados')
  // El apagado va al final y lo dice.
  expect(groups[2].textContent).toContain('chatgpt')
  expect(groups[2].textContent).toContain('Desactivado')
  await userEvent.click(within(groups[1]).getByRole('button', { name: /anthropic/ }))
  await waitFor(() => expect(within(groups[1]).getAllByTestId('model-row')).toHaveLength(2))
  // Contexto corto en la fila; el número entero en el título.
  expect(within(groups[1]).getAllByTestId('model-row')[0].textContent).toContain('200k')
})

it('buscar deja los proveedores que coinciden, abiertos y filtrados, y dice cuando no hay nada', async () => {
  view()
  await screen.findByText('6 modelos en 3 proveedores')
  await userEvent.type(screen.getByTestId('models-search'), 'claude')
  await waitFor(() => expect(screen.getAllByTestId('model-group')).toHaveLength(1))
  const [group] = screen.getAllByTestId('model-group')
  expect(group.textContent).toContain('2 de 2 coinciden')
  await waitFor(() => expect(within(group).getAllByTestId('model-row')).toHaveLength(2))
  await userEvent.clear(screen.getByTestId('models-search'))
  await userEvent.type(screen.getByTestId('models-search'), 'flash glm')
  await waitFor(() => expect(screen.getAllByTestId('model-group')).toHaveLength(1))
  await waitFor(() => expect(within(screen.getAllByTestId('model-group')[0]).getAllByTestId('model-row')).toHaveLength(1))
  await userEvent.clear(screen.getByTestId('models-search'))
  await userEvent.type(screen.getByTestId('models-search'), 'llama')
  expect(await screen.findByText('Ningún modelo coincide con «llama».')).toBeTruthy()
  // Esc borra la búsqueda y vuelve todo.
  await userEvent.type(screen.getByTestId('models-search'), '{Escape}')
  await waitFor(() => expect(screen.getAllByTestId('model-group')).toHaveLength(3))
})

it('la búsqueda no distingue mayúsculas ni tildes, y mira el alias y el ID real', () => {
  expect(modelMatches({ alias: 'Rápido', provider_model_id: 'glm-5.3-flash' }, 'rapido')).toBe(true)
  expect(modelMatches({ alias: 'Rápido', provider_model_id: 'glm-5.3-flash' }, 'GLM flash')).toBe(true)
  expect(modelMatches({ alias: 'Rápido', provider_model_id: 'glm-5.3-flash' }, 'kimi')).toBe(false)
})

it('un proveedor con muchos modelos enseña los primeros ocho y el resto tras «Ver los N modelos»', async () => {
  const many = Array.from({ length: 12 }, (_, i) => model('p1', 'opencode-go', `modelo-${String(i).padStart(2, '0')}`, i === 5))
  host.invoke.mockImplementation(async (name: string) => {
    if (name === 'model_list') return { models: many }
    if (name === 'model_hidden_list') return { hidden: [] }
    return {}
  })
  render(<I18nProvider lang="es"><ModelsView providers={[providers[0]]} onChanged={vi.fn()} onAddProvider={vi.fn()} /></I18nProvider>)
  const [group] = await screen.findAllByTestId('model-group')
  await waitFor(() => expect(within(group).getAllByTestId('model-row')).toHaveLength(8))
  // El que está en uso va primero aunque esté más abajo en la lista.
  expect(within(group).getAllByTestId('model-row')[0].textContent).toContain('modelo-05')
  await userEvent.click(within(group).getByRole('button', { name: 'Ver los 12 modelos' }))
  expect(within(group).getAllByTestId('model-row')).toHaveLength(12)
  await userEvent.click(within(group).getByRole('button', { name: 'Ver menos' }))
  expect(within(group).getAllByTestId('model-row')).toHaveLength(8)
})
