// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi } from '../../services/engine'
import ContextSettings from './ContextSettings'

vi.mock('../../services/engine', () => ({
  engineApi: { contextSettingsGet: vi.fn(), contextSettingsSet: vi.fn(), contextStatus: vi.fn(), contextModels: vi.fn() },
  commandMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))

const providers = [{ id: 'p', alias: 'Gateway' }] as never
const models = [
  { id: 'a', alias: 'Endpoint', provider_id: 'p', saved: true },
  { id: 'b', alias: 'Catalogued', provider_id: 'p', saved: true },
] as never
const config = { enabled: true, compact_at_percent: 80, model_id: null, model_windows: {} }

beforeEach(() => {
  vi.mocked(engineApi.contextSettingsGet).mockResolvedValue({ ...config })
  vi.mocked(engineApi.contextSettingsSet).mockImplementation(async (value) => value)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const view = () => render(<I18nProvider lang="es"><ContextSettings providers={providers} models={models} /></I18nProvider>)

it('only configures behavior: the threshold lives there and nothing is set per model', async () => {
  view()
  const behavior = (await screen.findByRole('switch', { name: 'Compactar automáticamente' })).closest('section') as HTMLElement
  expect(within(behavior).getByLabelText('Umbral de compactación (%)')).toBeTruthy()
  expect(within(behavior).getByLabelText('Modelo para resumir')).toBeTruthy()
  expect(screen.queryByText('Avanzado')).toBeNull()
  expect(screen.queryByText('Capacidad por modelo')).toBeNull()
  expect(screen.queryByLabelText(/Límite personalizado/)).toBeNull()
  // The capacities come from the providers; this screen does not probe them.
  expect(engineApi.contextModels).not.toHaveBeenCalled()
  expect(engineApi.contextStatus).not.toHaveBeenCalled()
})

it('saves the behavior and keeps a capacity fixed from the CLI as it is', async () => {
  vi.mocked(engineApi.contextSettingsGet).mockResolvedValue({ ...config, model_windows: { a: 50000 } })
  view()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('switch', { name: 'Compactar automáticamente' }))
  await user.click(screen.getByRole('button', { name: /Modelo para resumir/ }))
  await user.click(await screen.findByRole('menuitem', { name: /Catalogued/ }))
  fireEvent.change(screen.getByLabelText('Umbral de compactación (%)'), { target: { value: '85' } })
  expect(screen.getByText('Compacta cuando el contexto llega al 85 %.')).toBeTruthy()
  expect(screen.getByText('Hay cambios sin guardar.')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Guardar' }))
  await waitFor(() => expect(engineApi.contextSettingsSet).toHaveBeenCalledWith({
    enabled: false, compact_at_percent: 85, model_id: 'b', model_windows: { a: 50000 },
    compact_at_tokens: null, model_compact_at: {},
  }))
  expect((await screen.findByRole('status')).textContent).toContain('Configuración guardada')
})

it('can discard pending changes', async () => {
  view()
  const user = userEvent.setup()
  const threshold = await screen.findByLabelText('Umbral de compactación (%)')
  fireEvent.change(threshold, { target: { value: '90' } })
  expect(screen.getByText('Hay cambios sin guardar.')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Descartar cambios' }))
  expect((screen.getByLabelText('Umbral de compactación (%)') as HTMLInputElement).value).toBe('80')
  expect(screen.queryByText('Hay cambios sin guardar.')).toBeNull()
  expect(engineApi.contextSettingsSet).not.toHaveBeenCalled()
})

it('reports a settings load failure', async () => {
  vi.mocked(engineApi.contextSettingsGet).mockRejectedValue(new Error('engine offline'))
  view()
  expect((await screen.findByRole('alert')).textContent).toContain('engine offline')
})

it('compacts at an amount too, and lists and removes each model\'s own', async () => {
  vi.mocked(engineApi.contextSettingsGet).mockResolvedValue({ ...config, model_compact_at: { a: 300000, b: 600000 } })
  view()
  const user = userEvent.setup()
  const limit = await screen.findByTestId('context-limit')
  await user.type(limit, 'mucho')
  expect(screen.getByText(/Escribe una cantidad como 500k/)).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement).disabled).toBe(true)
  await user.clear(limit)
  await user.type(limit, '500k')
  expect(screen.getByText('Compacta al llegar a 500k tokens, o antes si el porcentaje llega primero.')).toBeTruthy()
  const own = screen.getByTestId('context-own-limits')
  expect(own.textContent).toContain('Endpoint')
  expect(own.textContent).toContain('300k')
  await user.click(screen.getByRole('button', { name: 'Quitar el de Endpoint' }))
  await user.click(screen.getByRole('button', { name: 'Guardar' }))
  await waitFor(() => expect(engineApi.contextSettingsSet).toHaveBeenCalledWith({
    enabled: true, compact_at_percent: 80, model_id: null, model_windows: {},
    compact_at_tokens: 500000, model_compact_at: { b: 600000 },
  }))
})
