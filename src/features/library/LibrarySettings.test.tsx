// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge } from '../../platform/testBridge'
import { engineApi, type LibraryItem, type LibraryView } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import LibrarySettings from './LibrarySettings'
import { ago, summarize } from './library'

const listeners = vi.hoisted(() => [] as Array<(event: { event: string }) => void>)
vi.mock('../../services/engine', () => ({
  commandMessage: (err: unknown) => (err instanceof Error ? err.message : String(err)),
  isCommandError: (value: unknown) => typeof value === 'object' && value !== null && typeof (value as { code?: unknown }).code === 'string',
  onEngineEvent: (callback: (event: { event: string }) => void) => {
    listeners.push(callback)
    return Promise.resolve(() => undefined)
  },
  engineApi: {
    libraryView: vi.fn(),
    libraryConflictResolve: vi.fn(),
    libraryTrashRestore: vi.fn(),
    instructionsGlobalGet: vi.fn(),
    instructionsGlobalSet: vi.fn(),
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const CAP = { library_sync_v1: true }
const here: EnvironmentView = { engine: 'local', name: null, machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: CAP }
const server: EnvironmentView = { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', capabilities: CAP }
const old: EnvironmentView = { ...server, engine: 'old', name: 'Viejo', environmentId: 'env_old', capabilities: {} }

function item(kind: string, key: string, extra: Partial<LibraryItem> = {}): LibraryItem {
  return { kind, key, label: key, pending: [], ...extra }
}

function view(partial: Partial<LibraryView> = {}): LibraryView {
  return { version: 1, environment: { id: 'env_pc', name: '' }, hub: null, hubs: [], items: [], trash: [], unreadable: [], ...partial }
}

function renderPage() {
  return render(<I18nProvider lang="es"><LibrarySettings /></I18nProvider>)
}

beforeEach(() => {
  listeners.length = 0
  vi.mocked(engineApi.instructionsGlobalGet).mockResolvedValue({ content: 'Responde en español.\n', path: 'RINARI.md' })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useEnvironments.setState({ environments: [here], settingsEngine: null })
})

describe('Tu biblioteca', () => {
  it('without a server it says the library lives only here and leads to Entornos', async () => {
    useEnvironments.setState({ environments: [here] })
    vi.mocked(engineApi.libraryView).mockResolvedValue(view({ items: [item('skill', 'cut-video')] }))
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByTestId('library-empty')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Ir a Entornos' }))
    expect(useUIStore.getState().settingsSection).toBe('servers')
  })

  it('shows when each server synced, what is pending and what follows you', async () => {
    useEnvironments.setState({ environments: [here, server, old] })
    const synced = new Date(Date.now() - 5 * 60_000).toISOString()
    vi.mocked(engineApi.libraryView).mockImplementation(async (engine) =>
      engine === 'local'
        ? view({
            hubs: [{ id: 'env_srv', name: 'srv', synced_at: synced, pending: 2 }],
            items: [
              item('soul', 'juno', { label: 'Juno' }),
              item('skill', 'deploy'),
              item('skill', 'cut-video'),
              item('memory', 'm1', { label: 'gustos' }),
              item('memory', 'm2', { label: 'trabajo' }),
              item('skill_state', 'deploy'),
              item('memory_forget', 'h1'),
              item('preference', 'permissions.profile'),
              item('active_soul', 'active_soul', { label: 'juno' }),
            ],
          })
        : view({ environment: { id: 'env_srv', name: 'srv' }, hub: { revision: 9, peers: 1 } }),
    )
    renderPage()
    const hub = await screen.findByTestId('library-hub')
    expect(within(hub).getByText('Servidor')).toBeTruthy()
    expect(within(hub).getByTestId('library-synced').textContent).toBe('Sincronizado hace 5 minutos')
    expect(within(hub).getByTestId('library-pending').textContent).toBe('2 cambios por enviar')
    // Only environments that can sync are asked; this computer first.
    expect(vi.mocked(engineApi.libraryView).mock.calls.map(([engine]) => engine)).toEqual(['local', 'srv'])
    const kinds = screen.getByTestId('library-kinds')
    const rows = [...kinds.querySelectorAll('li')].map((row) => [row.getAttribute('data-kind'), row.querySelector('.library-count')?.textContent, row.querySelector('.library-names')?.textContent])
    // Internals (skill_state, memory_forget) are not counted; settings go together.
    expect(rows).toEqual([
      ['soul', '1', 'Juno'],
      ['skill', '2', 'cut-video · deploy'],
      ['memory', '2', ''],
      ['settings', '2', ''],
    ])
    expect(screen.queryByTestId('library-conflicts')).toBeNull()
    expect(screen.queryByTestId('library-trash')).toBeNull()
  })

  it('a skill changed in two places offers the original, the copy or both', async () => {
    useEnvironments.setState({ environments: [here, server] })
    vi.mocked(engineApi.libraryView).mockResolvedValue(
      view({
        hubs: [{ id: 'env_srv', name: 'srv', synced_at: null, pending: 0 }],
        items: [item('skill', 'cut-video'), item('skill', 'cut-video-pc-de-casa', { conflict: { of: 'cut-video', from: 'PC de casa' } })],
      }),
    )
    vi.mocked(engineApi.libraryConflictResolve).mockResolvedValue({ kept: ['cut-video', 'cut-video-pc-de-casa'] })
    const user = userEvent.setup()
    renderPage()
    const conflict = await screen.findByTestId('library-conflict')
    expect(conflict.textContent).toContain('cut-video: hay una copia que viene de PC de casa')
    expect(screen.getAllByTestId('library-synced')[0].textContent).toBe('Aún no se ha sincronizado')
    expect(within(conflict).getByRole('button', { name: 'Quedarme con la de PC de casa' })).toBeTruthy()
    await user.click(within(conflict).getByRole('button', { name: 'Quedarme con las dos' }))
    expect(engineApi.libraryConflictResolve).toHaveBeenCalledWith('local', 'cut-video-pc-de-casa', 'both')
  })

  it('says what still needs connecting in each environment and takes you there', async () => {
    useEnvironments.setState({ environments: [here, server] })
    vi.mocked(engineApi.libraryView).mockImplementation(async (engine) =>
      engine === 'local'
        ? view({ hubs: [{ id: 'env_srv', name: 'srv', synced_at: null, pending: 0 }], items: [item('provider', 'acct:openai', { label: 'openai', connected: true })] })
        : view({
            items: [
              item('provider', 'acct:openai', { label: 'openai', connected: false }),
              item('mcp_remote', 'notion', { needs_secret: true }),
              item('mcp_remote', 'linear', { needs_secret: false }),
            ],
          }),
    )
    const user = userEvent.setup()
    renderPage()
    await waitFor(() => expect(screen.getAllByTestId('library-missing')).toHaveLength(2))
    const [provider, connector] = screen.getAllByTestId('library-missing')
    expect(provider.textContent).toContain('openai · en Servidor')
    expect(connector.textContent).toContain('notion · en Servidor')
    // Sin `secret_copy_v1` en los dos lados no se ofrece copiar.
    expect(screen.queryByTestId('library-copy-key')).toBeNull()
    await user.click(within(connector).getByRole('button', { name: 'Conectar' }))
    expect(useEnvironments.getState().settingsEngine).toBe('srv')
    expect(useUIStore.getState().settingsSection).toBe('mcp')
  })

  it('copies a key sealed from the environment where it is connected', async () => {
    const COPY = { library_sync_v1: true, secret_copy_v1: true }
    useEnvironments.setState({ environments: [{ ...here, capabilities: COPY }, { ...server, capabilities: COPY }] })
    vi.mocked(engineApi.libraryView).mockImplementation(async (engine) =>
      engine === 'local'
        ? view({
            hubs: [{ id: 'env_srv', name: 'srv', synced_at: null, pending: 0 }],
            items: [item('provider', 'acct:openai', { label: 'openai', connected: true }), item('mcp_remote', 'notion', { needs_secret: false })],
          })
        : view({
            items: [
              item('provider', 'acct:openai', { label: 'openai', connected: false }),
              item('mcp_remote', 'notion', { needs_secret: true }),
              item('mcp_remote', 'linear', { needs_secret: true }),
            ],
          }),
    )
    const bridge = createTestBridge()
    const restore = setPlatformForTests(bridge)
    try {
      const user = userEvent.setup()
      renderPage()
      await waitFor(() => expect(screen.getAllByTestId('library-missing')).toHaveLength(3))
      const [provider, notion, linear] = screen.getAllByTestId('library-missing')
      // Lo que nadie tiene conectado solo se puede escribir.
      expect(within(linear).queryByTestId('library-copy-key')).toBeNull()
      expect(within(linear).getByRole('button', { name: 'Conectar' })).toBeTruthy()
      expect(within(provider).getByRole('button', { name: 'Escribirla allí' })).toBeTruthy()

      await user.click(within(provider).getByRole('button', { name: 'Copiar desde este equipo' }))
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('openai ya está conectado en Servidor.'))
      expect(bridge.secretCopies).toEqual([{ from: 'local', to: 'srv', kind: 'provider', key: 'acct:openai' }])

      bridge.nextSecretCopy = { code: 'NOT_FOUND', message: 'That connector has not arrived here yet: wait for the library.' }
      await user.click(within(notion).getByRole('button', { name: 'Copiar desde este equipo' }))
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith('Todavía no llegó a ese entorno. Espera a que la biblioteca se sincronice y vuelve a intentar.'),
      )
      expect(bridge.secretCopies.at(-1)).toEqual({ from: 'local', to: 'srv', kind: 'mcp_remote', key: 'notion' })
    } finally {
      restore()
    }
  })

  it('a removed skill can come back from the trash of its environment', async () => {
    useEnvironments.setState({ environments: [here, server] })
    const deleted = Math.floor(Date.now() / 1000) - 3 * 86_400
    vi.mocked(engineApi.libraryView).mockImplementation(async (engine) =>
      engine === 'local'
        ? view({ hubs: [{ id: 'env_srv', name: 'srv', synced_at: null, pending: 0 }], trash: [{ id: `deploy~${deleted}`, name: 'deploy', deleted_at: deleted }] })
        : view(),
    )
    vi.mocked(engineApi.libraryTrashRestore).mockResolvedValue({ restored: 'deploy' })
    const user = userEvent.setup()
    renderPage()
    const row = await screen.findByTestId('library-trash-item')
    expect(row.textContent).toContain('Quitada hace 3 días')
    expect(row.textContent).toContain('en este equipo')
    await user.click(within(row).getByRole('button', { name: /Restaurar/ }))
    expect(engineApi.libraryTrashRestore).toHaveBeenCalledWith('local', `deploy~${deleted}`)
  })

  it('a skill too big to sync says so and where it is', async () => {
    useEnvironments.setState({ environments: [here] })
    vi.mocked(engineApi.libraryView).mockResolvedValue(
      view({ items: [item('skill', 'video-models', { too_big: true, size: 24.5 * 1024 * 1024 })] }),
    )
    renderPage()
    expect((await screen.findByTestId('library-too-big')).textContent).toBe(
      'video-models pesa 24,5 MB: es demasiado grande para sincronizar. Está en este equipo.',
    )
  })

  it('edits the instructions for everything, and an empty text removes them', async () => {
    useEnvironments.setState({ environments: [here] })
    vi.mocked(engineApi.libraryView).mockResolvedValue(view())
    vi.mocked(engineApi.instructionsGlobalSet).mockImplementation(async (_engine, content) => ({ content: content ? `${content.trim()}\n` : null, path: 'RINARI.md' }))
    const user = userEvent.setup()
    renderPage()
    const editor = (await screen.findByTestId('library-instructions')) as HTMLTextAreaElement
    await waitFor(() => expect(editor.value).toBe('Responde en español.\n'))
    const save = screen.getByTestId('library-instructions-save') as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await user.clear(editor)
    await user.type(editor, 'Explica antes de cambiar.')
    expect(save.disabled).toBe(false)
    await user.click(save)
    expect(engineApi.instructionsGlobalSet).toHaveBeenCalledWith('local', 'Explica antes de cambiar.')
    await waitFor(() => expect(save.disabled).toBe(true))
    await user.clear(editor)
    await user.click(save)
    expect(engineApi.instructionsGlobalSet).toHaveBeenLastCalledWith('local', null)
  })

  it('reads again when a cycle brings something', async () => {
    useEnvironments.setState({ environments: [here] })
    vi.mocked(engineApi.libraryView).mockResolvedValue(view())
    renderPage()
    await waitFor(() => expect(engineApi.libraryView).toHaveBeenCalledTimes(1))
    for (const listener of listeners) listener({ event: 'library.synced' })
    await waitFor(() => expect(engineApi.libraryView).toHaveBeenCalledTimes(2), { timeout: 2000 })
  })

  it('an environment that cannot sync says it needs updating', async () => {
    useEnvironments.setState({ environments: [{ ...here, capabilities: {} }] })
    renderPage()
    expect((await screen.findByTestId('library-unsupported')).textContent).toContain('no sincroniza tu biblioteca')
    expect(engineApi.libraryView).not.toHaveBeenCalled()
  })

  it('a failed read offers to try again', async () => {
    useEnvironments.setState({ environments: [here] })
    vi.mocked(engineApi.libraryView).mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(view())
    const user = userEvent.setup()
    renderPage()
    expect((await screen.findByRole('alert')).textContent).toContain('No se pudo leer tu biblioteca: timeout')
    await user.click(screen.getByRole('button', { name: /Reintentar/ }))
    expect(await screen.findByTestId('library-empty')).toBeTruthy()
  })
})

describe('library helpers', () => {
  it('counts only what is shown, in order', () => {
    expect(summarize([item('profile', 'p'), item('soul', 's'), item('soul_intensity', 'i')]).map((entry) => entry.kind)).toEqual(['soul', 'profile', 'settings'])
  })

  it('says how long ago in minutes, hours or days', () => {
    const now = Date.parse('2026-12-07T12:00:00Z')
    expect(ago(now - 4 * 60_000, 'es', now)).toBe('hace 4 minutos')
    expect(ago(now - 90 * 60_000, 'es', now)).toBe('hace 2 horas')
    expect(ago(now - 3 * 86_400_000, 'en', now)).toBe('3 days ago')
    // A clock a little ahead never says «in 1 minute».
    expect(ago(now + 120_000, 'en', now)).toBe(ago(now, 'en', now))
  })
})
