// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const { bridge } = installMockPlatform()
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const toastCalls: Array<{ text: string; options: Record<string, unknown> | undefined }> = []
vi.mock('sonner', () => {
  const fn = (text: string, options?: Record<string, unknown>) => { toastCalls.push({ text, options }) }
  return { toast: Object.assign(fn, { info: fn, success: fn, warning: fn, error: fn }) }
})
vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))

import { I18nProvider } from '../../i18n'
import { engineEventAction } from '../activity/turnTimelineReducer'
import { createRuntimeStore } from '../engine/runtimeStore'
import { useBoardStore, defaultBoard } from '../../stores/board'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useUIStore } from '../../stores/ui'
import { usePresenceStore } from '../../stores/presence'
import { useSessionDockStore } from '../../stores/sessionDock'
import { resetNotificationPrefsForTests, useNotificationPrefs } from '../../stores/notificationPrefs'
import { pendingReveal, settleReveal } from './boardCommands'
import { useBoardNotifications } from './useBoardNotifications'
import { NOTIFICATION_GROUP_WINDOW_MS, type SystemPermission } from '../../services/notificationPolicy'
import { notificationSupport } from '../../services/notifications'
import { refreshWindowAttentionForTests } from '../../hooks/useWindowAttention'

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!

function Harness({ runtime, memberKey, activeSessionId = '', systemPermission = 'unsupported' }: { runtime: ReturnType<typeof createRuntimeStore>; memberKey: string; activeSessionId?: string; systemPermission?: SystemPermission }) {
  useBoardNotifications({
    runtime,
    labelFor: (id) => (id === 'ses_a' ? 'Backend API' : id === 'ses_b' ? 'Docs' : id === 'ses_rinari' ? 'Rinari' : null),
    activeSessionId,
    systemPermission,
    memberKey,
  })
  return null
}

beforeEach(() => {
  vi.useFakeTimers()
  toastCalls.length = 0
  window.localStorage.clear()
  useBoardStore.getState().hydrate({ ...defaultBoard(), boardId: 'board_1' })
  useBoardAttentionStore.getState().hydrate({})
  useUIStore.setState({ view: 'chat' })
  resetNotificationPrefsForTests()
  useBoardStore.getState().addPane('ses_a')
  useBoardStore.getState().addPane('ses_b')
  useBoardAttentionStore.getState().initializeSessionAttention('ses_a', [])
  useBoardAttentionStore.getState().initializeSessionAttention('ses_b', [])
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('toasts a live unread result once, with a "go to pane" action, and never twice for the same turn', () => {
  const runtime = createRuntimeStore()
  render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" /></I18nProvider>)
  act(() => {
    useBoardAttentionStore.getState().observeTerminal('ses_a', 't1', 'completed', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  expect(toastCalls).toHaveLength(1)
  expect(toastCalls[0].text).toBe('«Backend API» finalizó.')
  expect((toastCalls[0].options?.action as { label: string }).label).toBe('Ir al panel')
  // Remount / re-scan: the receipt already carries the notification key.
  act(() => {
    useBoardAttentionStore.getState().markTurnSeen('ses_a', 't1')
    useBoardAttentionStore.getState().observeTerminal('ses_a', 't1', 'completed', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  expect(toastCalls).toHaveLength(1)
})

it('a turn that paused on a permission needs you; it did not just stop (A7)', () => {
  const runtime = createRuntimeStore()
  render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" /></I18nProvider>)
  const stop = (session_id: string, turn_id: string, reason: string) => {
    runtime.getState().dispatch(event('turn.started', { session_id, turn_id }))
    runtime.getState().dispatch(event('turn.stopped', { session_id, turn_id, reason, recoverable: true, details: { content: 'x' } }))
    useBoardAttentionStore.getState().observeTerminal(session_id, turn_id, 'stopped', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  }
  act(() => stop('ses_a', 't1', 'approval_expired'))
  act(() => stop('ses_b', 't2', 'loop'))
  expect(toastCalls.map((call) => call.text)).toEqual(['«Backend API» necesita tu intervención.', '«Docs» se detuvo.'])
})

it('groups a burst of terminals into one toast and ignores baseline history', () => {
  const runtime = createRuntimeStore()
  render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" /></I18nProvider>)
  act(() => {
    useBoardAttentionStore.getState().observeTerminal('ses_a', 't1', 'failed', 'live')
    useBoardAttentionStore.getState().observeTerminal('ses_b', 't2', 'completed', 'live')
    useBoardAttentionStore.getState().observeTerminal('ses_b', 't3', 'completed', 'history')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  expect(toastCalls).toHaveLength(1)
  expect(toastCalls[0].text).toBe('2 paneles finalizaron.')
})

it('two results of one conversation at once are one notice, about the last of them', () => {
  const runtime = createRuntimeStore()
  render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" /></I18nProvider>)
  act(() => {
    useBoardAttentionStore.getState().observeTerminal('ses_a', 't1', 'failed', 'live')
    useBoardAttentionStore.getState().observeTerminal('ses_a', 't2', 'completed', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  expect(toastCalls.map((call) => call.text)).toEqual(['«Backend API» finalizó.'])
  act(() => (toastCalls[0].options?.action as { onClick: () => void }).onClick())
  expect(pendingReveal('ses_a')).toEqual({ sessionId: 'ses_a', turnId: 't2' })
  settleReveal('ses_a')
})

describe('with the window behind, and a system that may not show the notice', () => {
  /** What the system says of each notice, when the test decides. */
  let answers: Array<(shown: boolean) => void> = []
  const answer = (shown: boolean) => act(async () => {
    for (const say of answers.splice(0)) say(shown)
    await vi.advanceTimersByTimeAsync(0)
  })
  const finish = (...results: Array<[sessionId: string, turnId: string]>) => act(() => {
    for (const [sessionId, turnId] of results) useBoardAttentionStore.getState().observeTerminal(sessionId, turnId, 'completed', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  const said = () => toastCalls.map((call) => call.text)

  beforeEach(() => {
    answers = []
    notificationSupport.canSend = true
    document.hasFocus = () => false
    refreshWindowAttentionForTests()
    vi.spyOn(bridge.notifications, 'send').mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
  })
  afterEach(() => {
    vi.restoreAllMocks()
    notificationSupport.canSend = false
  })

  it('the app gives the notice only when the system did not', async () => {
    const runtime = createRuntimeStore()
    render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" systemPermission="granted" /></I18nProvider>)
    finish(['ses_a', 't1'])
    expect(answers).toHaveLength(1)
    // Asked for: nobody knows yet, so it is not told twice.
    expect(said()).toEqual([])
    await answer(true)
    expect(said()).toEqual([])

    finish(['ses_b', 't2'])
    await answer(false)
    expect(said()).toEqual(['«Docs» finalizó.'])
    expect((toastCalls[0].options?.action as { label: string }).label).toBe('Ir al panel')
    // The system is not asked for the same one again.
    expect(answers).toHaveLength(0)
  })

  it('a request that still waits is told in the app; one answered meanwhile, and a result already read, are not', async () => {
    const runtime = createRuntimeStore()
    render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" systemPermission="granted" /></I18nProvider>)
    const ask = (session_id: string, turn_id: string, approval_id: string) => runtime.getState().dispatch(event('approval.requested', { turn_id, session_id, approval_id, capability: 'shell.exec', target: 'ls', risk: 'medium', description: 'run', choices: ['deny'] }))
    act(() => { ask('ses_a', 't1', 'apr_1'); ask('ses_b', 't2', 'apr_2') })
    finish(['ses_a', 't0'])
    expect(answers).toHaveLength(3)
    act(() => {
      runtime.getState().dispatch(event('approval.resolved', { turn_id: 't1', session_id: 'ses_a', approval_id: 'apr_1', decision: 'deny' }))
      useBoardAttentionStore.getState().markTurnSeen('ses_a', 't0')
    })
    await answer(false)
    expect(said()).toEqual(['«Docs» necesita tu intervención.'])
    act(() => (toastCalls[0].options?.action as { onClick: () => void }).onClick())
    expect(pendingReveal('ses_b')).toEqual({ sessionId: 'ses_b', turnId: 't2', requestId: 'apr_2' })
    settleReveal('ses_b')
  })

  it('several at once are told in the app too, without the ones read meanwhile', async () => {
    const runtime = createRuntimeStore()
    render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" systemPermission="granted" /></I18nProvider>)
    finish(['ses_a', 't1'], ['ses_b', 't2'])
    await answer(false)
    expect(said()).toEqual(['2 paneles finalizaron.'])

    finish(['ses_a', 't3'], ['ses_b', 't4'])
    act(() => useBoardAttentionStore.getState().markTurnSeen('ses_a', 't3'))
    await answer(false)
    expect(said()).toEqual(['2 paneles finalizaron.', '«Docs» finalizó.'])
    expect(answers).toHaveLength(0)
  })
})

it('suppresses the toast when the user is attending that session, and respects the toasts preference', () => {
  const runtime = createRuntimeStore()
  render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" /></I18nProvider>)
  useUIStore.setState({ view: 'board' })
  useBoardStore.getState().focusPane(useBoardStore.getState().panes[0].paneId)
  document.hasFocus = () => true
  refreshWindowAttentionForTests()
  act(() => {
    useBoardAttentionStore.getState().observeTerminal('ses_a', 't1', 'completed', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  expect(toastCalls).toHaveLength(0)
  useNotificationPrefs.getState().set({ toasts: false })
  act(() => {
    useBoardAttentionStore.getState().observeTerminal('ses_b', 't2', 'completed', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  expect(toastCalls).toHaveLength(0)
})

it('does not toast what ends in Rinari beside the chat in front, and does once that panel closes (plan 0.4.6 §11.1)', () => {
  const runtime = createRuntimeStore()
  usePresenceStore.setState({ sessionId: 'ses_rinari' })
  useBoardStore.getState().addPane('ses_rinari')
  useBoardAttentionStore.getState().initializeSessionAttention('ses_rinari', [])
  useSessionDockStore.getState().openView('ses_host', 'presence')
  render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b|r" activeSessionId="ses_host" /></I18nProvider>)
  document.hasFocus = () => true
  refreshWindowAttentionForTests()
  act(() => {
    useBoardAttentionStore.getState().observeTerminal('ses_rinari', 't1', 'completed', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  expect(toastCalls).toHaveLength(0)
  // Panel closed: the chat in front is another one, so it tells you.
  act(() => useSessionDockStore.getState().closeView('ses_host', 'presence'))
  act(() => {
    useBoardAttentionStore.getState().observeTerminal('ses_rinari', 't2', 'completed', 'live')
    vi.advanceTimersByTime(NOTIFICATION_GROUP_WINDOW_MS + 10)
  })
  expect(toastCalls).toHaveLength(1)
  expect(toastCalls[0].text).toContain('Rinari')
  usePresenceStore.setState({ sessionId: null })
})

it('a notice of a permission takes you to that permission, not to the last one', () => {
  const runtime = createRuntimeStore()
  render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" /></I18nProvider>)
  const ask = (turn_id: string, approval_id: string) => runtime.getState().dispatch(event('approval.requested', { turn_id, session_id: 'ses_b', approval_id, capability: 'shell.exec', target: 'ls', risk: 'medium', description: 'run', choices: ['deny'] }))
  act(() => { ask('t1', 'apr_1'); ask('t2', 'apr_2') })
  act(() => (toastCalls[0].options?.action as { onClick: () => void }).onClick())
  expect(useUIStore.getState().view).toBe('board')
  expect(pendingReveal('ses_b')).toEqual({ sessionId: 'ses_b', turnId: 't1', requestId: 'apr_1' })
  settleReveal('ses_b')
})

it('notifies new interventions by request id, once, in any conversation (#33)', () => {
  const runtime = createRuntimeStore()
  render(<I18nProvider lang="es"><Harness runtime={runtime} memberKey="a|b" /></I18nProvider>)
  act(() => {
    runtime.getState().dispatch(event('turn.started', { turn_id: 't1', session_id: 'ses_b' }))
    runtime.getState().dispatch(event('approval.requested', { turn_id: 't1', session_id: 'ses_b', approval_id: 'apr_1', capability: 'shell.exec', target: 'ls', risk: 'medium', description: 'run', choices: ['deny', 'allow_once'] }))
    runtime.getState().dispatch(event('approval.requested', { turn_id: 't1', session_id: 'ses_b', approval_id: 'apr_1', capability: 'shell.exec', target: 'ls', risk: 'medium', description: 'run', choices: ['deny', 'allow_once'] }))
    runtime.getState().dispatch(event('turn.started', { turn_id: 't9', session_id: 'ses_zzz' }))
    runtime.getState().dispatch(event('approval.requested', { turn_id: 't9', session_id: 'ses_zzz', approval_id: 'apr_9', capability: 'shell.exec', target: 'ls', risk: 'medium', description: 'run', choices: ['deny'] }))
  })
  // Fuera de Boards también avisa, con su propio texto.
  expect(toastCalls.map((call) => call.text)).toEqual(['«Docs» necesita tu intervención.', '«Otra conversación» te necesita.'])
  useNotificationPrefs.getState().set({ needsYou: false })
  act(() => {
    runtime.getState().dispatch(event('approval.requested', { turn_id: 't1', session_id: 'ses_b', approval_id: 'apr_2', capability: 'shell.exec', target: 'ls', risk: 'medium', description: 'run', choices: ['deny'] }))
  })
  expect(toastCalls).toHaveLength(2)
})
