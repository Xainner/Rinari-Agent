// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const host = installMockPlatform()
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { SESSION_REFRESH_DEBOUNCE_MS, SESSION_REFRESH_MAX_WAIT_MS, useTurnRuntime } from './useTurnRuntime'
import { resetNotificationCenterForTests, useNotificationCenter } from '../../stores/notificationCenter'
import { resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'

function emit(event: string, payload: Record<string, unknown>) {
  host.bridge.emitEngineEvent({ type: 'event', event, payload })
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('coalesces session-list refreshes from a burst of events into one call', async () => {
  const onSessionsChanged = vi.fn()
  const hook = renderHook(() => useTurnRuntime({ onSessionsChanged }))
  await act(async () => {
    await Promise.resolve()
  })
  act(() => {
    for (const session of ['A', 'B', 'C']) {
      emit('turn.started', { turn_id: `t-${session}`, session_id: session })
      emit('turn.completed', { turn_id: `t-${session}`, session_id: session })
    }
  })
  expect(onSessionsChanged).not.toHaveBeenCalled()
  act(() => {
    vi.advanceTimersByTime(SESSION_REFRESH_DEBOUNCE_MS)
  })
  expect(onSessionsChanged).toHaveBeenCalledTimes(1)
  // The reducer still applied every event immediately.
  expect(hook.result.current.store.getState().timelines['t-C']?.status).toBe('completed')
})

it('never waits longer than the maximum window while events keep arriving', () => {
  const onSessionsChanged = vi.fn()
  renderHook(() => useTurnRuntime({ onSessionsChanged }))
  act(() => {
    vi.runOnlyPendingTimers()
  })
  const step = SESSION_REFRESH_DEBOUNCE_MS - 10
  let elapsed = 0
  act(() => {
    while (elapsed <= SESSION_REFRESH_MAX_WAIT_MS + step) {
      emit('turn.completed', { turn_id: `t-${elapsed}`, session_id: 'A' })
      vi.advanceTimersByTime(step)
      elapsed += step
    }
  })
  expect(onSessionsChanged.mock.calls.length).toBeGreaterThanOrEqual(1)
  expect(onSessionsChanged.mock.calls.length).toBeLessThanOrEqual(2)
})

it('stops the listener and pending timers on unmount', async () => {
  const onSessionsChanged = vi.fn()
  const hook = renderHook(() => useTurnRuntime({ onSessionsChanged }))
  await act(async () => {
    await Promise.resolve()
  })
  act(() => {
    emit('turn.completed', { turn_id: 't', session_id: 'A' })
  })
  hook.unmount()
  act(() => {
    vi.advanceTimersByTime(SESSION_REFRESH_MAX_WAIT_MS)
  })
  expect(onSessionsChanged).not.toHaveBeenCalled()
  emit('turn.completed', { turn_id: 'after-unmount', session_id: 'A' })
  expect(onSessionsChanged).not.toHaveBeenCalled()
})

it('puts what a stopped turn did not read back in its draft, ahead of what you typed', async () => {
  cleanup() // Earlier hooks are still mounted; the app has one runtime.
  const { useComposerStore } = await import('../../stores/composer')
  useComposerStore.getState().setTextFor('S', 'lo que escribía')
  renderHook(() => useTurnRuntime({ onSessionsChanged: vi.fn() }))
  await act(async () => {
    await Promise.resolve()
  })
  act(() => {
    emit('steer.returned', { turn_id: 't', session_id: 'S', messages: ['uno', 'dos'], reason: 'cancelled' })
  })
  expect(useComposerStore.getState().getDraft('S').text).toBe('uno\n\ndos\n\nlo que escribía')
})

it('refreshes the session list when the Engine stores a title and on every turn end', () => {
  for (const name of ['session.renamed', 'turn.failed', 'turn.cancelled']) {
    const onSessionsChanged = vi.fn()
    const hook = renderHook(() => useTurnRuntime({ onSessionsChanged }))
    act(() => {
      vi.runOnlyPendingTimers()
    })
    onSessionsChanged.mockClear()
    act(() => {
      emit(name, { turn_id: 't1', session_id: 'A', title: 'Poema francés sobre los huskies', source: 'generated' })
      vi.advanceTimersByTime(SESSION_REFRESH_DEBOUNCE_MS)
    })
    expect(onSessionsChanged, name).toHaveBeenCalledTimes(1)
    hook.unmount()
  }
})

it('reading again what an Engine waits for closes the «te necesita» whose permissions no longer wait', async () => {
  resetNotificationCenterForTests()
  const push = useNotificationCenter.getState().push
  push({ id: 'run:gone', module: 'schedules', title: 'Backup: te necesita', needsYou: true, at: 1, waitingFor: { engine: 'local', approvals: ['apr_gone'] } })
  push({ id: 'run:still', module: 'schedules', title: 'Radar: te necesita', needsYou: true, at: 1, waitingFor: { engine: 'local', approvals: ['apr_still'] } })
  const commands = host.invoke.getMockImplementation()
  host.invoke.mockImplementation(async (name: string) => {
    if (name === 'snapshot_get') return { snapshot: { active_turns: [], pending_approvals: [] } }
    if (name === 'approval_list') return { approvals: [{ approval_id: 'apr_still', session_id: 'ses_1', status: 'pending' }] }
    return {}
  })
  const hook = renderHook(() => useTurnRuntime({ onSessionsChanged: () => {} }))
  await act(async () => { await hook.result.current.restoreSnapshot('local') })
  expect(useNotificationCenter.getState().items.map((item) => item.id)).toEqual(['run:still'])
  host.invoke.mockImplementation(commands ?? (async () => ({})))
  resetNotificationCenterForTests()
})

it('an answer nobody waits for any more: the request says what became of it, and stops asking', async () => {
  cleanup()
  const commands = host.invoke.getMockImplementation()
  const turn = (items: unknown[]) => ({ turn_id: 't1', session_id: 'ses_1', turn_index: 0, status: 'running', items })
  const requested = { event: 'approval.requested', approval_id: 'apr_1', activity_seq: 1, capability: 'shell.exec' }
  let reachable = false
  let answer: () => unknown = () => { throw { code: 'APPROVAL_NOT_FOUND', message: 'Unknown approval: apr_1.' } }
  host.invoke.mockImplementation(async (name: string) => {
    if (name === 'approval_resolve') return answer()
    if (name === 'approval_list' && !reachable) throw { code: 'ENGINE_UNAVAILABLE', message: 'offline' }
    if (name === 'approval_list') return { approvals: [] }
    if (name === 'session_timeline') return { session_id: 'ses_1', turns: [turn([requested, { event: 'approval.resolved', approval_id: 'apr_1', activity_seq: 1, decision: 'allow_once' }])] }
    return {}
  })
  const { result } = renderHook(() => useTurnRuntime({ onSessionsChanged: () => {} }))
  await act(async () => { await Promise.resolve() })
  const ask = () => act(() => emit('approval.requested', { turn_id: 't1', session_id: 'ses_1', approval_id: 'apr_1', activity_seq: 1, capability: 'shell.exec' }))
  const shown = () => ({
    waiting: result.current.store.getState().approvals.map((item) => item.status),
    card: result.current.store.getState().timelines.t1.items.map((item) => (item as { status?: string }).status),
    turn: result.current.store.getState().timelines.t1.status,
  })
  ask()
  // Nothing says what became of it: it can be answered again.
  await act(async () => { await result.current.resolveApproval('apr_1', 'deny') })
  expect(shown()).toEqual({ waiting: ['pending'], card: ['pending'], turn: 'approval' })

  reachable = true
  await act(async () => { await result.current.resolveApproval('apr_1', 'deny') })
  expect(shown()).toEqual({ waiting: [], card: ['allowed'], turn: 'running' })

  // It lapsed while the answer was on its way.
  act(() => result.current.store.getState().reset())
  ask()
  answer = () => ({ status: 'expired', approval_id: 'apr_1', decision: 'deny' })
  await act(async () => { await result.current.resolveApproval('apr_1', 'allow_once') })
  expect(shown().waiting).toEqual([])
  host.invoke.mockImplementation(commands ?? (async () => ({})))
})

it('settles the «te necesita» of the Engine it asked, also when the one in view changes meanwhile', async () => {
  resetNotificationCenterForTests()
  resetEnvironmentsForTests()
  const push = useNotificationCenter.getState().push
  push({ id: 'run:here', module: 'schedules', title: 'Backup: te necesita', needsYou: true, at: 1, waitingFor: { engine: 'local', approvals: ['apr_here'] } })
  push({ id: 'run:srv', module: 'schedules', title: 'Radar: te necesita', needsYou: true, at: 1, waitingFor: { engine: 'srv', approvals: ['apr_srv'] } })
  const commands = host.invoke.getMockImplementation()
  host.invoke.mockImplementation(async (name: string) => {
    if (name === 'snapshot_get') return { snapshot: { active_turns: [], pending_approvals: [] } }
    // This computer's Engine answers that nothing waits, while the owner switches to the server.
    if (name === 'approval_list') { setContextEngine('srv'); return { approvals: [] } }
    return {}
  })
  const hook = renderHook(() => useTurnRuntime({ onSessionsChanged: () => {} }))
  await act(async () => { await hook.result.current.restoreSnapshot() })
  expect(useNotificationCenter.getState().items.map((item) => item.id)).toEqual(['run:srv'])
  host.invoke.mockImplementation(commands ?? (async () => ({})))
  resetEnvironmentsForTests()
  resetNotificationCenterForTests()
})
