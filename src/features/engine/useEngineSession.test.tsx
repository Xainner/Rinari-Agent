// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const { invoke, bridge } = installMockPlatform()
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const toastWarning = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { warning: toastWarning, error: vi.fn(), success: vi.fn(), info: vi.fn() }) }))

import { I18nProvider } from '../../i18n'
import { rememberSessionEngine } from '../../platform/environments'
import type { EngineState, ModelSummary, SessionSummary } from '../../services/engine'
import { useComposerStore } from '../../stores/composer'
import { useSessionUiStore } from '../../stores/sessionUi'
import { useEngineSession } from './useEngineSession'
import { resetConversationDraftsForTests, useConversationDraftStore, type ConversationDraft } from '../../stores/conversationDraft'
import { toast } from 'sonner'

const session = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  kind: 'CHAT',
  title: id,
  mode: 'build',
  state: 'active',
  updated_at: '2026-09-15T00:00:00Z',
  project_id: null,
  project_root: null,
  current_cwd: null,
  git_branch: null,
  last_active_at: '2026-09-15T00:00:00Z',
  provider_id: 'p1',
  model_id: 'm-global',
  permission_profile: 'workspace',
  effective_permission_profile: 'workspace',
  ...extra,
})

const models: ModelSummary[] = [
  { id: 'm-global', alias: 'Global', provider: 'anthropic', provider_model_id: 'g', active: true } as ModelSummary,
  { id: 'm-local', alias: 'Local', provider: 'ollama', provider_model_id: 'qwen', active: false } as ModelSummary,
]

const calls: Array<[string, Record<string, unknown> | undefined]> = []
const ready = { state: 'ready' as EngineState, capabilities: { activity_timeline_v1: true }, detail: null }

function installInvoke(sessions: SessionSummary[]) {
  vi.mocked(invoke).mockImplementation(async (command: string, rawArgs?: unknown) => {
    const args = (rawArgs ?? undefined) as Record<string, unknown> | undefined
    calls.push([command, args])
    switch (command) {
      case 'engine_status':
      case 'engine_start':
        return ready
      case 'session_list':
        return { sessions }
      case 'session_history':
        return { messages: [], total: 0, has_more: false }
      case 'session_timeline':
        return { turns: [] }
      case 'session_open': {
        const row = sessions.find((item) => item.id === args?.reference) ?? sessions[0]
        return { session: row, created: false, warnings: row.project_root ? ['[trust] project is not trusted'] : [] }
      }
      case 'session_get':
        return { session: sessions.find((row) => row.id === args?.reference) ?? sessions[0] }
      case 'session_create': {
        // Like the Engine: a created session is in the next listing.
        const created = session('ses_new')
        if (!sessions.some((row) => row.id === created.id)) sessions = [created, ...sessions]
        return { session: created }
      }
      case 'snapshot_get':
        return { snapshot: { active_turns: [], pending_approvals: [] } }
      case 'provider_list':
        return { providers: [], active_alias: null }
      case 'model_list':
        return { models }
      case 'project_list_recent':
      case 'project_list':
        return { projects: [] }
      case 'turn_start':
        return { turn_id: `turn-${String(args?.session_id)}`, session_id: args?.session_id }
      case 'session_model_set':
        return { session: session(String(args?.reference), { model_id: String(args?.model) }), model: models[1] }
      case 'model_use':
        return { model: models[1], provider: 'ollama', switched_provider: false }
      case 'session_mode_set':
        return { session: session(String(args?.reference)) }
      default:
        return {}
    }
  })
}

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider lang="es">{children}</I18nProvider>

async function mount(sessions: SessionSummary[]) {
  installInvoke(sessions)
  const hook = renderHook(() => useEngineSession(), { wrapper })
  await act(async () => {
    await hook.result.current.startEngine()
  })
  await waitFor(() => expect(hook.result.current.sessionsLoaded).toBe(true))
  return hook
}

const commandsNamed = (name: string) => calls.filter(([command]) => command === name)

/** The next `times` calls of `command` fail, like a provider that went away. */
function failNext(command: string, times = 1) {
  const base = vi.mocked(invoke).getMockImplementation() as (command: string, args?: unknown) => Promise<unknown>
  let left = times
  vi.mocked(invoke).mockImplementation(async (name: string, args?: unknown) => {
    if (name === command && left > 0) {
      left -= 1
      calls.push([name, args as Record<string, unknown>])
      throw new Error('provider gone')
    }
    return base(name, args)
  })
}

/** The next call of `command` waits until the returned function is called. */
function holdNext(command: string): () => void {
  const base = vi.mocked(invoke).getMockImplementation() as (command: string, args?: unknown) => Promise<unknown>
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  let held = false
  vi.mocked(invoke).mockImplementation(async (name: string, args?: unknown) => {
    if (name === command && !held) {
      held = true
      await gate
    }
    return base(name, args)
  })
  return release
}

const NOT_SENT = 'Tu mensaje no se envió: no se pudo poner el modelo que elegiste. El siguiente sale con el modelo que ves.'
const SETTINGS_NOT_SENT = 'Tu mensaje no se envió: no se pudieron poner el modo o los permisos que elegiste.'
const named = (...names: string[]) => calls.map(([name]) => name).filter((name) => names.includes(name))

// Each test unmounts its hook: a hook left mounted keeps listening to the
// bridge's status pushes and would answer the next test's.
afterEach(() => cleanup())

beforeEach(() => {
  calls.length = 0
  window.localStorage.clear()
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
  useSessionUiStore.setState({ bySession: {} })
})

describe('useEngineSession per-session primitives', () => {
  it('sendTo starts a turn on the named session even when another one is active', async () => {
    const hook = await mount([session('s1'), session('s2')])
    expect(hook.result.current.activeSession).toBe('s1')
    let ok = false
    await act(async () => {
      ok = await hook.result.current.sendTo('s2', 'hola s2')
    })
    expect(ok).toBe(true)
    const starts = commandsNamed('turn_start')
    expect(starts).toHaveLength(1)
    expect(starts[0][1]).toMatchObject({ session_id: 's2', message: 'hola s2' })
    expect(hook.result.current.activeSession).toBe('s1')
    expect(hook.result.current.runtime.getState().busySessions.has('s2')).toBe(true)
    expect(hook.result.current.runtime.getState().busySessions.has('s1')).toBe(false)
    expect(hook.result.current.runtime.getState().threads.s2?.[0]).toMatchObject({ role: 'user', content: 'hola s2' })
  })

  it('sendTo admits one turn per session while a request is in flight', async () => {
    const hook = await mount([session('s1')])
    await act(async () => {
      await Promise.all([hook.result.current.sendTo('s1', 'uno'), hook.result.current.sendTo('s1', 'dos')])
    })
    expect(commandsNamed('turn_start')).toHaveLength(1)
  })

  it('sendTo uses the per-session reasoning preference', async () => {
    const hook = await mount([session('s1'), session('s2')])
    useSessionUiStore.getState().setReasoningFor('s2', 'high')
    await act(async () => {
      await hook.result.current.sendTo('s2', 'piensa')
      await hook.result.current.sendTo('s1', 'rápido')
    })
    const [first, second] = commandsNamed('turn_start')
    expect(first[1]).toMatchObject({ session_id: 's2', reasoning_effort: 'high' })
    expect(second[1]).toMatchObject({ session_id: 's1', reasoning_effort: null })
  })

  it('useModelFor changes only the session model and never the global default', async () => {
    const hook = await mount([session('s1'), session('s2')])
    await act(async () => {
      await hook.result.current.useModelFor('s2', models[1])
    })
    expect(commandsNamed('model_use')).toHaveLength(0)
    const sets = commandsNamed('session_model_set')
    expect(sets).toHaveLength(1)
    expect(sets[0][1]).toMatchObject({ reference: 's2', model: 'm-local', provider: 'ollama' })
  })

  it('preparing files and adding a model are asked for where the conversation lives, not in the environment in use', async () => {
    const hook = await mount([session('s1')])
    rememberSessionEngine('ses_far', 'srv_1')
    const base = vi.mocked(invoke).getMockImplementation() as (command: string, args?: unknown) => Promise<unknown>
    let stopped = false
    vi.mocked(invoke).mockImplementation(async (name: string, args?: unknown) => {
      if (name === 'attachment_prepare_start') return { job_id: 'job_1', status: 'preparing' }
      if (name === 'attachment_prepare_get') return { status: stopped ? 'cancelled' : 'preparing' }
      if (name === 'attachment_prepare_cancel') { stopped = true; return {} }
      if (name === 'model_add') return { model: models[1] }
      return base(name, args)
    })
    const command = vi.spyOn(bridge, 'command')
    const where = (name: string) => command.mock.calls.filter(([called]) => called === name).map(([, , options]) => options?.engine)
    const files = [{ id: 'a1', path: 'C:/doc.pdf', name: 'doc.pdf' }] as never[]
    await act(async () => {
      const preparing = hook.result.current.prepareAttachmentsFor('ses_far', files).catch((error: Error) => error)
      // The job has no more than a number: its conversation says whose it is.
      await vi.waitFor(() => expect(where('attachment_prepare_get')).toContain('srv_1'))
      await hook.result.current.cancelAttachmentPreparationFor('ses_far', files)
      expect(await preparing).toBeInstanceOf(Error)
      await hook.result.current.useModelFor('ses_far', { ...models[1], saved: false, capabilities: { source: 'catalog', vision: true } })
    })
    expect(new Set(where('attachment_prepare_get'))).toEqual(new Set(['srv_1']))
    expect(where('attachment_prepare_cancel')).toEqual(['srv_1'])
    expect(where('model_add')).toEqual(['srv_1'])
    expect(command.mock.calls.find(([name]) => name === 'model_add')?.[1]).toMatchObject({ capabilities: { source: 'catalog', vision: true } })
    command.mockRestore()
  })

  it('a message is not sent with the old model when the one just picked could not be set; the next one goes', async () => {
    const hook = await mount([session('s1')])
    failNext('session_model_set')
    vi.mocked(toast.error).mockClear()
    let ok = true
    await act(async () => {
      void hook.result.current.useModelFor('s1', models[1])
      ok = await hook.result.current.sendTo('s1', 'hola')
    })
    expect(ok).toBe(false)
    expect(commandsNamed('turn_start')).toHaveLength(0)
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(NOT_SENT)
    // Said once: the next send goes with the model the session has.
    await act(async () => { ok = await hook.result.current.sendTo('s1', 'hola') })
    expect(ok).toBe(true)
    expect(commandsNamed('turn_start')).toHaveLength(1)
  })

  it('useModel (Normal) keeps the legacy behaviour: global default plus active session', async () => {
    const hook = await mount([session('s1'), session('s2')])
    await act(async () => {
      await hook.result.current.useModel(models[1])
    })
    expect(commandsNamed('model_use')).toHaveLength(1)
    expect(commandsNamed('session_model_set')[0][1]).toMatchObject({ reference: 's1', model: 'm-local' })
  })

  it('waits for the trust dialog before warning that a new folder is untrusted', async () => {
    const project = session('p1', { kind: 'PROJECT', project_root: 'C:/Nueva' })
    const hook = await mount([session('s1'), project])
    toastWarning.mockClear()
    const release = hook.result.current.deferTrustWarning('C:/Nueva')
    await act(async () => {
      await hook.result.current.selectSession('p1')
    })
    expect(toastWarning).not.toHaveBeenCalled()
    release()
    await act(async () => {
      await hook.result.current.selectSession('s1')
      await hook.result.current.selectSession('p1')
    })
    await waitFor(() => expect(toastWarning).toHaveBeenCalled())
  })

  it('follows the Git state of the folder the session works in: a child, its own copy of the project', async () => {
    const copy = 'C:/repo/.rinari-worktrees/rinari/idea'
    const hook = await mount([
      session('mother', { kind: 'PROJECT', project_root: 'C:/repo', work_root: 'C:/repo' }),
      session('child', { kind: 'PROJECT', project_root: 'C:/repo', current_cwd: copy, work_root: copy }),
    ])
    calls.length = 0
    await act(async () => { await hook.result.current.selectSession('child') })
    await waitFor(() => expect(commandsNamed('project_status').at(-1)?.[1]).toEqual({ path: copy }))
    // Its project is still the project's folder.
    expect(hook.result.current.activeProjectRoot).toBe('C:/repo')
    await act(async () => { await hook.result.current.selectSession('mother') })
    await waitFor(() => expect(commandsNamed('project_status').at(-1)?.[1]).toEqual({ path: 'C:/repo' }))
  })

  it('forgets a deleted session, from here or from the Engine command', async () => {
    const hook = await mount([session('s1'), session('s2'), session('s3')])
    expect(hook.result.current.sessionsById.s2).toBeTruthy()
    installInvoke([session('s1'), session('s3')])
    await act(async () => {
      await hook.result.current.deleteSession('s2', false)
    })
    expect(hook.result.current.sessionsById.s2).toBeUndefined()
    // Deleted outside the app (`rinari sessions delete`): the next listing drops it.
    installInvoke([session('s1')])
    await act(async () => {
      await hook.result.current.refreshSessions()
    })
    expect(hook.result.current.sessionsById.s3).toBeUndefined()
    expect(commandsNamed('session_list').at(-1)?.[1]).toMatchObject({ limit: 500 })
  })

  it('createSession with activate:false does not move the Normal selection', async () => {
    const hook = await mount([session('s1')])
    let created: string | null = null
    await act(async () => {
      created = await hook.result.current.createSession(undefined, { activate: false })
    })
    expect(created).toBe('ses_new')
    expect(hook.result.current.activeSession).toBe('s1')
    expect(hook.result.current.sessionsById.ses_new).toBeTruthy()
  })

  it('prepareSession resolves a session outside the recent list without changing selection', async () => {
    const hook = await mount([session('s1')])
    installInvoke([session('s1'), session('old')])
    let result: Awaited<ReturnType<typeof hook.result.current.prepareSession>> | null = null
    await act(async () => {
      result = await hook.result.current.prepareSession('old')
    })
    expect(result).toMatchObject({ ok: true })
    expect(hook.result.current.activeSession).toBe('s1')
    expect(commandsNamed('session_get')[0][1]).toMatchObject({ reference: 'old' })
    expect(commandsNamed('session_history').some(([, args]) => args?.reference === 'old')).toBe(true)
  })

  it('prepareSession reports closed sessions instead of reopening them', async () => {
    const hook = await mount([session('s1')])
    installInvoke([session('s1'), session('gone', { state: 'closed' })])
    let result: Awaited<ReturnType<typeof hook.result.current.prepareSession>> | null = null
    await act(async () => {
      result = await hook.result.current.prepareSession('gone')
    })
    expect(result).toMatchObject({ ok: false, reason: 'closed' })
    expect(commandsNamed('session_open').some(([, args]) => args?.reference === 'gone')).toBe(false)
  })

  it('implementPlanFor switches the named session to BUILD and sends there', async () => {
    const hook = await mount([session('s1'), session('s2', { mode: 'plan' })])
    await act(async () => {
      await hook.result.current.implementPlanFor('s2')
    })
    expect(commandsNamed('session_mode_set')[0][1]).toMatchObject({ reference: 's2', mode: 'build' })
    expect(commandsNamed('turn_start')[0][1]).toMatchObject({ session_id: 's2' })
  })
})

describe('new conversations are drafts until their first message', () => {
  beforeEach(() => resetConversationDraftsForTests())

  it('opening a project draft many times creates nothing; the first send creates one session for that project with the draft settings', async () => {
    const hook = await mount([session('s1')])
    act(() => {
      for (let i = 0; i < 5; i += 1) hook.result.current.openDraft('proj_a')
    })
    expect(hook.result.current.activeSession).toBe('')
    expect(commandsNamed('session_create')).toHaveLength(0)
    await act(async () => {
      await hook.result.current.setMode('plan')
      await hook.result.current.setPermission('read-only')
    })
    useSessionUiStore.getState().setReasoningFor('draft:project:proj_a', 'high')
    let ok = false
    await act(async () => {
      ok = await hook.result.current.send('Revisa el login')
    })
    expect(ok).toBe(true)
    const creates = commandsNamed('session_create')
    expect(creates).toHaveLength(1)
    expect(creates[0][1]).toMatchObject({ project_id: 'proj_a', mode: 'plan', permission_profile: 'read-only' })
    expect(commandsNamed('turn_start')[0][1]).toMatchObject({ session_id: 'ses_new', reasoning_effort: 'high' })
    expect(hook.result.current.activeSession).toBe('ses_new')
    expect(useConversationDraftStore.getState().normal).toBeNull()
  })

  it('a general draft stays general even after a project conversation was open', async () => {
    const hook = await mount([session('s1', { kind: 'PROJECT', project_id: 'proj_a', project_root: '/repo/a' })])
    act(() => hook.result.current.openDraft())
    await act(async () => { await hook.result.current.send('Hola') })
    expect(commandsNamed('session_create')[0][1]).toMatchObject({ chat: true })
    expect(commandsNamed('session_create')[0][1]?.project_id).toBeFalsy()
  })

  it('two concurrent first sends share one creation', async () => {
    const hook = await mount([session('s1')])
    act(() => hook.result.current.openDraft('proj_a'))
    await act(async () => {
      await Promise.all([hook.result.current.send('uno'), hook.result.current.send('dos')])
    })
    expect(commandsNamed('session_create')).toHaveLength(1)
  })

  it('what is typed while the first message is on its way goes on in the new conversation', async () => {
    const hook = await mount([session('s1')])
    act(() => hook.result.current.openDraft('proj_a'))
    const release = holdNext('turn_start')
    let sent: Promise<boolean> = Promise.resolve(false)
    await act(async () => {
      sent = hook.result.current.send('Primero')
      await Promise.resolve()
    })
    await waitFor(() => expect(commandsNamed('session_create')).toHaveLength(1))
    useComposerStore.getState().setTextFor('draft:project:proj_a', 'Y otra cosa')
    await act(async () => {
      release()
      await sent
    })
    expect(useComposerStore.getState().getDraft('ses_new').text).toBe('Y otra cosa')
    expect(useComposerStore.getState().getDraft('draft:project:proj_a').text).toBe('')
  })

  it('a failed first turn keeps the draft and the retry reuses the created session', async () => {
    const hook = await mount([session('s1')])
    const base = vi.mocked(invoke).getMockImplementation() as (command: string, args?: unknown) => Promise<unknown>
    let failTurns = true
    vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
      if (command === 'turn_start' && failTurns) {
        calls.push([command, args as Record<string, unknown>])
        throw new Error('provider down')
      }
      return base(command, args)
    })
    act(() => hook.result.current.openDraft('proj_a'))
    let ok = true
    await act(async () => { ok = await hook.result.current.send('Primero') })
    expect(ok).toBe(false)
    expect(hook.result.current.activeSession).toBe('')
    expect(useConversationDraftStore.getState().normal?.sessionId).toBe('ses_new')
    failTurns = false
    await act(async () => { ok = await hook.result.current.send('Otra vez') })
    expect(ok).toBe(true)
    expect(commandsNamed('session_create')).toHaveLength(1)
    expect(hook.result.current.activeSession).toBe('ses_new')
  })

  it('a Boards draft whose model could not be set sends nothing; picked again, the retry sets it and sends', async () => {
    const hook = await mount([session('s1')])
    failNext('session_model_set')
    const draft: ConversationDraft = { key: 'draft:pane:p1', projectId: null, mode: 'build', permissionProfile: 'workspace', model: models[1] }
    let id: string | null = null
    let ok = true
    await act(async () => {
      id = await hook.result.current.materializeDraft(draft, { activate: false })
      ok = await hook.result.current.sendTo(id!, 'hola')
    })
    expect(id).toBe('ses_new')
    expect(ok).toBe(false)
    expect(commandsNamed('turn_start')).toHaveLength(0)
    await act(async () => {
      id = await hook.result.current.materializeDraft({ ...draft, sessionId: 'ses_new' }, { activate: false })
      ok = await hook.result.current.sendTo(id!, 'hola')
    })
    expect(ok).toBe(true)
    expect(commandsNamed('session_create')).toHaveLength(1)
    expect(commandsNamed('session_model_set').map(([, args]) => args)).toEqual([
      expect.objectContaining({ reference: 'ses_new', model: 'm-local' }),
      expect.objectContaining({ reference: 'ses_new', model: 'm-local' }),
    ])
    expect(commandsNamed('turn_start')[0][1]).toMatchObject({ session_id: 'ses_new', message: 'hola' })
  })

  it('a Boards draft is created in the environment of its pane, not in the one in use', async () => {
    const hook = await mount([session('s1')])
    const command = vi.spyOn(bridge, 'command')
    const draft: ConversationDraft = { key: 'draft:pane:p1', projectId: null, mode: 'build', permissionProfile: 'workspace' }
    await act(async () => { await hook.result.current.materializeDraft({ ...draft, engine: 'srv_1' }, { activate: false }) })
    expect(command.mock.calls.find(([name]) => name === 'session_create')?.[2]).toEqual({ engine: 'srv_1' })
    command.mockRestore()
  })

  it('a Normal draft whose new default model could not be set creates nothing and sends nothing', async () => {
    const hook = await mount([session('s1')])
    act(() => hook.result.current.openDraft('proj_a'))
    failNext('model_use')
    vi.mocked(toast.error).mockClear()
    let ok = true
    await act(async () => {
      void hook.result.current.useModel(models[1])
      ok = await hook.result.current.send('Hola')
    })
    expect(ok).toBe(false)
    expect(commandsNamed('session_create')).toHaveLength(0)
    expect(commandsNamed('turn_start')).toHaveLength(0)
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(NOT_SENT)
    await act(async () => { ok = await hook.result.current.send('Hola') })
    expect(ok).toBe(true)
    expect(commandsNamed('session_create')).toHaveLength(1)
  })

  it('a first send waiting for its model creates the conversation in its own project, even after another draft opened', async () => {
    const hook = await mount([session('s1')])
    act(() => hook.result.current.openDraft('proj_a'))
    const release = holdNext('model_use')
    let sent: Promise<boolean> = Promise.resolve(false)
    await act(async () => {
      void hook.result.current.useModel(models[1])
      sent = hook.result.current.send('borra la carpeta build')
      await Promise.resolve()
    })
    act(() => hook.result.current.openDraft('proj_b'))
    let ok = false
    await act(async () => {
      release()
      ok = await sent
    })
    expect(ok).toBe(true)
    expect(commandsNamed('session_create')).toHaveLength(1)
    expect(commandsNamed('session_create')[0][1]).toMatchObject({ project_id: 'proj_a' })
    expect(commandsNamed('turn_start')[0][1]).toMatchObject({ session_id: 'ses_new', message: 'borra la carpeta build' })
    // The owner moved to the other draft meanwhile: the view stays there, and
    // the first draft is gone because its conversation exists now.
    expect(hook.result.current.activeSession).toBe('')
    expect(useConversationDraftStore.getState().normal?.key).toBe('draft:project:proj_b')
    expect(useConversationDraftStore.getState().byKey['draft:project:proj_a']).toBeUndefined()
  })

  it('a model that could not be set in one draft holds only that draft, once', async () => {
    const hook = await mount([session('s1')])
    // Each draft gets its own conversation.
    const base = vi.mocked(invoke).getMockImplementation() as (command: string, args?: unknown) => Promise<unknown>
    vi.mocked(invoke).mockImplementation(async (name: string, args?: unknown) => {
      if (name !== 'session_create') return base(name, args)
      calls.push([name, args as Record<string, unknown>])
      return { session: session(`ses_${String((args as Record<string, unknown>).project_id)}`) }
    })
    act(() => hook.result.current.openDraft('proj_a'))
    failNext('model_use')
    await act(async () => { await hook.result.current.useModel(models[1]) })
    vi.mocked(toast.error).mockClear()
    act(() => hook.result.current.openDraft('proj_b'))
    let ok = false
    await act(async () => { ok = await hook.result.current.send('hola b') })
    expect(ok).toBe(true)
    expect(commandsNamed('session_create')[0][1]).toMatchObject({ project_id: 'proj_b' })
    expect(vi.mocked(toast.error)).not.toHaveBeenCalledWith(NOT_SENT)
    act(() => hook.result.current.openDraft('proj_a'))
    await act(async () => { ok = await hook.result.current.send('hola a') })
    expect(ok).toBe(false)
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(NOT_SENT)
    await act(async () => { ok = await hook.result.current.send('hola a') })
    expect(ok).toBe(true)
    expect(commandsNamed('session_create')).toHaveLength(2)
  })

  it('a pane whose model can never be set says so once; the next send goes with the model the conversation has', async () => {
    const hook = await mount([session('s1')])
    failNext('session_model_set', 99)
    vi.mocked(toast.error).mockClear()
    let draft: ConversationDraft = { key: 'draft:pane:p1', projectId: null, mode: 'build', permissionProfile: 'workspace', model: models[1] }
    const drop = () => { draft = { ...draft, model: null } }
    let ok = true
    await act(async () => {
      const id = await hook.result.current.materializeDraft(draft, { activate: false, onModelNotSet: drop })
      ok = await hook.result.current.sendTo(id!, 'hola')
    })
    expect(ok).toBe(false)
    expect(draft.model).toBeNull()
    await act(async () => {
      const id = await hook.result.current.materializeDraft({ ...draft, sessionId: 'ses_new' }, { activate: false, onModelNotSet: drop })
      ok = await hook.result.current.sendTo(id!, 'hola')
    })
    expect(ok).toBe(true)
    expect(commandsNamed('session_create')).toHaveLength(1)
    expect(commandsNamed('session_model_set')).toHaveLength(1)
    expect(commandsNamed('turn_start')).toHaveLength(1)
    expect(vi.mocked(toast.error).mock.calls.filter(([text]) => text === NOT_SENT)).toHaveLength(1)
  })

  it('after a first send that did not go, the mode and permissions picked since reach its session before the turn', async () => {
    const hook = await mount([session('s1')])
    failNext('turn_start')
    const draft: ConversationDraft = { key: 'draft:pane:p1', projectId: 'proj_a', mode: 'build', permissionProfile: 'workspace' }
    let ok = true
    await act(async () => {
      const id = await hook.result.current.materializeDraft(draft, { activate: false })
      ok = await hook.result.current.sendTo(id!, 'hola')
    })
    expect(ok).toBe(false)
    calls.length = 0
    await act(async () => {
      const id = await hook.result.current.materializeDraft({ ...draft, sessionId: 'ses_new', mode: 'plan', permissionProfile: 'read-only' }, { activate: false })
      ok = await hook.result.current.sendTo(id!, 'hola')
    })
    expect(ok).toBe(true)
    expect(named('session_mode_set', 'session_permission_set', 'turn_start')).toEqual(['session_mode_set', 'session_permission_set', 'turn_start'])
    expect(commandsNamed('session_mode_set')[0][1]).toMatchObject({ reference: 'ses_new', mode: 'plan' })
    expect(commandsNamed('session_permission_set')[0][1]).toMatchObject({ reference: 'ses_new', permission_profile: 'read-only' })
  })

  it('a mode or permission that cannot be set on the retry sends nothing and says so', async () => {
    const hook = await mount([session('s1')])
    failNext('turn_start')
    const draft: ConversationDraft = { key: 'draft:pane:p1', projectId: null, mode: 'build', permissionProfile: 'workspace' }
    await act(async () => {
      const id = await hook.result.current.materializeDraft(draft, { activate: false })
      await hook.result.current.sendTo(id!, 'hola')
    })
    failNext('session_permission_set')
    vi.mocked(toast.error).mockClear()
    let id: string | null = 'unset'
    await act(async () => {
      id = await hook.result.current.materializeDraft({ ...draft, sessionId: 'ses_new', permissionProfile: 'read-only' }, { activate: false })
    })
    expect(id).toBeNull()
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(SETTINGS_NOT_SENT)
    expect(commandsNamed('turn_start')).toHaveLength(1)
  })

  it('a Normal draft whose first send did not go takes the mode, permissions and model picked since to its session', async () => {
    const hook = await mount([session('s1')])
    act(() => hook.result.current.openDraft('proj_a'))
    failNext('turn_start')
    let ok = true
    await act(async () => { ok = await hook.result.current.send('Primero') })
    expect(ok).toBe(false)
    calls.length = 0
    await act(async () => {
      await hook.result.current.setMode('plan')
      await hook.result.current.setPermission('read-only')
      await hook.result.current.useModel(models[1])
    })
    expect(commandsNamed('session_model_set')[0]?.[1]).toMatchObject({ reference: 'ses_new', model: 'm-local' })
    await act(async () => { ok = await hook.result.current.send('Otra vez') })
    expect(ok).toBe(true)
    expect(named('session_mode_set', 'session_permission_set', 'turn_start')).toEqual(['session_mode_set', 'session_permission_set', 'turn_start'])
    // The retry reuses the conversation the first send created.
    expect(commandsNamed('session_create')).toHaveLength(0)
    expect(hook.result.current.activeSession).toBe('ses_new')
  })

  it('a turn whose start answered late is kept, not handed back as a draft (audit 2026-11 A8)', async () => {
    const hook = await mount([session('s1')])
    const base = vi.mocked(invoke).getMockImplementation() as (command: string, args?: unknown) => Promise<unknown>
    let running = true
    vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
      if (command === 'turn_start') {
        calls.push([command, args as Record<string, unknown>])
        throw { code: 'ENGINE_TIMEOUT', message: 'session.turn.start timed out' }
      }
      if (command === 'session_list') return { sessions: [session('s1', { running })] }
      return base(command, args)
    })
    let ok = false
    await act(async () => { ok = await hook.result.current.sendTo('s1', 'empezó tarde') })
    expect(ok).toBe(true)
    // Nothing started: the draft comes back as before.
    running = false
    await act(async () => { await hook.result.current.cancelTurnFor?.('s1') })
    let again = true
    await act(async () => { again = await hook.result.current.sendTo('s1', 'esta no empezó') })
    expect(again).toBe(false)
  })

  it('adding files to a draft prepares nothing and creates nothing', async () => {
    const hook = await mount([session('s1')])
    act(() => hook.result.current.openDraft())
    const files = [{ id: 'a1', path: 'C:/doc.pdf', name: 'doc.pdf' }] as never[]
    let prepared: unknown
    await act(async () => { prepared = await hook.result.current.prepareAttachments(files) })
    expect(prepared).toBe(files)
    expect(commandsNamed('session_create')).toHaveLength(0)
  })
})

describe('a new Engine connection reloads what came from the previous one', () => {
  it('switching to another server reloads the session list and the model catalog once', async () => {
    const hook = await mount([session('s1')])
    const listsBefore = commandsNamed('session_list').length
    const catalogsBefore = commandsNamed('model_list').length
    // main restarts the Engine on its own (Settings → Server): the renderer
    // only hears the status pushes, never a start/restart it asked for.
    installInvoke([session('server-1', { model_id: 'm-local' })])
    await act(async () => {
      bridge.emitEngineStatus({ ...ready, state: 'restarting', engine_version: null, protocol_version: null, connection: null })
      bridge.emitEngineStatus({ ...ready, engine_version: '1', protocol_version: 1, connection: 7 })
    })
    await waitFor(() => expect(hook.result.current.sessionsById['server-1']).toBeDefined())
    expect(commandsNamed('session_list').length).toBeGreaterThan(listsBefore)
    await waitFor(() => expect(commandsNamed('model_list').length).toBe(catalogsBefore + 1))

    // The same connection announced again (its push and its reply) is not a new Engine.
    const listsAfter = commandsNamed('session_list').length
    await act(async () => {
      bridge.emitEngineStatus({ ...ready, engine_version: '1', protocol_version: 1, connection: 7 })
    })
    expect(commandsNamed('session_list').length).toBe(listsAfter)
    expect(commandsNamed('model_list').length).toBe(catalogsBefore + 1)
  })

  it('a pushed status that is not ready leaves the engine not ready', async () => {
    const hook = await mount([session('s1')])
    await act(async () => {
      bridge.emitEngineStatus({ ...ready, state: 'degraded', detail: 'server connection lost', engine_version: null, protocol_version: null, connection: 3 })
    })
    expect(hook.result.current.status?.state).toBe('degraded')
  })
})
