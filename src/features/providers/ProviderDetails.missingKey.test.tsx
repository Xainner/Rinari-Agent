// @vitest-environment jsdom
// Un proveedor que llegó de tu biblioteca sin su clave (E7c): la tarjeta lo
// dice y ofrece copiarla desde donde ya está conectado, en vez de probarlo sin
// ella y mostrar el 401 del proveedor.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge } from '../../platform/testBridge'
import { engineApi, type LibraryItem, type LibraryView, type ProviderSummary } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { turnFailure, failureTab } from '../activity/turnFailure'
import ProviderDetails from './ProviderDetails'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const COPY = { library_sync_v1: true, secret_copy_v1: true }
const here: EnvironmentView = { engine: 'local', name: null, machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: COPY }
const saturno: EnvironmentView = { engine: 'srv', name: 'Saturno', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', capabilities: COPY }

const KEY = 'id:prv_anthropic'
const item = (connected: boolean): LibraryItem => ({ kind: 'provider', key: KEY, label: 'anthropic', pending: [], connected })
const view = (items: LibraryItem[]): LibraryView => ({ version: 1, environment: { id: 'env', name: '' }, hub: null, hubs: [], items, trash: [], unreadable: [] })

const anthropic = (extra: Partial<ProviderSummary> = {}) => ({
  id: 'prv_anthropic',
  alias: 'anthropic',
  type: 'anthropic',
  endpoint: null,
  auth_method: 'api-key',
  active: false,
  enabled: true,
  model_count: 0,
  has_credential: false,
  ...extra,
}) as never as ProviderSummary

let restore: (() => void) | undefined
afterEach(() => {
  cleanup()
  restore?.()
  vi.restoreAllMocks()
  vi.mocked(toast.success).mockClear()
  useEnvironments.setState({ environments: [here], settingsEngine: null })
})

function mount(provider: ProviderSummary, props: Partial<Parameters<typeof ProviderDetails>[0]> = {}) {
  const bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  const onChanged = vi.fn()
  const onEdit = vi.fn()
  const onTest = vi.fn()
  render(
    <I18nProvider lang="es">
      <ProviderDetails provider={provider} onChanged={onChanged} onEdit={onEdit} onTest={onTest} {...props} />
    </I18nProvider>,
  )
  return { bridge, onChanged, onEdit, onTest }
}

it('offers to copy the key from the environment where it is connected', async () => {
  useEnvironments.setState({ environments: [here, saturno] })
  vi.spyOn(engineApi, 'libraryView').mockImplementation(async (engine) => view([item(engine === 'srv')]))
  const { bridge, onChanged, onTest } = mount(anthropic(), {
    test: { connected: false, detail: 'anthropic has no API key in this environment', models: 0, ms: 3 },
  })

  const notice = await screen.findByTestId('provider-missing-key')
  expect(screen.getByText('Sin clave en este entorno')).toBeTruthy()
  // El texto en inglés del Engine no se repite debajo: el aviso ya lo dice.
  expect(screen.queryByText(/no API key/)).toBeNull()
  const copy = await screen.findByRole('button', { name: 'Copiar desde Saturno' })
  expect(notice.textContent).toContain('Cópiala sellada desde Saturno')

  await userEvent.setup().click(copy)
  await waitFor(() => expect(bridge.secretCopies).toEqual([{ from: 'srv', to: 'local', kind: 'provider', key: KEY }]))
  expect(toast.success).toHaveBeenCalledWith('anthropic ya está conectado en este equipo.')
  // La lista se refresca y se vuelve a probar: la prueba de antes ya no vale.
  expect(onChanged).toHaveBeenCalled()
  expect(onTest).toHaveBeenCalled()
})

it('with nowhere to copy from, it asks to type the key', async () => {
  vi.spyOn(engineApi, 'libraryView').mockResolvedValue(view([item(false)]))
  const { onEdit } = mount(anthropic())
  const notice = await screen.findByTestId('provider-missing-key')
  expect(notice.textContent).toContain('No tiene su clave en este entorno')
  expect(screen.queryByTestId('provider-copy-key')).toBeNull()
  await userEvent.setup().click(screen.getByRole('button', { name: 'Escribir la clave' }))
  expect(onEdit).toHaveBeenCalled()
})

it('a provider with its key, or without one to have, shows no notice', async () => {
  const spy = vi.spyOn(engineApi, 'libraryView').mockResolvedValue(view([]))
  mount(anthropic({ has_credential: true }))
  expect(screen.getByText('Credencial guardada')).toBeTruthy()
  cleanup()
  mount(anthropic({ auth_method: 'none', has_credential: false }))
  expect(screen.queryByTestId('provider-missing-key')).toBeNull()
  expect(spy).not.toHaveBeenCalled()
})

it('a turn that failed for a missing key says so and opens the provider', () => {
  const cause = turnFailure({ provider_error_code: 'AUTH', credential: 'missing', provider_alias: 'anthropic', provider_id: 'prv_anthropic' }, 'PROVIDER_MODEL_FAILURE')
  expect(cause?.kind).toBe('key')
  expect(cause?.providerAlias).toBe('anthropic')
  expect(failureTab('key')).toBe('summary')
  // Un 401 de verdad sigue siendo «auth».
  expect(turnFailure({ provider_error_code: 'AUTH', http_status: 401 })?.kind).toBe('auth')
})
