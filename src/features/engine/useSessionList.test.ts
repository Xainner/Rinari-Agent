// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useSessionList, type PrepareSessionResult } from './useSessionList'
import type { SessionSummary } from '../../services/engine'
import { useProjectExpansionStore } from '../../stores/projectExpansion'
import { useAgencyStore } from '../../stores/agency'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() },
}))

const { openSession, sessions, sessionHistory, sessionTimeline, sessionGet, createSession, projectList } = vi.hoisted(() => ({
  openSession: vi.fn(),
  sessions: vi.fn(),
  sessionHistory: vi.fn(),
  sessionTimeline: vi.fn(),
  sessionGet: vi.fn(),
  createSession: vi.fn(),
  projectList: vi.fn(),
}))

vi.mock('../../services/engine', async () => {
  const actual = await vi.importActual<typeof import('../../services/engine')>(
    '../../services/engine',
  )
  return {
    ...actual,
    engineApi: {
      openSession,
      sessions,
      // La lista unida pregunta a cada entorno; aquí solo hay este equipo.
      sessionsEverywhere: async (_engines: string[], limit: number) => {
        try {
          const result = await sessions(undefined, true, undefined, undefined, limit, 'local')
          return { sessions: result.sessions, complete: result.sessions.length < limit ? ['local'] : [], failed: [] }
        } catch (error) {
          return { sessions: [], complete: [], failed: [{ engine: 'local', error }] }
        }
      },
      sessionHistory,
      sessionGet,
      createSession,
      projectList,
      sessionTimeline,
    },
    commandMessage: (error: unknown) => String(error),
  }
})

function summary(id: string, state: SessionSummary['state'] = 'active'): SessionSummary {
  return {
    id,
    kind: 'CHAT',
    title: id,
    mode: 'build',
    state,
    updated_at: '2026-09-15T00:00:00.000Z',
    project_id: null,
    project_root: null,
    current_cwd: null,
    git_branch: null,
    last_active_at: '2026-09-15T00:00:00.000Z',
    provider_id: 'p',
    model_id: 'm',
    permission_profile: 'workspace',
    effective_permission_profile: 'workspace',
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function setup() {
  localStorage.clear()
  useProjectExpansionStore.setState({ choices: { actual: false, other: false }, query: 'hidden' })
  createSession.mockReset()
  projectList.mockReset()
  openSession.mockReset()
  sessions.mockReset()
  sessionHistory.mockReset()
  sessionHistory.mockResolvedValue({ session_id: '', messages: [], total: 0, has_more: false })
  sessionTimeline.mockReset()
  sessionTimeline.mockResolvedValue({ turns: [], has_more: false })
  return renderHook(
    ({ generation }) => useSessionList({ dispatch: vi.fn(), engineReady: false, timelineEnabled: false, engineGeneration: generation }),
    { initialProps: { generation: 1 } },
  )
}

describe('useSessionList session visibility', () => {
  it.each([true, false])('reveals confirmed membership with activate=%s', async (activate) => {
    const { result } = setup()
    const created = { ...summary('new'), kind: 'PROJECT', project_id: 'actual' }
    createSession.mockResolvedValue({ session: created })
    sessions.mockResolvedValue({ sessions: [summary('normal'), created] })
    act(() => result.current.setActiveSession('normal'))
    await act(async () => { expect(await result.current.createSession('requested', { activate })).toBe('new') })
    expect(result.current.activeSession).toBe(activate ? 'new' : 'normal')
    expect(useProjectExpansionStore.getState().choices).toEqual({ actual: true, other: false })
    expect(useProjectExpansionStore.getState().query).toBe('')
    expect(JSON.parse(localStorage.getItem('rinari.projectsExpanded')!)).toEqual({ actual: true, other: false })
    act(() => useProjectExpansionStore.getState().toggle('actual', 'actual'))
    await act(async () => { await result.current.refreshSessions() })
    expect(useProjectExpansionStore.getState().choices.actual).toBe(false)
  })

  it('a created session counts as loaded and empty, so its results can become pending (#103)', async () => {
    const { result } = setup()
    createSession.mockResolvedValue({ session: summary('new') })
    sessions.mockResolvedValue({ sessions: [summary('new')] })
    await act(async () => { await result.current.createSession(undefined, { activate: false }) })
    expect(result.current.historyInfo.new).toEqual({ total: 0, hasMore: false, beforeSeq: null, beforeTurnIndex: null })
    expect(sessionHistory).not.toHaveBeenCalledWith('new', expect.anything())
  })

  it('resolves a root-only creation against the Engine catalog', async () => {
    const { result } = setup()
    const created = { ...summary('new'), kind: 'PROJECT', project_root: '/repo/actual' }
    createSession.mockResolvedValue({ session: created })
    projectList.mockResolvedValue({ projects: [{ id: 'actual', root: '/repo/actual' }] })
    sessions.mockResolvedValue({ sessions: [created] })
    await act(async () => { await result.current.createSession('requested') })
    expect(useProjectExpansionStore.getState().choices.actual).toBe(true)
    expect(useProjectExpansionStore.getState().choices.requested).toBeUndefined()
  })

  it('does not reveal the previous project for a generic chat or failed creation', async () => {
    const { result } = setup()
    createSession.mockResolvedValueOnce({ session: summary('loose') }).mockRejectedValueOnce(new Error('down'))
    sessions.mockResolvedValue({ sessions: [summary('loose')] })
    await act(async () => { await result.current.createSession() })
    await act(async () => { expect(await result.current.createSession('actual')).toBeNull() })
    expect(useProjectExpansionStore.getState().choices).toEqual({ actual: false, other: false })
    expect(useProjectExpansionStore.getState().query).toBe('hidden')
  })

  it('keeps a successful root-only session when catalog lookup fails', async () => {
    const { result } = setup()
    const created = { ...summary('new'), kind: 'PROJECT', project_root: '/repo/actual' }
    createSession.mockResolvedValue({ session: created })
    projectList.mockRejectedValue(new Error('catalog unavailable'))
    sessions.mockResolvedValue({ sessions: [created] })
    await act(async () => { expect(await result.current.createSession('requested')).toBe('new') })
    expect(useProjectExpansionStore.getState().choices.actual).toBe(false)
  })
  it('a retry supersedes an in-flight history request in the same generation', async () => {
    const { result } = setup()
    const old = deferred<{ session_id: string; messages: []; total: number; has_more: boolean }>()
    sessionHistory.mockReturnValueOnce(old.promise)
    let job!: Promise<void>
    act(() => { job = result.current.loadSessionHistory('a') })
    await act(async () => { await result.current.retrySessionHistory('a') })
    expect(result.current.historyInfo.a.total).toBe(0)
    await act(async () => {
      old.resolve({ session_id: 'a', messages: [], total: 99, has_more: true })
      await job
    })
    expect(result.current.historyInfo.a.total).toBe(0)
    expect(result.current.historyPhases.a).toBe('loaded')
  })

  it('reloads the active history when engine generation changes without changing session', async () => {
    sessionHistory.mockReset()
    sessionHistory.mockResolvedValue({ session_id: 'a', messages: [], total: 0, has_more: false })
    const dispatch = vi.fn()
    const hook = renderHook(({ generation }) => useSessionList({
      dispatch, engineReady: true, timelineEnabled: false, engineGeneration: generation,
    }), { initialProps: { generation: 1 } })
    await act(async () => { hook.result.current.setActiveSession('a') })
    expect(sessionHistory).toHaveBeenCalledTimes(1)
    await act(async () => { hook.rerender({ generation: 2 }) })
    expect(sessionHistory).toHaveBeenCalledTimes(2)
    expect(hook.result.current.historyPhases.a).toBe('loaded')
  })

  it.each(['interrupted', 'stopped'] as const)(
    'keeps a selected %s session visible without moving selection',
    async (state) => {
      const { result } = setup()
      sessions.mockResolvedValue({
        sessions: [summary('other'), summary('mine', state)],
      })
      await act(async () => {
        result.current.setActiveSession('mine')
      })
      await act(async () => {
        await result.current.refreshSessions()
      })
      expect(result.current.activeSession).toBe('mine')
      expect(result.current.sessions.map((s) => s.id)).toEqual(['other', 'mine'])
    },
  )

  it('keeps an Agency conversation active although session.list leaves it out, and out of the recents', async () => {
    // Rinari Agency: writing in an agent's chat must not move you to a Rinari conversation.
    const { result } = setup()
    useAgencyStore.setState({ agentSessions: { ses_agent: 'agent_1' } })
    sessions.mockResolvedValue({ sessions: [summary('a')] })
    openSession.mockResolvedValue({ session: { ...summary('ses_agent'), agent_id: 'agent_1' }, created: false, warnings: [] })
    await act(async () => {
      await result.current.refreshSessions()
      await result.current.selectSession('ses_agent')
    })
    expect(result.current.activeSession).toBe('ses_agent')
    await act(async () => {
      await result.current.refreshSessions()
    })
    expect(result.current.activeSession).toBe('ses_agent')
    expect(result.current.sessions.map((item) => item.id)).not.toContain('ses_agent')
    // Its row stays: the model pill and the title read it after every turn.
    expect(result.current.sessionsById.ses_agent?.model_id).toBe('m')
    useAgencyStore.setState({ agentSessions: {}, agentRows: {} })
  })

  it('keeps a child of an agent\'s chat active and its row after a refresh', async () => {
    // The Engine copies agent_id to a child or a fork; nothing else names it.
    const { result } = setup()
    useAgencyStore.setState({ agentSessions: {}, postSessions: {}, sessionLabels: {}, agentRows: {} })
    sessions.mockResolvedValue({ sessions: [summary('a')] })
    const child = { ...summary('ses_child'), title: 'Investigar', model_id: 'qwen', agent_id: 'agent_1', parent_session_id: 'ses_agent' }
    openSession.mockResolvedValue({ session: child, created: false, warnings: [] })
    await act(async () => {
      await result.current.refreshSessions()
      await result.current.selectSession('ses_child')
    })
    for (let turn = 0; turn < 2; turn += 1) {
      await act(async () => {
        await result.current.refreshSessions()
      })
    }
    expect(result.current.activeSession).toBe('ses_child')
    expect(result.current.sessionsById.ses_child?.model_id).toBe('qwen')
    expect(result.current.sessionsById.ses_child?.title).toBe('Investigar')
    expect(result.current.sessions.map((item) => item.id)).not.toContain('ses_child')
    useAgencyStore.setState({ agentRows: {} })
  })

  it('a listing in flight when an Agency child is opened does not move you off it', async () => {
    // The child is activated before session.open answers with its agent_id.
    const { result } = setup()
    useAgencyStore.setState({ agentSessions: {}, postSessions: {}, sessionLabels: {}, agentRows: {} })
    const listing = deferred<{ sessions: SessionSummary[] }>()
    const opening = deferred<{ session: SessionSummary; created: boolean; warnings: string[] }>()
    sessions.mockReturnValueOnce(listing.promise)
    openSession.mockReturnValueOnce(opening.promise)
    let refresh!: Promise<void>
    let select!: Promise<void>
    act(() => { refresh = result.current.refreshSessions() })
    act(() => { select = result.current.selectSession('ses_child') })
    await act(async () => {
      listing.resolve({ sessions: [summary('a')] })
      await refresh
    })
    expect(result.current.activeSession).toBe('ses_child')
    await act(async () => {
      opening.resolve({ session: { ...summary('ses_child'), agent_id: 'agent_1' }, created: false, warnings: [] })
      await select
    })
    expect(result.current.activeSession).toBe('ses_child')
    useAgencyStore.setState({ agentRows: {} })
  })

  it('a listing that starts while an Agency child is still opening does not move you off it', async () => {
    const { result } = setup()
    useAgencyStore.setState({ agentSessions: {}, postSessions: {}, sessionLabels: {}, agentRows: {} })
    const opening = deferred<{ session: SessionSummary; created: boolean; warnings: string[] }>()
    openSession.mockReturnValueOnce(opening.promise)
    sessions.mockResolvedValue({ sessions: [summary('a')] })
    let select!: Promise<void>
    act(() => { select = result.current.selectSession('ses_child') })
    // A profile switch, a model change or a retry: a new listing while it opens.
    await act(async () => { await result.current.refreshSessions() })
    expect(result.current.activeSession).toBe('ses_child')
    await act(async () => {
      opening.resolve({ session: { ...summary('ses_child'), agent_id: 'agent_1' }, created: false, warnings: [] })
      await select
    })
    await act(async () => { await result.current.refreshSessions() })
    expect(result.current.activeSession).toBe('ses_child')
    useAgencyStore.setState({ agentRows: {} })
  })

  it('reconciles selectSession with the resumed record instead of stale list data', async () => {
    const { result } = setup()
    sessions.mockResolvedValue({ sessions: [summary('a', 'interrupted')] })
    await act(async () => {
      await result.current.refreshSessions()
    })
    const resumed = { ...summary('a', 'active'), model_id: 'm2' }
    openSession.mockResolvedValue({ session: resumed, created: false, warnings: [] })
    await act(async () => {
      await result.current.selectSession('a')
    })
    expect(result.current.sessions).toHaveLength(1)
    expect(result.current.sessions[0]).toEqual(resumed)
  })

  it('moves a reopened closed session to visible without duplicating trays', async () => {
    const { result } = setup()
    sessions.mockResolvedValue({ sessions: [summary('c', 'closed')] })
    await act(async () => {
      await result.current.refreshSessions()
    })
    expect(result.current.closedSessions.map((s) => s.id)).toEqual(['c'])
    openSession.mockResolvedValue({
      session: summary('c', 'active'),
      created: false,
      warnings: [],
    })
    await act(async () => {
      await result.current.selectSession('c')
    })
    expect(result.current.sessions.map((s) => s.id)).toEqual(['c'])
    expect(result.current.closedSessions).toEqual([])
    expect(result.current.archivedSessions).toEqual([])
  })

  it('una sesión borrada por fuera deja la caché al confirmarse que no existe', async () => {
    // La borraron el CLI u otra ventana: la lista la seguía dando por activa
    // y Boards conservaba su panel como «Session not found».
    const { result } = setup()
    sessions.mockResolvedValue({ sessions: [summary('a'), summary('gone')] })
    await act(async () => {
      await result.current.refreshSessions()
    })
    expect(result.current.sessionsById.gone).toBeDefined()
    sessionGet.mockRejectedValue({ code: 'NOT_FOUND', message: 'Session not found: gone' })
    let prepared!: Awaited<ReturnType<typeof result.current.prepareSession>>
    await act(async () => {
      prepared = await result.current.prepareSession('gone')
    })
    expect(prepared).toMatchObject({ ok: false, reason: 'missing' })
    expect(result.current.sessionsById.gone).toBeUndefined()
    expect(result.current.sessionsById.a).toBeDefined()
  })

  it('while the server it may live in does not answer, nobody says it was deleted', async () => {
    const { result } = setup()
    const remote = (state: EnvironmentView['state']): EnvironmentView => ({ engine: 'srv_1', name: 'Taller', machineName: null, kind: 'remote', state, environmentId: null, capabilities: {} })
    const local = useEnvironments.getState().environments
    useEnvironments.setState({ environments: [...local, remote('failed')] })
    sessions.mockResolvedValue({ sessions: [summary('far')] })
    await act(async () => { await result.current.refreshSessions() })
    sessionGet.mockRejectedValue({ code: 'NOT_FOUND', message: 'Session not found: far' })
    let prepared!: Awaited<ReturnType<typeof result.current.prepareSession>>
    await act(async () => { prepared = await result.current.prepareSession('far') })
    expect(prepared).toEqual({ ok: false, reason: 'unavailable', message: 'En Taller, sin conexión ahora' })
    expect(result.current.sessionsById.far).toBeDefined()

    // There it is: from now on it is asked only there, and its row says so.
    act(() => useEnvironments.setState({ environments: [...local, remote('ready')] }))
    sessionGet.mockImplementation(async (id: string, engine: string) => {
      if (engine !== 'srv_1') throw { code: 'NOT_FOUND', message: 'Session not found' }
      return { session: summary(id) }
    })
    openSession.mockResolvedValue({ session: summary('far'), created: false, warnings: [] })
    await act(async () => { prepared = await result.current.prepareSession('far') })
    expect(prepared).toMatchObject({ ok: true })
    // `session.open` does not say where it lives, and the row does not lose it.
    expect(result.current.sessionsById.far.engine).toBe('srv_1')
    sessionGet.mockClear()
    await act(async () => { await result.current.prepareSession('far') })
    expect(sessionGet.mock.calls).toEqual([['far', 'srv_1']])

    // A complete list of this computer says nothing about that server's.
    sessions.mockResolvedValue({ sessions: [summary('a')] })
    await act(async () => { await result.current.refreshSessions() })
    expect(result.current.sessionsById.far).toBeDefined()
    useEnvironments.setState({ environments: local })
    resetEnvironmentsForTests()
  })

  it('a server that comes back: what was read there is to be read again, not empty', async () => {
    const { result } = setup()
    rememberSessionEngine('far', 'srv_1')
    sessions.mockResolvedValue({ sessions: [summary('a'), summary('far')] })
    sessionGet.mockImplementation(async (id: string) => ({ session: summary(id) }))
    openSession.mockImplementation(async (id: string) => ({ session: summary(id), created: false, warnings: [] }))
    await act(async () => {
      await result.current.prepareSession('a')
      await result.current.prepareSession('far')
    })
    expect(result.current.historyPhases).toMatchObject({ a: 'loaded', far: 'loaded' })
    act(() => result.current.forgetHistoryOf('srv_1'))
    expect(result.current.historyPhases).toMatchObject({ a: 'loaded', far: 'unloaded' })
    sessionHistory.mockClear()
    await act(async () => { await result.current.prepareSession('far') })
    expect(sessionHistory.mock.calls.map(([id]) => id)).toEqual(['far'])
    expect(result.current.historyPhases.far).toBe('loaded')
    resetEnvironmentsForTests()
  })

  it('the open conversation of a server is read when that server is ready, whatever this computer does', async () => {
    const { result } = setup()
    const server = (state: EnvironmentView['state']): EnvironmentView => ({ engine: 'srv_1', name: 'Taller', machineName: null, kind: 'remote', state, environmentId: null, capabilities: {} })
    const local = useEnvironments.getState().environments
    useEnvironments.setState({ environments: [...local, server('ready')] })
    rememberSessionEngine('far', 'srv_1')
    // This computer's Rinari is not ready (`setup`).
    await act(async () => { result.current.setActiveSession('far') })
    expect(sessionHistory.mock.calls.map(([id]) => id)).toEqual(['far'])
    expect(result.current.historyPhases.far).toBe('loaded')

    // Its server comes back: unread until it is read again, never shown as empty.
    sessionHistory.mockClear()
    act(() => useEnvironments.setState({ environments: [...local, server('failed')] }))
    act(() => result.current.forgetHistoryOf('srv_1'))
    expect(result.current.historyPhases.far).toBe('unloaded')
    expect(sessionHistory).not.toHaveBeenCalled()
    await act(async () => { useEnvironments.setState({ environments: [...local, server('ready')] }) })
    expect(sessionHistory.mock.calls.map(([id]) => id)).toEqual(['far'])
    expect(result.current.historyPhases.far).toBe('loaded')
    useEnvironments.setState({ environments: local })
    resetEnvironmentsForTests()
  })

  it('this computer starting again forgets what was read of it, not what lives in a server', async () => {
    const { result, rerender } = setup()
    for (const id of ['far', 'late']) rememberSessionEngine(id, 'srv_1')
    sessionHistory.mockImplementation(async (id: string) => ({ session_id: id, messages: [], total: 3, has_more: false }))
    sessionGet.mockImplementation(async (id: string) => ({ session: summary(id) }))
    openSession.mockImplementation(async (id: string) => ({ session: summary(id), created: false, warnings: [] }))
    await act(async () => {
      await result.current.prepareSession('a')
      await result.current.prepareSession('far')
    })
    const opening = deferred<{ session: SessionSummary; created: boolean; warnings: string[] }>()
    openSession.mockReturnValueOnce(opening.promise)
    let late!: Promise<PrepareSessionResult>
    act(() => { late = result.current.prepareSession('late') })
    await act(async () => { rerender({ generation: 2 }) })
    expect(result.current.historyPhases).toEqual({ far: 'loaded' })
    expect(Object.keys(result.current.historyInfo)).toEqual(['far'])

    // What was being asked to that server is still its answer.
    await act(async () => {
      opening.resolve({ session: summary('late'), created: false, warnings: [] })
      expect(await late).toMatchObject({ ok: true })
    })
    sessionHistory.mockClear()
    await act(async () => {
      await result.current.prepareSession('far')
      await result.current.prepareSession('a')
    })
    expect(sessionHistory.mock.calls.map(([id]) => id)).toEqual(['a'])
    resetEnvironmentsForTests()
  })

  it.each([
    ['has it', { activity_timeline_v1: true }, ['far']],
    ['does not have it', { desktop_terminal_v1: true }, []],
    ['has not said', {}, ['far']],
  ])('the activity of a conversation of a server that %s, with this computer still starting', async (_name, capabilities, asked) => {
    const { result } = setup()
    const before = useEnvironments.getState().environments
    useEnvironments.setState({ environments: [{ engine: 'srv_1', kind: 'remote', state: 'ready', name: 'Taller', machineName: null, environmentId: null, capabilities } as EnvironmentView] })
    rememberSessionEngine('far', 'srv_1')
    await act(async () => {
      await result.current.loadSessionHistory('a')
      await result.current.loadSessionHistory('far')
    })
    expect(sessionTimeline.mock.calls.map(([id]) => id)).toEqual(asked)
    useEnvironments.setState({ environments: before })
    resetEnvironmentsForTests()
  })

  it('does not invent an active session when openSession fails', async () => {
    const { result } = setup()
    sessions.mockResolvedValue({ sessions: [summary('a')] })
    await act(async () => {
      await result.current.refreshSessions()
    })
    openSession.mockRejectedValue(new Error('ENGINE_DOWN'))
    await act(async () => {
      await result.current.selectSession('missing')
    })
    expect(result.current.activeSession).toBe('a')
    expect(result.current.sessions.map((s) => s.id)).toEqual(['a'])
  })

  it('does not reload history when reopening a session with history loaded', async () => {
    const { result } = setup()
    openSession.mockResolvedValue({
      session: summary('a'),
      created: false,
      warnings: [],
    })
    await act(async () => {
      await result.current.selectSession('a')
    })
    await act(async () => {
      await result.current.selectSession('a')
    })
    expect(sessionHistory).toHaveBeenCalledTimes(1)
  })

  it('distinguishes unloaded, loading, loaded-empty and error histories', async () => {
    const { result } = setup()
    sessions.mockResolvedValue({ sessions: [summary('a')] })
    await act(async () => { await result.current.refreshSessions() })
    expect(result.current.historyPhases.a).toBe('unloaded')

    let resolveHistory!: (value: { session_id: string; messages: []; total: number; has_more: boolean }) => void
    sessionHistory.mockImplementationOnce(() => new Promise((resolve) => { resolveHistory = resolve }))
    let loading!: Promise<void>
    act(() => { loading = result.current.loadSessionHistory('a') })
    expect(result.current.historyPhases.a).toBe('loading')
    await act(async () => {
      resolveHistory({ session_id: 'a', messages: [], total: 0, has_more: false })
      await loading
    })
    expect(result.current.historyPhases.a).toBe('loaded')

    sessionHistory.mockRejectedValueOnce(new Error('history failed'))
    await act(async () => { await result.current.retrySessionHistory('a') })
    expect(result.current.historyPhases.a).toBe('error')
    sessionHistory.mockResolvedValueOnce({ session_id: 'a', messages: [], total: 0, has_more: false })
    await act(async () => { await result.current.retrySessionHistory('a') })
    expect(result.current.historyPhases.a).toBe('loaded')
  })

  it('ignores a stale refresh that resolves after a newer one', async () => {
    const { result } = setup()
    let resolveStale!: (value: { sessions: SessionSummary[] }) => void
    sessions
      .mockImplementationOnce(
        () => new Promise<{ sessions: SessionSummary[] }>((resolve) => {
          resolveStale = resolve
        }),
      )
      .mockImplementationOnce(async () => ({ sessions: [summary('fresh')] }))
    let first!: Promise<void>
    await act(async () => {
      first = result.current.refreshSessions()
      await result.current.refreshSessions()
      resolveStale({ sessions: [summary('stale')] })
      await first
    })
    expect(result.current.sessions.map((s) => s.id)).toEqual(['fresh'])
  })

  it('ignores history responses from an earlier engine generation', async () => {
    const dispatch = vi.fn()
    const first = deferred<{ session_id: string; messages: []; total: number; has_more: boolean }>()
    const second = deferred<{ session_id: string; messages: []; total: number; has_more: boolean }>()
    sessionHistory.mockReset()
    sessionHistory.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const hook = renderHook(
      ({ generation }) => useSessionList({ dispatch, engineReady: false, timelineEnabled: false, engineGeneration: generation }),
      { initialProps: { generation: 1 } },
    )
    let oldJob!: Promise<void>
    act(() => { oldJob = hook.result.current.loadSessionHistory('a') })
    await act(async () => { hook.rerender({ generation: 2 }) })
    let newJob!: Promise<void>
    act(() => { newJob = hook.result.current.loadSessionHistory('a') })
    await act(async () => {
      first.resolve({ session_id: 'a', messages: [], total: 0, has_more: false })
      await oldJob
    })
    expect(hook.result.current.historyPhases.a).toBe('loading')
    expect(dispatch).not.toHaveBeenCalled()
    await act(async () => {
      second.resolve({ session_id: 'a', messages: [], total: 0, has_more: false })
      await newJob
    })
    expect(hook.result.current.historyPhases.a).toBe('loaded')
    expect(dispatch).toHaveBeenCalledTimes(1)
  })
})
