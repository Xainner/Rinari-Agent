// @vitest-environment jsdom
// What reaches the taskbar, the tray and the sidebar from the conversations
// this window follows, not only from the ones it has seen work.
import { installMockPlatform } from '../../test/mockPlatform'
const { bridge } = installMockPlatform()
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { desktopApi } from '../../services/desktop'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useSessionReads } from '../../stores/sessionReads'
import { createRuntimeStore } from '../engine/runtimeStore'
import { signalOf, useAttentionIndicators, useSessionPendingStore } from './attentionIndicators'

const asked = vi.spyOn(desktopApi, 'questions')
const question = (session: string) => ({ id: `q_${session}`, session_id: session, status: 'pending', questions: [] }) as never

beforeEach(() => {
  asked.mockReset()
  useSessionReads.getState().reset()
  useBoardAttentionStore.getState().hydrate({})
})
afterEach(() => cleanup())

it('a question asked before this window listened counts as waiting for you, with nothing else known of that conversation', async () => {
  asked.mockImplementation(async (session) => ({ questions: session === 'asks' ? [question('asks')] : [] }))
  const runtime = createRuntimeStore()
  const view = renderHook(() => useAttentionIndicators(runtime, { ready: true, lang: 'es', liveSessionIds: ['asks', 'quiet'] }))
  await waitFor(() => expect(view.result.current).toEqual({ count: 1, category: 'needs_you', working: 0, pending: ['asks'] }))
  const pending = () => useSessionPendingStore.getState().bySession
  expect(signalOf(pending().asks)).toBe('needs_you')
  expect(pending().quiet).toBeUndefined()

  // Answered, here or in another window: it no longer waits.
  asked.mockResolvedValue({ questions: [] })
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'question.resolved', payload: { session_id: 'asks' } }))
  await waitFor(() => expect(view.result.current.count).toBe(0))
  expect(pending().asks).toBeUndefined()
})
