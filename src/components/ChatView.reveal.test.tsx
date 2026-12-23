// @vitest-environment jsdom
// Going to a turn, a permission or a question of a conversation: what was asked
// for waits until it is on screen, however late it gets there.
import { installMockPlatform } from '../test/mockPlatform'
installMockPlatform()
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { questions } = vi.hoisted(() => ({ questions: vi.fn() }))
vi.mock('../services/desktop', () => ({ desktopApi: { questions, readFile: vi.fn(), answer: vi.fn() } }))

const scrollToIndex = vi.fn()
/** The list of a slow computer has its rows and has not drawn them yet. */
const list = vi.hoisted(() => ({ drawing: true }))
vi.mock('virtua', async () => {
  const React = await import('react')
  const Virtualizer = React.forwardRef(function Virtualizer(
    { data, children }: { data: unknown[]; children: (row: never, index: number) => React.ReactNode },
    ref: React.ForwardedRef<unknown>,
  ) {
    React.useImperativeHandle(ref, () => ({ scrollToIndex, scrollOffset: 0, findItemIndex: () => 0, getItemOffset: () => 0 }))
    return <>{list.drawing ? data.map((row, index) => children(row as never, index)) : null}</>
  })
  return { Virtualizer }
})

import type { QuestionRequest } from '../services/desktop'
import { useComposerStore } from '../stores/composer'
import { useUIStore } from '../stores/ui'
import { engineEventAction } from '../features/activity/turnTimelineReducer'
import { pendingReveal, requestTurnReveal, settleReveal } from '../features/board/boardCommands'
import { BoardHarness, engineFixture, sessionFixture } from '../features/board/testUtils'
import { resetScrollAnchorsForTests } from '../features/engine/scrollAnchors'
import SingleSessionView from '../features/engine/SingleSessionView'
import type { EngineSession } from '../features/engine/useEngineSession'
import { resetPendingQuestionsForTests } from '../features/questions/usePendingQuestions'

const NOW = 1_700_000_000_000
const question = (id: string, turnId: string): QuestionRequest => ({
  request_id: id, session_id: 'ses_a', turn_id: turnId, status: 'pending',
  questions: [{ id: 'which', title: `¿Cuál carpeta? (${id})`, options: [{ label: 'Una' }, { label: 'Otra' }] }],
})

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  scrollToIndex.mockClear()
  questions.mockReset()
  questions.mockResolvedValue({ questions: [] })
  window.localStorage.clear()
  useUIStore.setState({ autoFollow: true })
  resetScrollAnchorsForTests()
  resetPendingQuestionsForTests()
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
  settleReveal('ses_a')
  list.drawing = true
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function mount(overrides: Partial<EngineSession> = {}) {
  const engine = engineFixture({ sessions: [sessionFixture('ses_a', 'Backend API')], activeSession: 'ses_a', ...overrides })
  const say = (name: string, payload: Record<string, unknown>) => engine.runtime.getState().dispatch(engineEventAction({ type: 'event', event: name, payload: { session_id: 'ses_a', ...payload } }, NOW)!)
  const answered = (from: number, to: number) => {
    for (let index = from; index < to; index += 1) {
      const turn = { turn_id: `t${index}` }
      say('turn.started', { ...turn, occurred_at: NOW + index * 1_000, message: `pregunta ${index}` })
      say('model.content.completed', { ...turn, model_call_id: `m${index}`, output_kind: 'final', content: `respuesta ${index}`, activity_seq: 1 })
      say('turn.completed', { ...turn, occurred_at: NOW + index * 1_000 + 500 })
    }
  }
  const view = (value: EngineSession) => <BoardHarness engine={value}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>
  let rerender: ((value: EngineSession) => void) | null = null
  return {
    engine, say, answered,
    show: () => { const mounted = render(view(engine)); rerender = (value) => mounted.rerender(view(value)) },
    update: (next: Partial<EngineSession>) => rerender!({ ...engine, ...next }),
  }
}

const composer = () => screen.getByRole('textbox', { name: /mensaje/i })
const card = (id: string) => document.querySelector<HTMLElement>(`[data-approval-id="${id}"]`)
const start = { align: 'start' }

it('a turn that is not in the loaded page is looked for in the earlier ones, one at a time', async () => {
  const loadEarlierFor = vi.fn(async () => {})
  const { answered, show, update } = mount({ historyInfo: { ses_a: { total: 10, hasMore: true } }, loadEarlierFor })
  answered(6, 9)
  requestTurnReveal({ sessionId: 'ses_a', turnId: 't1' })
  show()
  expect(loadEarlierFor).toHaveBeenCalledTimes(1)
  // Something else arrives meanwhile: the page that is on its way is not asked for again.
  act(() => answered(9, 10))
  expect(loadEarlierFor).toHaveBeenCalledTimes(1)
  // It was not in that page: the one before.
  act(() => answered(3, 6))
  update({ historyInfo: { ses_a: { total: 10, hasMore: true } } })
  expect(loadEarlierFor).toHaveBeenCalledTimes(2)
  expect(scrollToIndex).not.toHaveBeenCalledWith(expect.anything(), start)
  act(() => answered(0, 3))
  update({ historyInfo: { ses_a: { total: 10, hasMore: false } } })
  expect(scrollToIndex).toHaveBeenCalledWith(1, start)
  await waitFor(() => expect(pendingReveal('ses_a')).toBeNull())
  expect(loadEarlierFor).toHaveBeenCalledTimes(2)
})

it('a turn that is nowhere leaves the reader where they are, and nothing pending', () => {
  const { answered, show } = mount({ historyInfo: { ses_a: { total: 3, hasMore: false } } })
  answered(0, 3)
  requestTurnReveal({ sessionId: 'ses_a', turnId: 'gone' })
  show()
  expect(scrollToIndex).not.toHaveBeenCalledWith(expect.anything(), start)
  expect(pendingReveal('ses_a')).toBeNull()
})

it('writing something new drops what was still being looked for', async () => {
  const { answered, show } = mount({ historyInfo: { ses_a: { total: 10, hasMore: true } }, loadEarlierFor: vi.fn(async () => {}) })
  answered(6, 9)
  requestTurnReveal({ sessionId: 'ses_a', turnId: 't1' })
  show()
  expect(pendingReveal('ses_a')).not.toBeNull()
  fireEvent.change(composer(), { target: { value: 'otra cosa' } })
  fireEvent.keyDown(composer(), { key: 'Enter' })
  await waitFor(() => expect(pendingReveal('ses_a')).toBeNull())
})

it('a permission: its card comes on screen and takes the focus, never one of its answers', async () => {
  const { say, answered, show } = mount()
  answered(0, 2)
  say('turn.started', { turn_id: 't2', occurred_at: NOW + 2_000 })
  for (const id of ['a1', 'a2']) say('approval.requested', { turn_id: 't2', approval_id: id, capability: 'shell.exec', description: `correr ${id}`, choices: ['allow_once', 'deny'] })
  show()
  // The card is under the fold of the transcript.
  const scroller = document.querySelector<HTMLElement>('.overflow-y-auto')!
  let top = 0
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => { top = Math.max(0, value) } })
  const rect = (from: number, height: number) => ({ top: from, bottom: from + height, left: 0, right: 0, width: 0, height, x: 0, y: from, toJSON: () => ({}) })
  vi.spyOn(scroller, 'getBoundingClientRect').mockImplementation(() => rect(0, 600))
  vi.spyOn(card('a2')!, 'getBoundingClientRect').mockImplementation(() => rect(900 - top, 120))
  act(() => requestTurnReveal({ sessionId: 'ses_a', turnId: 't2', requestId: 'a2' }))
  await waitFor(() => expect(document.activeElement).toBe(card('a2')))
  expect(top).toBe(900)
  expect(card('a2')!.getAttribute('role')).toBe('group')
  // It was already drawn: no jump to the start of its turn first.
  expect(scrollToIndex).not.toHaveBeenCalledWith(expect.anything(), start)
  expect(pendingReveal('ses_a')).toBeNull()
})

it('a turn that waits is shown where it waits', async () => {
  const { say, show } = mount()
  say('turn.started', { turn_id: 't0' })
  say('approval.requested', { turn_id: 't0', approval_id: 'a1', capability: 'shell.exec', description: 'correr las pruebas' })
  show()
  // The click on a system notice only knows the turn.
  act(() => requestTurnReveal({ sessionId: 'ses_a', turnId: 't0' }))
  await waitFor(() => expect(document.activeElement).toBe(card('a1')))
})

it('a question nobody has told about yet: it is waited for, and takes the focus from the composer', async () => {
  let tell!: (value: { questions: QuestionRequest[] }) => void
  questions.mockImplementation(() => new Promise((resolve) => { tell = resolve }))
  const { say, answered, show } = mount()
  answered(0, 1)
  say('turn.started', { turn_id: 't1', occurred_at: NOW + 1_000 })
  requestTurnReveal({ sessionId: 'ses_a', turnId: 't0', waiting: true })
  show()
  expect(document.activeElement).toBe(composer())
  // Not known whether something waits: it does not go to the old result meanwhile.
  expect(scrollToIndex).not.toHaveBeenCalledWith(expect.anything(), start)
  await act(async () => tell({ questions: [question('q1', 't1')] }))
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: /¿Cuál carpeta\? \(q1\)/ })))
  expect(pendingReveal('ses_a')).toBeNull()
})

it('a question that was put aside opens again when it is asked for by its id', async () => {
  questions.mockResolvedValue({ questions: [question('q1', 't1'), question('q2', 't1')] })
  const { say, show } = mount()
  say('turn.started', { turn_id: 't1' })
  show()
  await screen.findByRole('heading', { name: /\(q2\)/ })
  fireEvent.click(screen.getAllByRole('button', { name: 'Minimizar preguntas' })[1])
  expect(screen.queryByRole('heading', { name: /\(q2\)/ })).toBeNull()
  act(() => requestTurnReveal({ sessionId: 'ses_a', requestId: 'q2' }))
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: /\(q2\)/ })))
})

it('what was answered meanwhile, in another window, leaves you at its turn', async () => {
  const { answered, show } = mount()
  answered(0, 3)
  requestTurnReveal({ sessionId: 'ses_a', turnId: 't1', requestId: 'q1' })
  show()
  await waitFor(() => expect(scrollToIndex).toHaveBeenCalledWith(1, start))
  await waitFor(() => expect(pendingReveal('ses_a')).toBeNull())
})

it('a row that takes long to be drawn is still gone to', async () => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const frames = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 80)))
  list.drawing = false
  const { answered, show, update } = mount()
  answered(0, 3)
  requestTurnReveal({ sessionId: 'ses_a', turnId: 't1' })
  show()
  now = 5_000
  await frames()
  expect(pendingReveal('ses_a')).toMatchObject({ turnId: 't1' })
  list.drawing = true
  update({})
  await frames()
  expect(pendingReveal('ses_a')).toBeNull()
})
