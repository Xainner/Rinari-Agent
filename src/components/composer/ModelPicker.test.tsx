// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { I18nProvider } from '../../i18n'
import ModelPicker, { refreshSummary } from './ModelPicker'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))

afterEach(() => { cleanup(); vi.clearAllMocks() })

const models = [
  { id: 'm1', alias: 'glm', provider: 'opencode-go', provider_id: 'p', provider_model_id: 'glm-5.3', saved: true },
] as never

function picker(onRefreshModels?: () => Promise<never>) {
  render(
    <I18nProvider lang="es">
      <ModelPicker models={models} activeAlias="glm" onUseModel={vi.fn()} onDiscoverModels={vi.fn()} onOpenProviders={vi.fn()} onRefreshModels={onRefreshModels} />
    </I18nProvider>,
  )
}

it('offers the refresh right before managing models and never runs two at once', async () => {
  let finish: (value: unknown) => void = () => {}
  const onRefreshModels = vi.fn(() => new Promise<never>((resolve) => { finish = resolve as never }))
  picker(onRefreshModels)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'glm' }))
  const refresh = screen.getByRole('button', { name: 'Actualizar modelos' })
  const manage = screen.getByRole('button', { name: 'Administrar modelos' })
  expect(refresh.compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  await user.click(refresh)
  const busy = screen.getByRole('button', { name: 'Actualizando modelos…' }) as HTMLButtonElement
  expect(busy.disabled).toBe(true)
  await user.click(busy)
  expect(onRefreshModels).toHaveBeenCalledOnce()

  finish({ providers: { 'opencode-go': { saved: 2, still_available: 1, marked_unavailable: 0, discovered: 2, added: ['kimi-k3'], error: null }, chatgpt: { saved: 0, still_available: 0, marked_unavailable: 0, discovered: 0, added: [], error: 'Connect this subscription first.' } } })
  await waitFor(() => expect(toast).toHaveBeenCalledWith('Modelos actualizados', expect.objectContaining({
    description: 'Nuevos: kimi-k3 · No se pudo leer: chatgpt: Connect this subscription first.',
  })))
  // The list stays open to show the refreshed models.
  expect(screen.getByRole('button', { name: 'Actualizar modelos' })).toBeTruthy()
})

it('reports a refresh that failed as an error', async () => {
  picker(vi.fn(() => Promise.reject(new Error('engine offline'))))
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'glm' }))
  await user.click(screen.getByRole('button', { name: 'Actualizar modelos' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^No se pudieron actualizar los modelos: .*engine offline/), expect.anything()))
})

it('is not offered without a refresh command', async () => {
  picker()
  await userEvent.setup().click(screen.getByRole('button', { name: 'glm' }))
  expect(screen.queryByRole('button', { name: 'Actualizar modelos' })).toBeNull()
})

it('summarizes added aliases and failing providers, and tolerates older Engines', () => {
  expect(refreshSummary({ providers: {
    a: { saved: 1, still_available: 1, marked_unavailable: 0, discovered: 1, error: null },
    b: { saved: 0, still_available: 0, marked_unavailable: 0, discovered: 3, added: ['x', 'y'], error: null },
  } })).toEqual({ added: ['x', 'y'], failed: [] })
})

it('puts a provider\'s free models in their own group, named in each language (#13)', async () => {
  const mixed = [
    { id: 'm1', alias: 'glm', provider: 'opencode-go', provider_id: 'p', provider_model_id: 'glm-5.3', saved: true, capabilities: { pricing: 'paid' } },
    { id: 'm2', alias: 'longcat', provider: 'opencode-go', provider_id: 'p', provider_model_id: 'longcat-2.5-preview-free', saved: true, capabilities: { pricing: 'free' } },
  ] as never
  for (const [lang, header] of [['es', 'opencode-go (gratis)'], ['en', 'opencode-go (free)']] as const) {
    render(
      <I18nProvider lang={lang}>
        <ModelPicker models={mixed} activeAlias="glm" onUseModel={vi.fn()} onDiscoverModels={vi.fn()} onOpenProviders={vi.fn()} />
      </I18nProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'glm' }))
    const free = screen.getByRole('region', { name: header })
    expect(free.textContent).toContain('longcat')
    expect(free.textContent).not.toContain('glm-5.3')
    expect(screen.getByRole('region', { name: 'opencode-go' }).textContent).toContain('glm-5.3')
    cleanup()
  }
})

const accounts = [
  { id: 'p1', alias: 'openai', product_id: 'openai', product_name: 'OpenAI' },
  { id: 'p2', alias: 'openai-work', product_id: 'openai', product_name: 'OpenAI' },
  { id: 'p3', alias: 'opencode-go', product_id: 'opencode-go', product_name: 'OpenCode Go' },
  { id: 'p4', alias: 'Lab', product_id: 'custom', product_name: 'Custom endpoint' },
] as never
const fromEach = [
  { id: 'm1', alias: 'gpt-6', provider: 'openai', provider_id: 'p1', provider_model_id: 'gpt-6', saved: true },
  { id: 'm2', alias: 'gpt-6', provider: 'openai-work', provider_id: 'p2', provider_model_id: 'gpt-6', saved: true },
  { id: 'm3', alias: 'longcat', provider: 'opencode-go', provider_id: 'p3', provider_model_id: 'longcat-free', saved: true, capabilities: { pricing: 'free' } },
  { id: 'm4', alias: 'local', provider: 'Lab', provider_id: 'p4', provider_model_id: 'local-1', saved: true },
] as never

it('names each group as its provider, and tells two accounts of the same one apart', async () => {
  render(
    <I18nProvider lang="es">
      <ModelPicker models={fromEach} providers={accounts} activeAlias="local" onUseModel={vi.fn()} onDiscoverModels={vi.fn()} onOpenProviders={vi.fn()} />
    </I18nProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'local' }))
  expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['OpenAI', 'OpenAI · work', 'OpenCode Go (gratis)', 'Lab'])
  expect(screen.getAllByRole('region').map((group) => group.getAttribute('aria-label'))).toEqual(['OpenAI', 'OpenAI · work', 'OpenCode Go (gratis)', 'Lab'])
  // The alias stays under each model: it is what a command takes.
  expect(screen.getByRole('region', { name: 'OpenAI · work' }).textContent).toContain('openai-work · gpt-6')
})

it('finds the models of a provider by the name it shows', async () => {
  render(
    <I18nProvider lang="es">
      <ModelPicker models={fromEach} providers={accounts} activeAlias="local" onUseModel={vi.fn()} onDiscoverModels={vi.fn()} onOpenProviders={vi.fn()} />
    </I18nProvider>,
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'local' }))
  await user.type(screen.getByPlaceholderText('Buscar modelos…'), 'opencode go')
  expect(screen.getAllByRole('region').map((group) => group.getAttribute('aria-label'))).toEqual(['OpenCode Go (gratis)'])
})

it('lists a model Rinari cannot speak to yet, without letting it be chosen (#94)', async () => {
  const onUseModel = vi.fn()
  const mixed = [
    { id: 'm1', alias: 'glm', provider: 'opencode-go', provider_id: 'p', provider_model_id: 'glm-5.3', saved: true, capabilities: {} },
    { id: 'm2', alias: 'exotic', provider: 'opencode-go', provider_id: 'p', provider_model_id: 'exotic-1', saved: true, capabilities: { route_supported: false } },
  ] as never
  render(
    <I18nProvider lang="es">
      <ModelPicker models={mixed} activeAlias="glm" onUseModel={onUseModel} onDiscoverModels={vi.fn()} onOpenProviders={vi.fn()} />
    </I18nProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'glm' }))
  const exotic = screen.getByRole('button', { name: /exotic/ }) as HTMLButtonElement
  expect(exotic.disabled).toBe(true)
  expect(exotic.textContent).toContain('No compatible todavía')
})

it('a model that left its list is not offered, and the chosen one stays where it is, marked', async () => {
  const gone = (id: string) => ({ id, alias: id, provider: 'opencode-go', provider_id: 'p', provider_model_id: id, selectable: false, selection: { reason: 'unlisted', verified: false, actions: ['test'], uses: { chat: null } } })
  render(
    <I18nProvider lang="es">
      <ModelPicker models={[gone('old'), gone('older'), ...(models as never[])] as never} activeAlias="old" onUseModel={vi.fn()} onDiscoverModels={vi.fn()} onOpenProviders={vi.fn()} />
    </I18nProvider>,
  )
  const trigger = screen.getByRole('button', { name: /old/ })
  expect(screen.getByRole('img', { name: 'Ya no está en la lista de su proveedor' })).toBeTruthy()
  await userEvent.setup().click(trigger)
  expect(screen.getByText('Ya no está en la lista')).toBeTruthy()
  expect(screen.queryByText('older')).toBeNull()
})
