// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { platform, setPlatformForTests } from '../../platform'
import { createTestBridge } from '../../platform/testBridge'
import { engineForCall, resetEnvironmentsForTests } from '../../platform/environments'
import { engineApi, type ContinueCheck, type SessionSummary } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import ChatHeader from '../../components/app-shell/ChatHeader'
import PresenceHome from '../presence/PresenceHome'
import ContinueElsewhereDialog, { useContinueElsewhere } from './ContinueElsewhereDialog'
import { offerProviderKey } from './providerKey'
import { canContinue, continueIn, continueTargets, engineOfLink, movePresence, packageTooBig, uploadLimitFor } from './continueElsewhere'

let restore: (() => void) | undefined

const CONTINUE = { session_continue_v1: true, presence_v1: true }
const pc: EnvironmentView = { engine: 'local', name: 'PC de casa', machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: CONTINUE }
const server: EnvironmentView = { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', server: 'https://srv.example.test', capabilities: CONTINUE }
const old: EnvironmentView = { engine: 'old', name: 'Viejo', machineName: 'old', kind: 'remote', state: 'ready', environmentId: 'env_old', capabilities: {} }
const away: EnvironmentView = { ...server, engine: 'away', name: 'Portátil', environmentId: 'env_away', state: 'stopped' }

function session(id: string, extra: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    kind: 'CHAT',
    title: 'Informe trimestral',
    mode: 'build',
    state: 'active',
    updated_at: '2026-12-07T00:00:00Z',
    project_id: null,
    project_root: null,
    current_cwd: null,
    git_branch: null,
    last_active_at: '2026-12-07T00:00:00Z',
    provider_id: 'p',
    model_id: 'm',
    permission_profile: 'workspace',
    effective_permission_profile: 'workspace',
    ...extra,
  } as SessionSummary
}

const check: ContinueCheck = {
  session_id: 'ses_pc',
  title: 'Informe trimestral',
  presence: false,
  turn_running: false,
  blocked: '',
  travels: { messages: 12, files: 1, bytes: 2_100_000, compacted: true, checklist: true, mode: 'plan', permission_profile: 'workspace' },
  stays: { grants: 2, children: 0, schedules: 1 },
  goal: { objective: 'Entregar el resumen', state: 'pursuing' },
  project: null,
  model: { type: 'openai', endpoint: 'https://api.example.test', account_hint: 'owner', provider: 'p', model: 'deepseek-4.1-flash', label: 'flash' },
}

const KEY = 'acct:openai|api.example.test|owner'
const CAN_COPY = { ...CONTINUE, library_sync_v1: true, secret_copy_v1: true }

/** Her provider is defined in both, connected only here (keys do not travel). */
function keyOnlyHere() {
  useEnvironments.setState({ environments: [{ ...pc, capabilities: CAN_COPY }, { ...server, capabilities: CAN_COPY }] })
  vi.spyOn(engineApi, 'libraryView').mockImplementation(async (engine) => ({
    version: 1,
    environment: { id: `env_${engine}`, name: engine },
    hub: null,
    hubs: [],
    items: [{ kind: 'provider', key: KEY, label: 'opencode-go', pending: [], connected: engine === 'local' }],
    trash: [],
    unreadable: [],
  }) as never)
}

beforeEach(() => {
  resetEnvironmentsForTests()
  useEnvironments.setState({ environments: [pc, server, old, away], settingsEngine: null, draftEngine: null, defaultEngine: 'local' })
  restore = setPlatformForTests(createTestBridge())
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  restore?.()
  useContinueElsewhere.getState().close()
  resetEnvironmentsForTests()
  localStorage.clear()
})

describe('continue in another environment (E6b)', () => {
  it('offers only connected environments that know how, never the one it is in', () => {
    expect(continueTargets([pc, server, old, away], 'local').map((item) => item.engine)).toEqual(['srv'])
    expect(continueTargets([pc, server], 'srv').map((item) => item.engine)).toEqual(['local'])
    // An Engine that cannot export offers nowhere.
    expect(continueTargets([pc, server, old], 'old')).toEqual([])
    expect(engineOfLink([pc, server], { environment: { id: 'env_srv', name: 'Servidor' }, session_id: 'x' })).toBe('srv')
    expect(engineOfLink([pc, away], { environment: { id: 'env_away', name: 'Portátil' }, session_id: 'x' })).toBeNull()
  })

  it('exports here, brings the package, imports there and links the one that stays', async () => {
    const order: string[] = []
    vi.spyOn(engineApi, 'sessionExport').mockImplementation(async (id) => {
      order.push(`export:${id}`)
      return { check, package: { export_id: 'exp_1', uri: 'artifact://ses_pc/exports/exp_1.zip', path: 'C:/pc/exp_1.zip', size: 10, sha256: 'x' } }
    })
    const imported = vi.spyOn(engineApi, 'sessionImport').mockImplementation(async (engine, path) => {
      order.push(`import:${engine}:${path}`)
      return { session: session('ses_srv'), created: true, model: { kept: true }, project: null }
    })
    const continued = vi.spyOn(engineApi, 'sessionContinued').mockImplementation(async (id) => {
      order.push(`continued:${id}`)
      return { session: session('ses_pc'), goal_paused: true }
    })
    const made = await continueIn('ses_pc', 'srv', 'Este equipo')
    expect(made).toMatchObject({ id: 'ses_srv', engine: 'srv' })
    // The package came through files.media (a server's is downloaded; here it is its own path).
    expect(order).toEqual(['export:ses_pc', 'import:srv:artifact://ses_pc/exports/exp_1.zip', 'continued:ses_pc'])
    expect(imported).toHaveBeenCalledTimes(1)
    // What reaches there is always a copy: the importer drops it once inside.
    expect(imported).toHaveBeenCalledWith('srv', 'artifact://ses_pc/exports/exp_1.zip', true)
    expect(continued).toHaveBeenCalledWith('ses_pc', { environment: { id: 'env_srv', name: 'Servidor' }, session_id: 'ses_srv' })
    // Its calls go to where it lives now.
    expect(engineForCall({ session_id: 'ses_srv' })).toBe('srv')
  })

  it('moves Presencia in the order of D22: adopted there before it is let go here', async () => {
    const order: string[] = []
    vi.spyOn(engineApi, 'presenceGet').mockResolvedValue({ presence: { enabled: true, session: session('ses_presence', { lineage_kind: 'presence' }) } } as never)
    vi.spyOn(engineApi, 'sessionExport').mockResolvedValue({ check, package: { export_id: 'exp_2', uri: 'artifact://ses_presence/exports/exp_2.zip', path: 'p', size: 1, sha256: 'x' } })
    vi.spyOn(engineApi, 'sessionImport').mockImplementation(async () => {
      order.push('import')
      return { session: session('ses_new'), created: true, model: { kept: true }, project: null }
    })
    vi.spyOn(engineApi, 'presenceAdopt').mockImplementation(async (engine, id, language) => {
      order.push(`adopt:${engine}:${id}:${language}`)
      return { presence: { enabled: true, session: session('ses_new', { lineage_kind: 'presence' }) }, previous: null } as never
    })
    vi.spyOn(engineApi, 'presenceRelease').mockImplementation(async (engine) => {
      order.push(`release:${engine}`)
      return { presence: { enabled: false, session: null }, released: session('ses_presence') } as never
    })
    vi.spyOn(engineApi, 'sessionContinued').mockImplementation(async (id) => {
      order.push(`continued:${id}`)
      return { session: session(id), goal_paused: false }
    })
    const moved = await movePresence('local', 'srv', 'es', 'Este equipo')
    expect(moved).toMatchObject({ id: 'ses_new', engine: 'srv' })
    expect(order).toEqual(['import', 'adopt:srv:ses_new:es', 'release:local', 'continued:ses_presence'])
  })

  it('moving her checks the key of her model there before she starts', async () => {
    const order: string[] = []
    vi.spyOn(engineApi, 'presenceGet').mockResolvedValue({ presence: { enabled: true, session: session('ses_presence', { lineage_kind: 'presence' }) } } as never)
    vi.spyOn(engineApi, 'sessionExport').mockResolvedValue({ check, package: { export_id: 'exp_3', uri: 'artifact://ses_presence/exports/exp_3.zip', path: 'p', size: 1, sha256: 'x' } })
    vi.spyOn(engineApi, 'sessionExportCheck').mockResolvedValue({ check: { ...check, presence: true, model: { ...check.model!, library_key: KEY } } })
    vi.spyOn(engineApi, 'sessionImport').mockResolvedValue({ session: session('ses_new'), created: true, model: { kept: true }, project: null })
    vi.spyOn(engineApi, 'presenceAdopt').mockImplementation(async (engine) => {
      order.push(`adopt:${engine}`)
      return { presence: { enabled: true, session: session('ses_new', { lineage_kind: 'presence' }) }, previous: null } as never
    })
    vi.spyOn(engineApi, 'presenceRelease').mockResolvedValue({ presence: { enabled: false, session: null }, released: null } as never)
    vi.spyOn(engineApi, 'sessionContinued').mockResolvedValue({ session: session('ses_presence'), goal_paused: false })
    await movePresence('local', 'srv', 'es', 'Este equipo', async (key) => { order.push(`key:${key}`) })
    expect(order).toEqual([`key:${KEY}`, 'adopt:srv'])
  })

  it('offers to copy the key of her model when it is missing there, and copies it sealed', async () => {
    keyOnlyHere()
    const ask = vi.fn().mockResolvedValue(true)
    const t = ((key: string, values?: Record<string, unknown>) => `${key}${values?.provider ? `:${values.provider}` : ''}`) as never
    await offerProviderKey(KEY, 'srv', ask, t, 'Este equipo')
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'continue.keyAskTitle:opencode-go' }))
    expect((platform() as unknown as { secretCopies: unknown[] }).secretCopies).toEqual([{ from: 'local', to: 'srv', kind: 'provider', key: KEY }])
    // Connected there, another provider, or no key to look for: nothing is asked.
    ask.mockClear()
    await offerProviderKey(KEY, 'local', ask, t, 'Este equipo')
    await offerProviderKey('id:otro', 'srv', ask, t, 'Este equipo')
    await offerProviderKey(null, 'srv', ask, t, 'Este equipo')
    expect(ask).not.toHaveBeenCalled()
  })

  it('a retry after a failure between import and continued finishes without a second conversation', async () => {
    vi.spyOn(engineApi, 'sessionExport').mockResolvedValue({ check, package: { export_id: 'e', uri: 'artifact://ses_pc/exports/e.zip', path: 'p', size: 1, sha256: 'x' } })
    // The Engine there knows the same state: the second import is the one already made.
    vi.spyOn(engineApi, 'sessionImport')
      .mockResolvedValueOnce({ session: session('ses_srv'), created: true, model: { kept: true }, project: null })
      .mockResolvedValueOnce({ session: session('ses_srv'), created: false, model: { kept: true }, project: null })
    const continued = vi.spyOn(engineApi, 'sessionContinued')
      .mockRejectedValueOnce(new Error('the app fell over'))
      .mockResolvedValueOnce({ session: session('ses_pc'), goal_paused: true })
    await expect(continueIn('ses_pc', 'srv', 'Este equipo')).rejects.toThrow('fell over')
    const made = await continueIn('ses_pc', 'srv', 'Este equipo')
    expect(made.id).toBe('ses_srv')
    expect(continued).toHaveBeenLastCalledWith('ses_pc', { environment: { id: 'env_srv', name: 'Servidor' }, session_id: 'ses_srv' })
  })

  it('Presencia that failed between adopt and release finishes on retry', async () => {
    vi.spyOn(engineApi, 'presenceGet').mockResolvedValue({ presence: { enabled: true, session: session('ses_presence') } } as never)
    vi.spyOn(engineApi, 'sessionExport').mockResolvedValue({ check, package: { export_id: 'e', uri: 'artifact://ses_presence/exports/e.zip', path: 'p', size: 1, sha256: 'x' } })
    vi.spyOn(engineApi, 'sessionImport')
      .mockResolvedValueOnce({ session: session('ses_new'), created: true, model: { kept: true }, project: null })
      .mockResolvedValueOnce({ session: session('ses_new'), created: false, model: { kept: true }, project: null })
    const adopt = vi.spyOn(engineApi, 'presenceAdopt').mockResolvedValue({ presence: { enabled: true, session: session('ses_new') }, previous: null } as never)
    const release = vi.spyOn(engineApi, 'presenceRelease')
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ presence: { enabled: false, session: null }, released: session('ses_presence') } as never)
    const continued = vi.spyOn(engineApi, 'sessionContinued').mockResolvedValue({ session: session('ses_presence'), goal_paused: false })
    await expect(movePresence('local', 'srv', 'es', 'Este equipo')).rejects.toThrow('down')
    expect(continued).not.toHaveBeenCalled()
    const moved = await movePresence('local', 'srv', 'es', 'Este equipo')
    expect(moved.id).toBe('ses_new')
    expect(adopt).toHaveBeenCalledTimes(2)
    expect(adopt).toHaveBeenLastCalledWith('srv', 'ses_new', 'es')
    expect(release).toHaveBeenCalledTimes(2)
    expect(continued).toHaveBeenCalledTimes(1)
  })

  it('Agency and errand conversations stay where they are', () => {
    expect(canContinue(session('a'))).toBe(true)
    expect(canContinue(session('b', { agent_id: 'agt_1' }))).toBe(false)
    expect(canContinue(session('c', { lineage_kind: 'errand' }))).toBe(false)
  })

  it('knows the upload limit of the Gateway on the way, for a server and for a PC behind it', () => {
    const view = { pcs: [{ id: 'pc2', remote: 'srv', environment_id: 'env_pc2', name: 'Portátil', state: 'online' as const, engine_version: null, last_seen: null }], upload_limits: { srv: 1000 } }
    expect(uploadLimitFor(view, 'srv')).toBe(1000)
    expect(uploadLimitFor(view, 'pc2')).toBe(1000)
    expect(uploadLimitFor(view, 'local')).toBeNull()
    expect(uploadLimitFor({ pcs: [] }, 'srv')).toBeNull()
    expect(packageTooBig(1500, [null, 1000])).toBe(1000)
    expect(packageTooBig(500, [null, 1000])).toBeNull()
    expect(packageTooBig(1500, [null, null])).toBeNull()
  })

  it('a failed adoption lets nothing go here', async () => {
    vi.spyOn(engineApi, 'presenceGet').mockResolvedValue({ presence: { enabled: true, session: session('ses_presence') } } as never)
    vi.spyOn(engineApi, 'sessionExport').mockResolvedValue({ check, package: { export_id: 'e', uri: 'artifact://ses_presence/exports/e.zip', path: 'p', size: 1, sha256: 'x' } })
    vi.spyOn(engineApi, 'sessionImport').mockResolvedValue({ session: session('ses_new'), created: true, model: { kept: true }, project: null })
    vi.spyOn(engineApi, 'presenceAdopt').mockRejectedValue(new Error('down'))
    const release = vi.spyOn(engineApi, 'presenceRelease')
    await expect(movePresence('local', 'srv', 'es', 'Este equipo')).rejects.toThrow('down')
    expect(release).not.toHaveBeenCalled()
  })
})

describe('the dialog', () => {
  it('says what travels, what stays and what to mind, and goes on there', async () => {
    vi.spyOn(engineApi, 'sessionExportCheck').mockResolvedValue({ check })
    vi.spyOn(engineApi, 'sessionImportCheck').mockResolvedValue({ project: null, model: { kept: false, reason: 'not_here', provider: 'q', model: 'qwen-local' } })
    vi.spyOn(engineApi, 'sessionExport').mockResolvedValue({ check, package: { export_id: 'e', uri: 'artifact://ses_pc/exports/e.zip', path: 'p', size: 1, sha256: 'x' } })
    vi.spyOn(engineApi, 'sessionImport').mockResolvedValue({ session: session('ses_srv'), created: true, model: { kept: false }, project: null })
    vi.spyOn(engineApi, 'sessionContinued').mockResolvedValue({ session: session('ses_pc'), goal_paused: true })
    const opened = vi.fn()
    render(<I18nProvider lang="es"><ContinueElsewhereDialog onOpened={opened} /></I18nProvider>)
    useContinueElsewhere.getState().open('ses_pc', 'local')
    await waitFor(() => expect(screen.getByTestId('continue-plan')).toBeTruthy())
    expect(screen.getByTestId('continue-travels').textContent).toBe('12 mensajes · 1 archivo (2.1 MB) · el resumen de lo compactado · la lista de pasos · el modo y los permisos')
    expect(screen.getByTestId('continue-stays').textContent).toBe('Se queda aquí: permisos ya concedidos (2), tareas programadas (1).')
    expect(screen.getByTestId('continue-goal').textContent).toContain('Entregar el resumen')
    expect(screen.getByTestId('continue-model').textContent).toBe('Allí no está deepseek-4.1-flash con la misma cuenta: sigue con qwen-local.')
    await userEvent.click(screen.getByTestId('continue-go'))
    await waitFor(() => expect(opened).toHaveBeenCalledWith(expect.objectContaining({ id: 'ses_srv', engine: 'srv' })))
    expect(useContinueElsewhere.getState().target).toBeNull()
  })

  it('its model is kept there but without its key: copied before it goes on', async () => {
    keyOnlyHere()
    vi.spyOn(engineApi, 'sessionExportCheck').mockResolvedValue({ check: { ...check, model: { ...check.model!, library_key: KEY } } })
    vi.spyOn(engineApi, 'sessionImportCheck').mockResolvedValue({ project: null, model: { kept: true, provider: 'p', model: 'deepseek-4.1-flash' } })
    render(<I18nProvider lang="es"><ContinueElsewhereDialog onOpened={vi.fn()} /></I18nProvider>)
    useContinueElsewhere.getState().open('ses_pc', 'local')
    const line = await screen.findByTestId('continue-key')
    expect(line.textContent).toContain('falta la clave de opencode-go')
    await userEvent.click(screen.getByTestId('continue-copy-key'))
    await waitFor(() => expect(screen.queryByTestId('continue-key')).toBeNull())
    expect((platform() as unknown as { secretCopies: unknown[] }).secretCopies).toEqual([{ from: 'local', to: 'srv', kind: 'provider', key: KEY }])
  })

  it('a running turn keeps it here and says why', async () => {
    vi.spyOn(engineApi, 'sessionExportCheck').mockResolvedValue({ check: { ...check, turn_running: true } })
    vi.spyOn(engineApi, 'sessionImportCheck').mockResolvedValue({ project: null, model: { kept: true } })
    render(<I18nProvider lang="es"><ContinueElsewhereDialog onOpened={vi.fn()} /></I18nProvider>)
    useContinueElsewhere.getState().open('ses_pc', 'local')
    await waitFor(() => expect(screen.getByTestId('continue-stopped').textContent).toContain('turno en curso'))
    expect((screen.getByTestId('continue-go') as HTMLButtonElement).disabled).toBe(true)
  })

  it('a repo there at another commit goes on in that project; changes not committed are said', async () => {
    vi.spyOn(engineApi, 'sessionExportCheck').mockResolvedValue({
      check: { ...check, goal: null, stays: { grants: 0, children: 0, schedules: 0 }, project: { root: 'C:/repo', name: 'repo', remote: 'git@github.com:o/repo.git', commit: 'abc', branch: 'main', dirty: true } },
    })
    vi.spyOn(engineApi, 'sessionImportCheck').mockResolvedValue({ project: { found: true, same_commit: false, root: '/srv/repo', commit: 'def4567890' }, model: { kept: true } })
    render(<I18nProvider lang="es"><ContinueElsewhereDialog onOpened={vi.fn()} /></I18nProvider>)
    useContinueElsewhere.getState().open('ses_pc', 'local')
    await waitFor(() => expect(screen.getByTestId('continue-project').textContent).toBe('El repo de repo está allí, pero en otro commit (def4567): sigue en ese proyecto.'))
    expect(screen.getByTestId('continue-dirty').textContent).toBe('Los cambios sin commit de aquí no viajan.')
    expect(screen.queryByTestId('continue-stays')).toBeNull()
    expect(screen.queryByTestId('continue-goal')).toBeNull()
    expect(screen.getByTestId('continue-model').textContent).toBe('Sigue con deepseek-4.1-flash.')
  })

  it('without the repo there it goes on as a chat', async () => {
    vi.spyOn(engineApi, 'sessionExportCheck').mockResolvedValue({
      check: { ...check, project: { root: 'C:/repo', name: 'repo', remote: 'git@github.com:o/repo.git', commit: 'abc', branch: 'main', dirty: false } },
    })
    vi.spyOn(engineApi, 'sessionImportCheck').mockResolvedValue({ project: { found: false, same_commit: false, root: null }, model: { kept: true } })
    render(<I18nProvider lang="es"><ContinueElsewhereDialog onOpened={vi.fn()} /></I18nProvider>)
    useContinueElsewhere.getState().open('ses_pc', 'local')
    await waitFor(() => expect(screen.getByTestId('continue-project').textContent).toContain('sigue como chat'))
    expect(screen.queryByTestId('continue-dirty')).toBeNull()
  })

  it('a package bigger than the server takes is said before anything moves', async () => {
    vi.spyOn(platform().engines, 'list').mockResolvedValue({ active: 'local', remotes: [], pcs: [], upload_limits: { srv: 1_000_000 } })
    vi.spyOn(engineApi, 'sessionExportCheck').mockResolvedValue({ check: { ...check, package_bytes: 2_500_000 } })
    vi.spyOn(engineApi, 'sessionImportCheck').mockResolvedValue({ project: null, model: { kept: true } })
    const exported = vi.spyOn(engineApi, 'sessionExport')
    render(<I18nProvider lang="es"><ContinueElsewhereDialog onOpened={vi.fn()} /></I18nProvider>)
    useContinueElsewhere.getState().open('ses_pc', 'local')
    await waitFor(() => expect(screen.getByTestId('continue-stopped').textContent).toBe('El paquete pesa 2.5 MB y el servidor acepta hasta 1.0 MB por subida.'))
    expect((screen.getByTestId('continue-go') as HTMLButtonElement).disabled).toBe(true)
    expect(exported).not.toHaveBeenCalled()
  })
})

describe('where it came from and where it went', () => {
  it('links both ways, and says when that environment is not connected', () => {
    const open = vi.fn()
    render(
      <I18nProvider lang="es">
        <ChatHeader title="Informe" sessionId="ses_srv" continued={{ from: { name: 'PC de casa', onOpen: open }, to: { name: 'Portátil', onOpen: null } }} />
      </I18nProvider>,
    )
    fireEvent.click(screen.getByTestId('chat-continued-from'))
    expect(open).toHaveBeenCalled()
    expect(screen.getByTestId('chat-continued-from').textContent).toBe('Viene de PC de casa')
    const to = screen.getByTestId('chat-continued-to')
    expect(to.tagName).toBe('SPAN')
    expect(to.getAttribute('title')).toBe('Portátil no está conectado ahora')
  })
})

describe('Presencia lives in one environment', () => {
  it('lives where she is on, and her calls go there', async () => {
    const get = vi.spyOn(engineApi, 'presenceGet').mockImplementation(async (engine) => ({
      presence: engine === 'srv' ? { enabled: true, session: session('ses_presence', { lineage_kind: 'presence' }) } : { enabled: false, session: null },
    }) as never)
    const set = vi.spyOn(engineApi, 'presenceSet').mockResolvedValue({ presence: { enabled: false, session: null } } as never)
    await usePresenceStore.getState().load(['local', 'srv'])
    expect(get).toHaveBeenCalledTimes(2)
    expect(usePresenceStore.getState()).toMatchObject({ engine: 'srv', enabled: true, sessionId: 'ses_presence' })
    expect(engineForCall({ session_id: 'ses_presence' })).toBe('srv')
    await usePresenceStore.getState().setEnabled(false)
    expect(set).toHaveBeenCalledWith(false, 'srv')
  })

  it('moving her asks first, and only with more than one environment that can have her', async () => {
    vi.spyOn(engineApi, 'presenceGet').mockResolvedValue({ presence: { enabled: true, session: session('ses_presence') } } as never)
    usePresenceStore.setState({ supported: true, loaded: true, enabled: true, engine: 'local', sessionId: 'ses_presence' })
    useEnvironments.setState({ environments: [pc] })
    const { rerender } = render(<I18nProvider lang="es"><PresenceHome /></I18nProvider>)
    expect(screen.queryByTestId('presence-home')).toBeNull()
    useEnvironments.setState({ environments: [pc, server] })
    rerender(<I18nProvider lang="es"><PresenceHome /></I18nProvider>)
    expect(screen.getByTestId('presence-home').textContent).toContain('La Presencia vive en')
    expect(screen.getByTestId('presence-home-select').textContent).toContain('PC de casa')
  })
})
