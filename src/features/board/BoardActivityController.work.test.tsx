// @vitest-environment jsdom
// What a word of one conversation makes the others do: nothing.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { questions, derived, counters } = vi.hoisted(() => ({
  questions: vi.fn(async (_sessionId: string): Promise<{ questions: unknown[] }> => ({ questions: [] })),
  derived: [] as string[],
  counters: { runtime: null as null | { subscribe: (listener: () => void) => () => void } },
}))
vi.mock('../../services/desktop', () => ({ desktopApi: { questions, readFile: vi.fn(), answer: vi.fn() } }))
vi.mock('../engine/sessionSelectors', async (original) => {
  const actual = await original<typeof import('../engine/sessionSelectors')>()
  return { ...actual, derivePaneStatus: (facts: Parameters<typeof actual.derivePaneStatus>[0]) => { derived.push(facts.sessionId); return actual.derivePaneStatus(facts) } }
})
vi.mock('../notifications/attentionIndicators', async (original) => {
  const actual = await original<typeof import('../notifications/attentionIndicators')>()
  return { ...actual, useAttentionIndicators: (...args: Parameters<typeof actual.useAttentionIndicators>) => { counters.runtime = args[0]; return actual.useAttentionIndicators(...args) } }
})

import { engineEventAction } from '../activity/turnTimelineReducer'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import { useBoardStore, defaultBoard } from '../../stores/board'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useBoardStatusStore } from '../../stores/boardStatus'
import BoardActivityController from './BoardActivityController'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const NOW = 1_700_000_000_000
const ids = ['ses_a', 'ses_b', 'ses_c']

beforeEach(() => {
  window.localStorage.clear()
  resetPendingQuestionsForTests()
  useBoardStore.getState().hydrate({ ...defaultBoard(), boardId: 'board_1' })
  useBoardAttentionStore.getState().hydrate({})
})
afterEach(cleanup)

async function mount() {
  const engine = engineFixture({ sessions: ids.map((id) => sessionFixture(id, id)), historyInfo: Object.fromEntries(ids.map((id) => [id, { total: 1, hasMore: false }])) })
  const say = (session_id: string, name: string, payload: Record<string, unknown> = {}) => act(() => engine.runtime.getState().dispatch(engineEventAction({ type: 'event', event: name, payload: { session_id, turn_id: `t-${session_id}`, ...payload } }, NOW)!))
  for (const id of ids) useBoardStore.getState().addPane(id)
  for (const id of ids) say(id, 'turn.started')
  render(<BoardHarness engine={engine}><BoardActivityController /></BoardHarness>)
  await act(async () => {})
  derived.length = 0
  return { engine, say, word: (id: string) => say(id, 'model.content.delta', { model_call_id: 'm', activity_seq: 1, delta: 'palabra ' }) }
}
const kindOf = (id: string) => useBoardStatusStore.getState().byPane[useBoardStore.getState().panes.find((pane) => pane.sessionId === id)!.paneId].kind

it('a word of one conversation only works out that one, and what it says is still right', async () => {
  const { say, word } = await mount()
  const others = () => ids.slice(1).map((id) => useBoardStatusStore.getState().byPane[useBoardStore.getState().panes.find((pane) => pane.sessionId === id)!.paneId])
  const before = others()
  word('ses_a')
  word('ses_a')
  expect(derived).toEqual(['ses_a', 'ses_a'])
  expect(others().every((status, index) => status === before[index])).toBe(true)

  say('ses_b', 'turn.failed', { error: { message: 'x' } })
  expect(new Set(derived.slice(2))).toEqual(new Set(['ses_b']))
  expect(ids.map(kindOf)).toEqual(['working', 'failed', 'working'])
  // What only this window knows of it moves it too.
  act(() => useBoardAttentionStore.getState().markAllSeen())
  expect(useBoardAttentionStore.getState().sessions.ses_b.turns['t-ses_b'].state).toBe('seen')
  expect(kindOf('ses_b')).toBe('failed')
})

it('the numbers outside the window are counted again for a turn, a permission or a question, not for a word', async () => {
  const { say, word } = await mount()
  const counted = vi.fn()
  const stop = counters.runtime!.subscribe(counted)
  word('ses_a')
  word('ses_b')
  expect(counted).not.toHaveBeenCalled()
  say('ses_a', 'approval.requested', { approval_id: 'ap1', capability: 'shell.exec' })
  expect(counted).toHaveBeenCalledTimes(1)
  say('ses_b', 'turn.completed')
  expect(counted).toHaveBeenCalledTimes(2)
  // The question is known a moment after its event: the next word already counts it.
  const asks = questions.mock.calls.length
  questions.mockResolvedValue({ questions: [{ request_id: 'q1', session_id: 'ses_c', turn_id: 't-ses_c', status: 'pending', questions: [] }] })
  const { refreshPendingQuestions } = await import('../questions/usePendingQuestions')
  await act(async () => refreshPendingQuestions('ses_c'))
  await waitFor(() => expect(questions.mock.calls.length).toBeGreaterThan(asks))
  word('ses_a')
  expect(counted).toHaveBeenCalledTimes(3)
  word('ses_a')
  expect(counted).toHaveBeenCalledTimes(3)
  stop()
  questions.mockResolvedValue({ questions: [] })
})
