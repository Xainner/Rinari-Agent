// @vitest-environment jsdom
// From a folded pane, the bell or a notice you land on what was asked for,
// also when the pane has to be mounted first.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { questions } = vi.hoisted(() => ({ questions: vi.fn() }))
vi.mock('../../services/desktop', () => ({ desktopApi: { questions, readFile: vi.fn(), answer: vi.fn() } }))
vi.mock('../workspace/WorkspaceView', () => ({ default: () => null }))

const scrollToIndex = vi.fn()
vi.mock('virtua', async () => {
  const React = await import('react')
  const Virtualizer = React.forwardRef(function Virtualizer(
    { data, children }: { data: unknown[]; children: (row: never, index: number) => React.ReactNode },
    ref: React.ForwardedRef<unknown>,
  ) {
    React.useImperativeHandle(ref, () => ({ scrollToIndex, scrollOffset: 0, findItemIndex: () => 0, getItemOffset: () => 0 }))
    return <>{data.map((row, index) => children(row as never, index))}</>
  })
  return { Virtualizer }
})

import type { QuestionRequest } from '../../services/desktop'
import { resetEnvironmentsForTests } from '../../platform/environments'
import { defaultBoard, useBoardStore } from '../../stores/board'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useBoardStatusStore } from '../../stores/boardStatus'
import { resetSessionDockForTests } from '../../stores/sessionDock'
import { useSessionReads } from '../../stores/sessionReads'
import { useUIStore } from '../../stores/ui'
import { engineEventAction } from '../activity/turnTimelineReducer'
import { resetScrollAnchorsForTests } from '../engine/scrollAnchors'
import SingleSessionView from '../engine/SingleSessionView'
import type { EngineSession } from '../engine/useEngineSession'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import BoardActivityController from './BoardActivityController'
import BoardAttentionSection from './BoardAttentionSection'
import BoardView from './BoardView'
import { pendingReveal, settleReveal } from './boardCommands'
import { resetPanePreparationForTests } from './panePreparation'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const NOW = 1_700_000_000_000
const start = { align: 'start' }
const question: QuestionRequest = {
  request_id: 'q1', session_id: 'ses_a', turn_id: 't2', status: 'pending',
  questions: [{ id: 'which', title: '¿Cuál carpeta?', options: [{ label: 'Una' }, { label: 'Otra' }] }],
}

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  // Wide enough for a folded pane to be a column.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) { return this.classList.contains('board-canvas') ? 1_200 : 0 } })
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  scrollToIndex.mockClear()
  questions.mockReset()
  questions.mockResolvedValue({ questions: [] })
  window.localStorage.clear()
  useUIStore.setState({ view: 'board' })
  resetSessionDockForTests()
  resetPendingQuestionsForTests()
  resetPanePreparationForTests()
  resetEnvironmentsForTests()
  resetScrollAnchorsForTests()
  useSessionReads.setState({ marks: {} })
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: [{ paneId: 'p1', sessionId: 'ses_a' }, { paneId: 'p2', sessionId: 'ses_b' }] })
  useBoardStore.getState().setCollapsed('p1', true)
  useBoardAttentionStore.getState().hydrate({})
  useBoardStatusStore.getState().publish({})
  settleReveal('ses_a')
})
afterEach(() => {
  cleanup()
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
})

/** The app in small: the normal view or Boards, with the bell next to either. */
function Views() {
  const view = useUIStore((state) => state.view)
  return (
    <>
      <BoardActivityController />
      {view === 'board' ? <BoardView /> : <SingleSessionView onOpenProviders={() => {}} />}
      <BoardAttentionSection labelFor={(id) => (id === 'ses_a' ? 'Backend API' : 'Docs')} goBoard={() => useUIStore.getState().goBoard()} onNavigate={() => {}} />
    </>
  )
}

function mount(overrides: Partial<EngineSession> = {}) {
  const sessions = [sessionFixture('ses_a', 'Backend API'), sessionFixture('ses_b', 'Docs')]
  const engine = engineFixture({ sessions, activeSession: 'ses_a', ...overrides })
  const say = (name: string, payload: Record<string, unknown>) => act(() => engine.runtime.getState().dispatch(engineEventAction({ type: 'event', event: name, payload: { session_id: 'ses_a', ...payload } }, NOW)!))
  const view = (value: EngineSession) => <BoardHarness engine={value}><Views /></BoardHarness>
  const { rerender } = render(view(engine))
  // An answer from before, and the turn of now.
  say('turn.started', { turn_id: 't1', occurred_at: NOW })
  say('model.content.completed', { turn_id: 't1', model_call_id: 'm1', output_kind: 'final', content: 'Migré los pagos.', activity_seq: 1 })
  say('turn.completed', { turn_id: 't1', occurred_at: NOW + 500 })
  say('turn.started', { turn_id: 't2', occurred_at: NOW + 1_000 })
  return { say, update: (next: Partial<EngineSession>) => rerender(view({ ...engine, ...next })) }
}

const pane = () => screen.getByRole('region', { name: 'Backend API' })
const asked = () => within(pane()).getByRole('heading', { name: /¿Cuál carpeta\?/ })
const row = () => within(screen.getByRole('region', { name: 'Pendientes del board' })).getByRole('button', { name: /Backend API/ })

it('«Responder» in a folded pane takes you to the question, not to the composer nor to an older result', async () => {
  questions.mockImplementation(async (id: string) => ({ questions: id === 'ses_a' ? [question] : [] }))
  mount()
  fireEvent.click(await within(pane()).findByRole('button', { name: 'Responder' }))
  await waitFor(() => expect(document.activeElement).toBe(asked()))
  expect(scrollToIndex).not.toHaveBeenCalledWith(expect.anything(), start)
  expect(pendingReveal('ses_a')).toBeNull()
})

it('the bell, from the normal view of the same conversation: Boards shows the permission, though the view that leaves heard it first', async () => {
  useUIStore.setState({ view: 'chat' })
  const { say } = mount()
  say('approval.requested', { turn_id: 't2', approval_id: 'a1', capability: 'shell.exec', description: 'correr las pruebas', choices: ['allow_once', 'deny'] })
  fireEvent.click(await waitFor(row))
  expect(useUIStore.getState().view).toBe('board')
  await waitFor(() => expect((document.activeElement as HTMLElement).dataset.approvalId).toBe('a1'))
  expect(pane().contains(document.activeElement)).toBe(true)
})

it('the bell on a pane whose history is being read again: it goes to the result when it is there', async () => {
  const { say, update } = mount()
  act(() => useBoardAttentionStore.getState().markTurnSeen('ses_a', 't1'))
  say('turn.failed', { turn_id: 't2', error: { message: 'HTTP 500', code: 'MODEL_ERROR' } })
  await waitFor(row)
  // Its server came back a moment ago.
  update({ historyPhases: { ses_a: 'loading', ses_b: 'loaded' } })
  fireEvent.click(row())
  expect(pane().dataset.collapsed).toBeUndefined()
  expect(pendingReveal('ses_a')).toMatchObject({ turnId: 't2' })
  update({ historyPhases: { ses_a: 'loaded', ses_b: 'loaded' } })
  await waitFor(() => expect(scrollToIndex).toHaveBeenCalledWith(1, start))
  await waitFor(() => expect(pendingReveal('ses_a')).toBeNull())
})

it('«Ver fallo» takes you to the turn that failed, and expanding a pane that works does not move you', async () => {
  const { say } = mount()
  const peek = () => {
    fireEvent.keyDown(within(pane()).getByRole('button', { name: 'Expandir «Backend API»' }), { key: ' ', code: 'Space' })
    return within(screen.getByTestId('pane-peek'))
  }
  fireEvent.click(peek().getByRole('button', { name: 'Ver todo' }))
  expect(pendingReveal('ses_a')).toBeNull()
  act(() => useBoardStore.getState().setCollapsed('p1', true))
  say('turn.failed', { turn_id: 't2', error: { message: 'HTTP 500', code: 'MODEL_ERROR' } })
  fireEvent.click(peek().getByRole('button', { name: 'Ver fallo' }))
  await waitFor(() => expect(scrollToIndex).toHaveBeenCalledWith(1, start))
})
