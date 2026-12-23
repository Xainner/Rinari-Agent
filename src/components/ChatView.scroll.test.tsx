// @vitest-environment jsdom
// Doc 01 §4.4 / UX-06: al desmontar (colapsar un panel, cambiar de vista) se
// guarda un ancla de fila + desplazamiento y el modo de seguimiento; al volver
// se restaura tras hidratar las filas. Leer arriba nunca termina abajo.
import { installMockPlatform } from '../test/mockPlatform'
installMockPlatform()
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))

const scrollToIndex = vi.fn()
const handle = { scrollOffset: 0, scrollSize: 0, viewportSize: 0 }
vi.mock('virtua', async () => {
  const React = await import('react')
  const Virtualizer = React.forwardRef(function Virtualizer(
    { data, children }: { data: unknown[]; children: (row: never, index: number) => React.ReactNode },
    ref: React.ForwardedRef<unknown>,
  ) {
    React.useImperativeHandle(ref, () => ({
      scrollToIndex,
      get scrollOffset() { return handle.scrollOffset },
      // Filas de 100 px: el índice y el offset se derivan del scroll simulado.
      findItemIndex: (offset: number) => Math.min(data.length - 1, Math.floor(offset / 100)),
      getItemOffset: (index: number) => index * 100,
    }))
    return <>{data.map((row, index) => children(row as never, index))}</>
  })
  return { Virtualizer }
})

import { useBoardStore, defaultBoard } from '../stores/board'
import { useComposerStore } from '../stores/composer'
import { resetScrollAnchorsForTests, readScrollAnchor } from '../features/engine/scrollAnchors'
import { BoardHarness, engineFixture, sessionFixture } from '../features/board/testUtils'
import { pendingReveal, requestTurnReveal, settleReveal } from '../features/board/boardCommands'
import SingleSessionView from '../features/engine/SingleSessionView'
import { engineEventAction } from '../features/activity/turnTimelineReducer'
import { resetPendingQuestionsForTests } from '../features/questions/usePendingQuestions'
import { useUIStore } from '../stores/ui'

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!

class ResizeObserverStub {
  static instances: ResizeObserverStub[] = []
  targets: Element[] = []
  constructor(readonly callback: ResizeObserverCallback) { ResizeObserverStub.instances.push(this) }
  observe(target: Element) { this.targets.push(target) }
  unobserve() {}
  disconnect() { this.targets = [] }
  static resize(target: Element) {
    for (const observer of this.instances) if (observer.targets.includes(target)) {
      observer.callback([{ target } as ResizeObserverEntry], observer as unknown as ResizeObserver)
    }
  }
}

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  scrollToIndex.mockClear()
  handle.scrollOffset = 0
  ResizeObserverStub.instances = []
  useUIStore.setState({ autoFollow: true })
  resetScrollAnchorsForTests()
  window.localStorage.clear()
  resetPendingQuestionsForTests()
  useBoardStore.getState().hydrate(defaultBoard())
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
})
afterEach(cleanup)

it.each([true, false])('remeasures a folded transcript without a scroll event (auto-follow=%s)', async autoFollow => {
  useUIStore.setState({ autoFollow })
  const engine = engineWithTurns(10)
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  scrollTo(0)
  expect(screen.getByRole('button', { name: /final|bottom/i })).toBeTruthy()
  scrollToIndex.mockClear()
  const el = scroller()
  // Content shrinks, but still overflows: do not pull a reader down.
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 800 })
  await act(async () => {
    ResizeObserverStub.resize(el.firstElementChild!)
    await new Promise(resolve => requestAnimationFrame(resolve))
  })
  expect(screen.getByRole('button', { name: /final|bottom/i })).toBeTruthy()
  expect(scrollToIndex).not.toHaveBeenCalled()
  // The remaining content fits. Browsers need not emit `scroll` at top=0.
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 300 })
  await act(async () => {
    ResizeObserverStub.resize(el.firstElementChild!)
    await new Promise(resolve => requestAnimationFrame(resolve))
  })
  expect(screen.queryByRole('button', { name: /final|bottom/i })).toBeNull()
})

function engineWithTurns(count: number) {
  const engine = engineFixture({ sessions: [sessionFixture('ses_a', 'Backend API', 'proj_a')], activeSession: 'ses_a' })
  const { dispatch } = engine.runtime.getState()
  for (let index = 0; index < count; index += 1) {
    const turnId = `t${index}`
    dispatch(event('turn.started', { turn_id: turnId, session_id: 'ses_a', occurred_at: NOW + index * 1_000, message: `pregunta ${index}` }))
    dispatch(event('model.content.completed', { turn_id: turnId, session_id: 'ses_a', model_call_id: `m${index}`, output_kind: 'final', content: `respuesta ${index}`, activity_seq: 1 }))
    dispatch(event('turn.completed', { turn_id: turnId, session_id: 'ses_a', occurred_at: NOW + index * 1_000 + 500 }))
  }
  return engine
}

function scroller(): HTMLElement {
  return document.querySelector('.overflow-y-auto') as HTMLElement
}

/** Simula una posición de scroll: 10 filas de 100 px en un viewport de 300 px. */
function scrollTo(top: number) {
  const el = scroller()
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1_000 })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 300 })
  Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: top })
  handle.scrollOffset = top
  // Una persona mueve la rueda: solo un gesto apaga «seguir el final» (#88).
  fireEvent.wheel(el)
  fireEvent.scroll(el)
}

it('UX-06: collapsing while reading mid-history restores the same row and offset, not the end', () => {
  const engine = engineWithTurns(10)
  const first = render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  expect(screen.getByText('respuesta 9')).toBeTruthy()
  // El usuario sube a la mitad del historial: fila 4, 30 px dentro de ella.
  scrollTo(430)
  first.unmount()
  expect(readScrollAnchor('ses_a')).toEqual({ follow: false, rowId: 'timeline:t4', offset: 30 })

  scrollToIndex.mockClear()
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  expect(scrollToIndex).toHaveBeenCalledWith(4, { align: 'start', offset: 30 })
  expect(scrollToIndex).not.toHaveBeenCalledWith(9, expect.anything())
  expect(screen.getByRole('button', { name: /final|bottom/i })).toBeTruthy()
})

it('UX-06: a reader who was at the end keeps following the end after remounting', async () => {
  const engine = engineWithTurns(10)
  const first = render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  scrollTo(700)
  first.unmount()
  expect(readScrollAnchor('ses_a')).toEqual({ follow: true })

  scrollToIndex.mockClear()
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  expect(scrollToIndex).not.toHaveBeenCalledWith(4, expect.anything())
  // Ir al final va una vez por cuadro (#58).
  await vi.waitFor(() => expect(scrollToIndex).toHaveBeenCalledWith(9, { align: 'end' }))
})

it('an anchor whose row no longer exists falls back to the end once the transcript is loaded', () => {
  const engine = engineWithTurns(10)
  const first = render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  scrollTo(430)
  first.unmount()

  const rebuilt = engineWithTurns(3)
  scrollToIndex.mockClear()
  render(<BoardHarness engine={rebuilt}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  expect(scrollToIndex).not.toHaveBeenCalledWith(4, expect.anything())
  expect(scrollToIndex).toHaveBeenCalledWith(2, { align: 'end' })
})

it('FLOW-10: a turn reveal requested before the session mounts is applied when it does, and wins over "follow the end"', async () => {
  const engine = engineWithTurns(10)
  // «Ir al turno» desde Flujos: la petición llega mientras la app aún cambia de sesión.
  requestTurnReveal({ sessionId: 'ses_a', turnId: 't4' })
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  expect(scrollToIndex).toHaveBeenCalledWith(4, { align: 'start' })
  expect(screen.getByRole('button', { name: /final|bottom/i })).toBeTruthy()
  // Settled once it is on screen: the next time the conversation opens it does not go there again.
  await vi.waitFor(() => expect(pendingReveal('ses_a')).toBeNull())
})

it('FLOW-10: a queued reveal for another session is ignored and left for that session', () => {
  const engine = engineWithTurns(3)
  requestTurnReveal({ sessionId: 'ses_other', turnId: 't1' })
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  expect(scrollToIndex).not.toHaveBeenCalledWith(1, { align: 'start' })
  expect(pendingReveal('ses_other')).toEqual({ sessionId: 'ses_other', turnId: 't1' })
  settleReveal('ses_other')
})

/** Un `scroll` que provoca la lista al medir o crecer, sin gesto de nadie. */
function listScroll(top: number) {
  const el = scroller()
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1_000 })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 300 })
  Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: top })
  handle.scrollOffset = top
  fireEvent.scroll(el)
}

function sendFromComposer(text: string) {
  const box = screen.getByRole('textbox', { name: /mensaje|message/i })
  fireEvent.change(box, { target: { value: text } })
  fireEvent.keyDown(box, { key: 'Enter' })
}

it('sending while reading history jumps to the end once the Engine accepts the message', async () => {
  const engine = engineWithTurns(10)
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  scrollTo(430)
  scrollToIndex.mockClear()
  sendFromComposer('otra pregunta')
  await vi.waitFor(() => expect(engine.send).toHaveBeenCalled())
  await vi.waitFor(() => expect(scrollToIndex).toHaveBeenCalledWith(9, { align: 'end' }))
  expect(screen.queryByRole('button', { name: /final|bottom/i })).toBeNull()
})

it('after the jump only a gesture of the person stops following the end, not a scroll the list makes itself', async () => {
  const engine = engineWithTurns(10)
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  scrollTo(430)
  scrollToIndex.mockClear()
  sendFromComposer('otra pregunta')
  await vi.waitFor(() => expect(engine.send).toHaveBeenCalled())
  await vi.waitFor(() => expect(scrollToIndex).toHaveBeenCalledWith(9, { align: 'end' }))
  // The virtualizer re-measures rows while the reply arrives: a scroll event
  // that is not at the end must not switch following off.
  listScroll(430)
  expect(screen.queryByRole('button', { name: /final|bottom/i })).toBeNull()
  // The person scrolls up with the wheel: now it stops.
  fireEvent.wheel(scroller())
  scrollTo(200)
  expect(screen.getByRole('button', { name: /final|bottom/i })).toBeTruthy()
})

it('a refused send leaves the reader where they were', async () => {
  const engine = engineWithTurns(10)
  ;(engine.send as ReturnType<typeof vi.fn>).mockResolvedValue(false)
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  scrollTo(430)
  scrollToIndex.mockClear()
  sendFromComposer('no llega')
  await vi.waitFor(() => expect(engine.send).toHaveBeenCalled())
  await new Promise((resolve) => requestAnimationFrame(resolve))
  expect(scrollToIndex).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: /final|bottom/i })).toBeTruthy()
})

it('an explicit turn reveal during the send wins over the jump', async () => {
  const engine = engineWithTurns(10)
  let accept!: (ok: boolean) => void
  ;(engine.send as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise<boolean>((resolve) => { accept = resolve }))
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  scrollTo(430)
  sendFromComposer('mientras tanto')
  await vi.waitFor(() => expect(engine.send).toHaveBeenCalled())
  requestTurnReveal({ sessionId: 'ses_a', turnId: 't2' })
  scrollToIndex.mockClear()
  accept(true)
  await new Promise((resolve) => setTimeout(resolve, 20))
  await new Promise((resolve) => requestAnimationFrame(resolve))
  expect(scrollToIndex).not.toHaveBeenCalledWith(9, expect.anything())
})

it('#88: the reply growing under a reader at the end never stops the follow; a gesture does', async () => {
  const engine = engineWithTurns(10)
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  // The final answer grows 400 px between the program's scroll and its event.
  listScroll(300)
  expect(screen.queryByRole('button', { name: /final|bottom/i })).toBeNull()
  scrollToIndex.mockClear()
  await vi.waitFor(() => expect(scrollToIndex).toHaveBeenCalledWith(9, { align: 'end' }))
  // A click in the chat and then a wheel up: the person is reading now.
  fireEvent.pointerDown(scroller())
  fireEvent.pointerUp(window)
  scrollTo(100)
  expect(screen.getByRole('button', { name: /final|bottom/i })).toBeTruthy()
})

it('remounting with the history already loaded (Agency office → post) confirms the bottom for a few frames', async () => {
  const engine = engineWithTurns(10)
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  const el = scroller()
  // Virtua saltó con alturas estimadas y la lista sigue creciendo sin `scroll`
  // ni ResizeObserver: los cuadros siguientes llevan al fondo real.
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 300 })
  Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: 0 })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1_000 })
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)) })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1_400 })
  await act(async () => {
    for (let frame = 0; frame < 4; frame += 1) await new Promise(resolve => requestAnimationFrame(resolve))
  })
  expect(el.scrollTop).toBe(1_400)
})
