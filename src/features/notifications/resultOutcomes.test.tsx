// @vitest-environment jsdom
// A result that ended in another environment, or with the app closed: its
// Engine only says it is unread, so it is asked how it ended.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { engineApi, type CommandError } from '../../services/engine'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useEnvironments } from '../../stores/environments'
import { useSessionReads } from '../../stores/sessionReads'
import { createRuntimeStore } from '../engine/runtimeStore'
import { signalOf, useAttentionIndicators, useSessionPendingStore } from './attentionIndicators'
import { OUTCOME_PUBLISH_MS, OUTCOME_RETRY_MS, resetResultOutcomesForTests } from './resultOutcomes'

const events = vi.spyOn(engineApi, 'sessionEvents')
const ended = (type: string, seq: number) => ({ session_id: 's', has_more: false, events: [{ id: 'e', seq, type, payload: {}, created_at: '', turn_id: 't' }] })

function environments(states: Record<string, string>) {
  useEnvironments.setState({
    environments: Object.entries(states).map(([engine, state]) => ({
      engine, name: null, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state, environmentId: null, capabilities: {},
    }) as never),
  })
}
const unread = (id: string, seq: number) => act(() => { useSessionReads.getState().apply([{ session_id: id, read_seq: 0, result_seq: seq }]) })
const signal = (id: string) => signalOf(useSessionPendingStore.getState().bySession[id])
const settle = (ms = OUTCOME_PUBLISH_MS) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  window.localStorage.clear()
  events.mockReset()
  resetResultOutcomesForTests()
  resetEnvironmentsForTests()
  useSessionReads.getState().reset()
  useBoardAttentionStore.getState().hydrate({})
  environments({ local: 'ready', srv: 'ready' })
  rememberSessionEngine('far', 'srv')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function indicators() {
  const runtime = createRuntimeStore()
  return renderHook(() => useAttentionIndicators(runtime, { ready: true, lang: 'es', liveSessionIds: [] }))
}

it('a far result that failed counts as failed, asked once and only for its last event', async () => {
  events.mockResolvedValue(ended('turn.failed', 12))
  const view = indicators()
  unread('far', 12)
  // Until the Engine answers it is unread, neither finished nor failed.
  expect(view.result.current).toMatchObject({ count: 1, category: 'other' })
  expect(signal('far')).toBe('unread')
  await settle()
  expect(view.result.current).toMatchObject({ count: 1, category: 'failed' })
  expect(signal('far')).toBe('failed')
  expect(events.mock.calls).toEqual([['far', 11, 1]])
  await settle(OUTCOME_RETRY_MS * 2)
  act(() => { useBoardAttentionStore.getState().hydrate({}) })
  expect(events).toHaveBeenCalledTimes(1)
})

it('one that finished counts as finished, and a newer result is asked again', async () => {
  events.mockResolvedValueOnce(ended('turn.completed', 12)).mockResolvedValueOnce(ended('turn.failed', 20))
  const view = indicators()
  unread('far', 12)
  await settle()
  expect(view.result.current.category).toBe('done')
  unread('far', 20)
  expect(view.result.current.category).toBe('other')
  await settle()
  expect(view.result.current.category).toBe('failed')
})

it('an environment that is offline is not asked; one that did not answer is asked again later, a deleted conversation is not', async () => {
  const view = indicators()
  environments({ local: 'ready', srv: 'stopped' })
  unread('far', 12)
  await settle()
  expect(events).not.toHaveBeenCalled()

  environments({ local: 'ready', srv: 'ready' })
  events.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(ended('turn.failed', 12))
  const again = () => act(() => { useBoardAttentionStore.getState().hydrate({}) })
  again()
  await settle()
  again()
  expect(events).toHaveBeenCalledTimes(1)
  expect(view.result.current.category).toBe('other')
  await settle(OUTCOME_RETRY_MS)
  again()
  await settle()
  expect(view.result.current.category).toBe('failed')

  events.mockReset()
  events.mockRejectedValue({ code: 'NOT_FOUND', message: 'Session not found' } as CommandError)
  unread('gone', 3)
  await settle(OUTCOME_RETRY_MS * 2)
  again()
  await settle()
  expect(events).toHaveBeenCalledTimes(1)
})
