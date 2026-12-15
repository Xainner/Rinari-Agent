// @vitest-environment jsdom
// Presencia (idea-presencia.md §3.5): su orbe va justo antes del intercambio de
// ahora, lo que dice ella sale como subtítulo y lo anterior se aleja.
import { installMockPlatform } from '../test/mockPlatform'
installMockPlatform()
import { act, cleanup, render, screen } from '@testing-library/react'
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
import { resetScrollAnchorsForTests } from '../features/engine/scrollAnchors'
import { BoardHarness, engineFixture, sessionFixture } from '../features/board/testUtils'
import SingleSessionView from '../features/engine/SingleSessionView'
import { engineEventAction } from '../features/activity/turnTimelineReducer'
import { resetPendingQuestionsForTests } from '../features/questions/usePendingQuestions'
import { useUIStore } from '../stores/ui'

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  useUIStore.setState({ autoFollow: true })
  resetScrollAnchorsForTests()
  window.localStorage.clear()
  resetPendingQuestionsForTests()
  useBoardStore.getState().hydrate(defaultBoard())
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
})
afterEach(cleanup)

function engineWithTurns(answers: string[]) {
  const engine = engineFixture({ sessions: [sessionFixture('ses_p', 'Rinari', null)], activeSession: 'ses_p' })
  const { dispatch } = engine.runtime.getState()
  answers.forEach((answer, index) => {
    const turnId = `t${index}`
    dispatch(event('turn.started', { turn_id: turnId, session_id: 'ses_p', occurred_at: NOW + index * 1_000, message: `pregunta ${index}` }))
    dispatch(event('model.content.completed', { turn_id: turnId, session_id: 'ses_p', model_call_id: `m${index}`, output_kind: 'final', content: answer, activity_seq: 1 }))
    dispatch(event('turn.completed', { turn_id: turnId, session_id: 'ses_p', occurred_at: NOW + index * 1_000 + 500 }))
  })
  return engine
}

const rows = (place: string) => [...document.querySelectorAll(`[data-presence-row="${place}"]`)]

it('puts her orb right before the exchange of now and lets the earlier ones recede', () => {
  const engine = engineWithTurns(['Hecho, te aviso.', 'Ya está el build.', 'Listo: ya suena en tu Chrome.'])
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} presence /></BoardHarness>)
  const orbs = screen.getAllByTestId('presence-orb')
  expect(orbs).toHaveLength(1)
  expect(rows('past')).toHaveLength(2)
  expect(rows('now')).toHaveLength(1)
  const now = rows('now')[0]
  // The orb opens the row of now, before your message and her answer.
  expect(now.firstElementChild).toBe(orbs[0])
  expect(now.textContent).toContain('pregunta 2')
  // What she says now is a subtitle; what she said before reads as always.
  expect(now.querySelector('[data-testid="spoken-text"]')?.textContent).toBe('Listo: ya suena en tu Chrome.')
  expect(rows('past').some((row) => row.querySelector('[data-testid="spoken-text"]'))).toBe(false)
  // Back in the conversation, the subtitle is already there: no word animates.
  expect(now.querySelectorAll('.spoken-w.is-new')).toHaveLength(0)
  expect(document.querySelector('.presence-scroll')).toBeTruthy()
})

it('says a reply that arrives while you look word by word', () => {
  const engine = engineWithTurns(['Hecho.'])
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} presence /></BoardHarness>)
  const { dispatch } = engine.runtime.getState()
  act(() => {
    dispatch(event('turn.started', { turn_id: 't9', session_id: 'ses_p', occurred_at: NOW + 9_000, message: '¿qué tengo hoy?' }))
  })
  act(() => {
    dispatch(event('model.content.completed', { turn_id: 't9', session_id: 'ses_p', model_call_id: 'm9', output_kind: 'final', content: 'Tres cosas pendientes hoy.', activity_seq: 1 }))
    dispatch(event('turn.completed', { turn_id: 't9', session_id: 'ses_p', occurred_at: NOW + 9_500 }))
  })
  const words = [...rows('now')[0].querySelectorAll('.spoken-w.is-new')] as HTMLElement[]
  expect(words.map((word) => word.textContent)).toEqual(['Tres', 'cosas', 'pendientes', 'hoy.'])
  expect(words.map((word) => word.style.animationDelay)).toEqual(['0ms', '45ms', '90ms', '135ms'])
})

it('keeps a long or formatted answer as markdown, even now', () => {
  const engine = engineWithTurns(['Pasos:\n\n- uno\n- dos'])
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} presence /></BoardHarness>)
  expect(document.querySelector('[data-testid="spoken-text"]')).toBeNull()
  expect(rows('now')[0].querySelector('li')?.textContent).toBe('uno')
})

it('is the plain chat outside Presencia', () => {
  const engine = engineWithTurns(['Hecho.', 'Listo.'])
  render(<BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>)
  expect(screen.queryByTestId('presence-orb')).toBeNull()
  expect(document.querySelector('[data-presence-row]')).toBeNull()
  expect(document.querySelector('[data-testid="spoken-text"]')).toBeNull()
})
