// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const mockPlatform = installMockPlatform()
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))

import { engineEventAction } from '../activity/turnTimelineReducer'
import { useBoardStore, defaultBoard } from '../../stores/board'
import { unreadTurnIds, useBoardAttentionStore } from '../../stores/boardAttention'
import { useComposerStore } from '../../stores/composer'
import { useEnvironments } from '../../stores/environments'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { engineApi } from '../../services/engine'
import { notificationSupport } from '../../services/notifications'
import { useSessionPendingStore } from '../notifications/attentionIndicators'
import { resetSessionDirectoryForTests } from '../notifications/sessionDirectory'
import { useUIStore } from '../../stores/ui'
import { useProfileStore } from '../profiles/profileStore'
import BoardActivityController from './BoardActivityController'
import { pendingReveal, settleReveal } from './boardCommands'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!

beforeEach(() => {
  window.localStorage.clear()
  useBoardStore.getState().hydrate({ ...defaultBoard(), boardId: 'board_1' })
  useBoardAttentionStore.getState().hydrate({})
})
afterEach(() => {
  cleanup()
  notificationSupport.canSend = false
})

const sessions = [sessionFixture('ses_a', 'Backend API', 'proj_a')]

function harness(historyLoaded: boolean) {
  const engine = engineFixture({ sessions, historyInfo: historyLoaded ? { ses_a: { total: 2, hasMore: false } } : {} })
  return engine
}

it('treats finished history as baseline and only live terminals as unread', () => {
  const engine = harness(true)
  const { dispatch } = engine.runtime.getState()
  dispatch({
    type: 'timeline/loaded',
    sessionId: 'ses_a',
    turns: [
      { turn_id: 't1', session_id: 'ses_a', turn_index: 1, status: 'completed', started_at: '2026-09-15T10:00:00Z', completed_at: '2026-09-15T10:00:05Z', user_message: 'a', items: [], final_response: 'ok' },
    ],
  })
  useBoardStore.getState().addPane('ses_a')
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  let session = useBoardAttentionStore.getState().sessions.ses_a
  expect(session.initialized).toBe(true)
  expect(session.turns.t1.state).toBe('baseline')

  act(() => {
    dispatch(event('turn.started', { turn_id: 't2', session_id: 'ses_a' }))
  })
  expect(useBoardAttentionStore.getState().sessions.ses_a.trackedActiveTurnIds).toEqual(['t2'])
  act(() => {
    dispatch(event('turn.completed', { turn_id: 't2', session_id: 'ses_a', content: 'ok' }))
  })
  session = useBoardAttentionStore.getState().sessions.ses_a
  expect(unreadTurnIds(session)).toEqual(['t2'])
  // A turn that starts and finishes before the next render is still registered.
  act(() => {
    dispatch(event('turn.started', { turn_id: 't3', session_id: 'ses_a' }))
    dispatch(event('turn.failed', { turn_id: 't3', session_id: 'ses_a', error: { message: 'x' } }))
  })
  expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.ses_a)).toEqual(['t2', 't3'])
  // Cancelling by hand is not a result to review.
  act(() => {
    dispatch(event('turn.started', { turn_id: 't4', session_id: 'ses_a' }))
    dispatch(event('turn.cancelled', { turn_id: 't4', session_id: 'ses_a' }))
  })
  expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.ses_a)).toEqual(['t2', 't3'])
})

it('does not turn live terminals seen before the history load into baseline', () => {
  const engine = harness(false)
  const { dispatch } = engine.runtime.getState()
  useBoardStore.getState().addPane('ses_a')
  const view = render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  expect(useBoardAttentionStore.getState().sessions.ses_a).toBeUndefined()
  act(() => {
    dispatch(event('turn.started', { turn_id: 't1', session_id: 'ses_a' }))
    dispatch(event('turn.completed', { turn_id: 't1', session_id: 'ses_a', content: 'ok' }))
  })
  // History arrives later: t0 was already finished (baseline), t1 finished in front of us (unread).
  act(() => {
    dispatch({
      type: 'timeline/loaded',
      sessionId: 'ses_a',
      turns: [{ turn_id: 't0', session_id: 'ses_a', turn_index: 0, status: 'completed', started_at: '2026-09-15T09:00:00Z', completed_at: '2026-09-15T09:00:05Z', user_message: 'a', items: [], final_response: 'ok' }],
    })
  })
  view.rerender(<BoardHarness engine={{ ...engine, historyInfo: { ses_a: { total: 2, hasMore: false } } }}><BoardActivityController /></BoardHarness>)
  const session = useBoardAttentionStore.getState().sessions.ses_a
  expect(session.initialized).toBe(true)
  expect(session.turns.t0.state).toBe('baseline')
  expect(session.turns.t1.state).toBe('unread')
})

it('follows Normal chats too: a live result there counts as pending', () => {
  // Para el número de la barra de tareas: un chat fuera del board que termina
  // mientras miras otro queda pendiente, como en un panel.
  const engine = harness(true)
  const { dispatch } = engine.runtime.getState()
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  act(() => {
    dispatch(event('turn.started', { turn_id: 't1', session_id: 'ses_a' }))
    dispatch(event('turn.completed', { turn_id: 't1', session_id: 'ses_a', content: 'ok' }))
  })
  expect(useBoardAttentionStore.getState().sessions.ses_a.turns.t1.state).toBe('unread')
})

it('never counts the past of a chat whose history is not loaded', () => {
  const engine = harness(false)
  const { dispatch } = engine.runtime.getState()
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  act(() => {
    dispatch({
      type: 'timeline/loaded',
      sessionId: 'ses_a',
      turns: [{ turn_id: 't0', session_id: 'ses_a', turn_index: 0, status: 'completed', started_at: '2026-09-15T09:00:00Z', completed_at: '2026-09-15T09:00:05Z', user_message: 'a', items: [], final_response: 'ok' }],
    })
  })
  expect(useBoardAttentionStore.getState().sessions.ses_a).toBeUndefined()
})

it('#103: follows a chat the app never opened (a child, a scheduled task) from its first live result', () => {
  const engine = harness(false)
  const { dispatch } = engine.runtime.getState()
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  act(() => {
    dispatch({
      type: 'timeline/loaded',
      sessionId: 'ses_a',
      turns: [{ turn_id: 't0', session_id: 'ses_a', turn_index: 0, status: 'completed', started_at: '2026-09-15T09:00:00Z', completed_at: '2026-09-15T09:00:05Z', user_message: 'a', items: [], final_response: 'ok' }],
    })
  })
  act(() => {
    dispatch(event('turn.started', { turn_id: 't1', session_id: 'ses_a' }))
    dispatch(event('turn.completed', { turn_id: 't1', session_id: 'ses_a', content: 'ok' }))
  })
  const session = useBoardAttentionStore.getState().sessions.ses_a
  expect(session.initialized).toBe(true)
  expect(session.turns.t0.state).toBe('baseline')
  expect(unreadTurnIds(session)).toEqual(['t1'])
  // The next one is tracked like in any followed chat.
  act(() => {
    dispatch(event('turn.started', { turn_id: 't2', session_id: 'ses_a' }))
    dispatch(event('turn.completed', { turn_id: 't2', session_id: 'ses_a', content: 'ok' }))
  })
  expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.ses_a)).toEqual(['t1', 't2'])
})

it('#103: waits for a history that is loading instead of guessing', () => {
  const engine = { ...harness(false), historyPhases: { ses_a: 'loading' as const } }
  const { dispatch } = engine.runtime.getState()
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  act(() => {
    dispatch(event('turn.started', { turn_id: 't1', session_id: 'ses_a' }))
    dispatch(event('turn.completed', { turn_id: 't1', session_id: 'ses_a', content: 'ok' }))
  })
  expect(useBoardAttentionStore.getState().sessions.ses_a).toBeUndefined()
})

it('what ended in front of you in a server is still new when this computer starts again before its history arrives', () => {
  rememberSessionEngine('ses_a', 'srv_1')
  const engine = { ...harness(false), historyPhases: { ses_a: 'loading' as const }, engineGeneration: 1 }
  const { dispatch } = engine.runtime.getState()
  const view = render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  act(() => {
    dispatch(event('turn.started', { turn_id: 't1', session_id: 'ses_a' }))
    dispatch(event('turn.completed', { turn_id: 't1', session_id: 'ses_a', content: 'ok' }))
  })
  view.rerender(<BoardHarness engine={{ ...engine, engineGeneration: 2 }}><BoardActivityController /></BoardHarness>)
  view.rerender(<BoardHarness engine={{ ...engine, engineGeneration: 2, historyInfo: { ses_a: { total: 2, hasMore: false } } }}><BoardActivityController /></BoardHarness>)
  expect(useBoardAttentionStore.getState().sessions.ses_a.turns.t1.state).toBe('unread')
  resetEnvironmentsForTests()
})

it('#84: an unread result of a server that does not answer waits for it, and goes when it says the chat was deleted', async () => {
  const environment = (engine: string, state: 'ready' | 'stopped') => ({
    engine, name: engine, machineName: null, kind: engine === 'local' ? 'local' as const : 'remote' as const, state, environmentId: null, capabilities: {},
  })
  const before = useEnvironments.getState().environments
  useEnvironments.setState({ environments: [environment('local', 'ready'), environment('far', 'stopped')] })
  const deleted = vi.spyOn(engineApi, 'sessionGet').mockRejectedValue({ code: 'NOT_FOUND', message: 'Session not found' })
  useBoardAttentionStore.getState().hydrate({
    ses_far: { initialized: true, trackedActiveTurnIds: [], turns: { t1: { turnId: 't1', outcome: 'completed', state: 'unread', observedAt: NOW } } },
  } as never)
  try {
    const view = render(<BoardHarness engine={harness(true)}><BoardActivityController /></BoardHarness>)
    await waitFor(() => expect(deleted).toHaveBeenCalled())
    await act(async () => {})
    // This computer does not know it: that is not a deleted conversation.
    expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.ses_far)).toEqual(['t1'])
    // Each refresh of the list does not ask again.
    view.rerender(<BoardHarness engine={harness(true)}><BoardActivityController /></BoardHarness>)
    await act(async () => {})
    expect(deleted).toHaveBeenCalledTimes(1)
    act(() => useEnvironments.setState({ environments: [environment('local', 'ready'), environment('far', 'ready')] }))
    await waitFor(() => expect(useBoardAttentionStore.getState().sessions.ses_far).toBeUndefined())
    expect(deleted).toHaveBeenCalledWith('ses_far', 'far')
  } finally {
    deleted.mockRestore()
    useEnvironments.setState({ environments: before })
  }
})

it('#84: a turn that only compacted the context is not an unread result', () => {
  const engine = harness(true)
  const { dispatch } = engine.runtime.getState()
  dispatch({ type: 'timeline/loaded', sessionId: 'ses_a', turns: [] })
  useBoardStore.getState().addPane('ses_a')
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  act(() => {
    dispatch(event('turn.started', { turn_id: 't_compact', session_id: 'ses_a' }))
    dispatch(event('turn.completed', { turn_id: 't_compact', session_id: 'ses_a', kind: 'compaction', content: '' }))
  })
  const receipt = useBoardAttentionStore.getState().sessions.ses_a?.turns.t_compact
  expect(receipt?.state).toBe('seen')
})

it('#64: «Responder» from a system notification sends the text to that conversation, or steers it while it works', async () => {
  const steerTo = vi.fn(async () => true)
  const isBusy = vi.fn(() => false)
  const engine = engineFixture({ sessions, historyInfo: { ses_a: { total: 0, hasMore: false } }, steerTo, isBusy } as never)
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  await act(async () => { await Promise.resolve() })
  act(() => { mockPlatform.bridge.replyNotification({ target: { sessionId: 'ses_a', turnId: 't1' }, text: 'sí, adelante' }) })
  expect(engine.sendTo).toHaveBeenCalledWith('ses_a', 'sí, adelante')
  isBusy.mockReturnValue(true)
  act(() => { mockPlatform.bridge.replyNotification({ target: { sessionId: 'ses_a' }, text: 'y el logo en SVG' }) })
  expect(steerTo).toHaveBeenCalledWith('ses_a', 'y el logo en SVG')
})

it('a «Responder» that does not go waits in that conversation\'s box, below what was written, and a notice opens it', async () => {
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
  notificationSupport.canSend = true
  const sendTo = vi.fn(async () => false)
  const steerTo = vi.fn(async () => false)
  const isBusy = vi.fn(() => false)
  const selectSession = vi.fn(async () => {})
  const engine = engineFixture({ sessions, historyInfo: { ses_a: { total: 0, hasMore: false } }, sendTo, steerTo, isBusy, selectSession } as never)
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  await act(async () => { await Promise.resolve() })
  mockPlatform.bridge.sentNotifications.length = 0
  act(() => { mockPlatform.bridge.replyNotification({ target: { sessionId: 'ses_a' }, text: ' sí, adelante ' }) })
  await waitFor(() => expect(useComposerStore.getState().getDraft('ses_a').text).toBe('sí, adelante'))
  expect(mockPlatform.bridge.sentNotifications.at(-1)).toMatchObject({
    title: 'Tu respuesta no se envió',
    body: 'Quedó escrita en «Backend API». Ábrela para revisarla y enviarla.',
    target: { sessionId: 'ses_a' },
  })
  // Something written meanwhile is never overwritten: the next one goes below it.
  useComposerStore.getState().setTextFor('ses_a', 'mi borrador')
  isBusy.mockReturnValue(true)
  act(() => { mockPlatform.bridge.replyNotification({ target: { sessionId: 'ses_a' }, text: 'y el logo' }) })
  await waitFor(() => expect(useComposerStore.getState().getDraft('ses_a').text).toBe('mi borrador\n\ny el logo'))
  expect(steerTo).toHaveBeenCalledWith('ses_a', 'y el logo')
  // Its notice opens the conversation where the text waits.
  act(() => { mockPlatform.bridge.activateNotification({ sessionId: 'ses_a' }) })
  await waitFor(() => expect(selectSession).toHaveBeenCalledWith('ses_a'))
})

it('the app says that an answer was not sent when the system did not', async () => {
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
  notificationSupport.canSend = true
  const warning = vi.spyOn(toast, 'warning').mockReturnValue('kept')
  const selectSession = vi.fn(async () => {})
  const engine = engineFixture({ sessions, historyInfo: { ses_a: { total: 0, hasMore: false } }, sendTo: vi.fn(async () => false), isBusy: () => false, selectSession } as never)
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  await act(async () => { await Promise.resolve() })
  const reply = async (text: string) => {
    act(() => { mockPlatform.bridge.replyNotification({ target: { sessionId: 'ses_a' }, text }) })
    await waitFor(() => expect(useComposerStore.getState().getDraft('ses_a').text).toContain(text))
    await act(async () => { await Promise.resolve() })
  }
  await reply('sí, adelante')
  expect(warning).not.toHaveBeenCalled()

  mockPlatform.bridge.notificationSupport = { canSend: false, canActivateTarget: false }
  await reply('y el logo')
  await waitFor(() => expect(warning).toHaveBeenCalledTimes(1))
  expect(warning).toHaveBeenCalledWith('Tu respuesta no se envió', expect.objectContaining({ description: 'Quedó escrita en «Backend API». Ábrela para revisarla y enviarla.' }))
  const { action } = warning.mock.calls[0][1] as { action: { label: string; onClick: () => void } }
  expect(action.label).toBe('Abrir')
  act(() => action.onClick())
  await waitFor(() => expect(selectSession).toHaveBeenCalledWith('ses_a'))
  mockPlatform.bridge.notificationSupport = { canSend: true, canActivateTarget: true }
  warning.mockRestore()
})

it('a conversation that does not say its profile is pending in none, not in the default one', () => {
  const rows = [sessionFixture('ses_a', 'Backend API'), sessionFixture('ses_b', 'Docs', null, { rinari_profile_id: 'work' })]
  const engine = engineFixture({ sessions: rows, historyInfo: { ses_a: { total: 0, hasMore: false }, ses_b: { total: 0, hasMore: false } } })
  const { dispatch } = engine.runtime.getState()
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  act(() => {
    for (const { id } of rows) {
      dispatch({ type: 'timeline/loaded', sessionId: id, turns: [] })
      dispatch(event('turn.started', { turn_id: `t_${id}`, session_id: id }))
      dispatch(event('turn.completed', { turn_id: `t_${id}`, session_id: id, content: 'ok' }))
    }
  })
  const { bySession } = useSessionPendingStore.getState()
  expect(Object.fromEntries(Object.values(bySession).map((item) => [item.sessionId, item.profileId]))).toEqual({ ses_a: null, ses_b: 'work' })
})

it('the notice of a conversation that no list has opens it in its own profile, or says that it is gone', async () => {
  const before = useProfileStore.getState()
  const info = vi.spyOn(toast, 'info').mockReturnValue('gone')
  const activate = vi.fn(async () => true)
  useProfileStore.setState({ activeId: 'home', activate })
  const selectSession = vi.fn(async () => {})
  const engine = engineFixture({ sessions, historyInfo: { ses_a: { total: 0, hasMore: false } }, selectSession } as never)
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  await act(async () => { await Promise.resolve() })
  mockPlatform.invoke.mockImplementation(async (name: string, args: { reference?: string; session_id?: string }) => {
    if (name !== 'session_get') return {}
    if (JSON.stringify(args).includes('ses_gone')) throw { code: 'SESSION_NOT_FOUND', message: 'no such session' }
    return { session: sessionFixture('ses_run', 'Informe', null, { rinari_profile_id: 'work' }) }
  })
  try {
    act(() => { mockPlatform.bridge.activateNotification({ sessionId: 'ses_run', turnId: 't1' }) })
    await waitFor(() => expect(selectSession).toHaveBeenCalledWith('ses_run'))
    expect(activate.mock.calls).toEqual([['work', 'local']])
    expect(pendingReveal('ses_run')).toMatchObject({ turnId: 't1' })

    act(() => { mockPlatform.bridge.activateNotification({ sessionId: 'ses_gone', turnId: 't1' }) })
    await waitFor(() => expect(info).toHaveBeenCalledWith('Ya no existe: puede que se haya borrado o cerrado.'))
    expect(selectSession).toHaveBeenCalledTimes(1)
  } finally {
    mockPlatform.invoke.mockImplementation(async () => ({}))
    settleReveal('ses_run')
    resetSessionDirectoryForTests()
    useProfileStore.setState({ activeId: before.activeId, activate: before.activate })
    info.mockRestore()
  }
})

it('plan 0.4.6 RC-17: what Rinari on a server used here is not an unread result', () => {
  const engine = harness(true)
  const { dispatch } = engine.runtime.getState()
  dispatch({ type: 'timeline/loaded', sessionId: 'ses_a', turns: [] })
  useBoardStore.getState().addPane('ses_a')
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  const origin = { kind: 'environment', direct: { run_id: 'direct_1', tool: 'browser.click', arguments: {} }, environment: { id: 'env_srv', name: 'saturno' } }
  act(() => {
    dispatch(event('turn.started', { turn_id: 't_direct', session_id: 'ses_a', origin }))
    dispatch(event('turn.completed', { turn_id: 't_direct', session_id: 'ses_a', content: '{"ok": true}' }))
  })
  expect(engine.runtime.getState().timelines.t_direct.origin).toMatchObject({ kind: 'environment' })
  expect(useBoardAttentionStore.getState().sessions.ses_a?.turns.t_direct?.state).toBe('seen')
  // An errand another environment sent (no `direct`) is still a result to read.
  act(() => {
    dispatch(event('turn.started', { turn_id: 't_errand', session_id: 'ses_a', origin: { kind: 'environment', environment: { id: 'env_srv', name: 'saturno' }, request: 'x' } }))
    dispatch(event('turn.completed', { turn_id: 't_errand', session_id: 'ses_a', content: 'listo' }))
  })
  expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.ses_a)).toEqual(['t_errand'])
})

it('in Boards, clicking a system notice goes to the pane and to what it asked about', async () => {
  const selectSession = vi.fn(async () => {})
  const engine = engineFixture({ sessions, historyInfo: { ses_a: { total: 0, hasMore: false } }, selectSession } as never)
  useUIStore.getState().goBoard()
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  await act(async () => { await Promise.resolve() })
  try {
    act(() => { mockPlatform.bridge.activateNotification({ sessionId: 'ses_a', turnId: 't1', requestId: 'apr_1' }) })
    await waitFor(() => expect(pendingReveal('ses_a')).toMatchObject({ turnId: 't1', requestId: 'apr_1' }))
    expect(useUIStore.getState().view).toBe('board')
    expect(useBoardStore.getState().panes.map((pane) => pane.sessionId)).toEqual(['ses_a'])
    expect(selectSession).not.toHaveBeenCalled()
  } finally {
    settleReveal('ses_a')
    useUIStore.getState().goChat()
  }
})
