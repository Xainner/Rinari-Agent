// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))
vi.mock('../workspace/WorkspaceView', () => ({
  default: ({ session }: { session: { id: string } | null }) => <div data-testid={`workspace-${session?.id ?? 'none'}`} />,
}))

import { engineApi } from '../../services/engine'
import { engineEventAction } from '../activity/turnTimelineReducer'
import { resetSessionQueuesForTests } from '../engine/sessionQueue'
import { useBoardStore, defaultBoard } from '../../stores/board'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useBoardStatusStore } from '../../stores/boardStatus'
import { useComposerStore } from '../../stores/composer'
import { resetSessionDockForTests, useSessionDockStore } from '../../stores/sessionDock'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import BoardActivityController from './BoardActivityController'
import { collapseFinishedPanes } from './boardCommands'
import BoardView from './BoardView'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!

const queueList = vi.spyOn(engineApi, 'queueList')
const queued = (...messages: string[]) => ({
  session_id: '', queue: messages, pending: messages.length,
  entries: messages.map((message) => ({ message_id: null, message, state: 'queued' as const, origin: { kind: 'user' as const } })),
})

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  window.localStorage.clear()
  resetSessionDockForTests()
  resetPendingQuestionsForTests()
  resetSessionQueuesForTests()
  queueList.mockResolvedValue(queued())
  useBoardStore.getState().hydrate({ ...defaultBoard(), boardId: 'board_1' })
  useBoardAttentionStore.getState().hydrate({})
  useBoardStatusStore.getState().publish({})
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
})
afterEach(cleanup)

const sessions = [sessionFixture('ses_a', 'Backend API', 'proj_a'), sessionFixture('ses_b', 'Docs'), sessionFixture('ses_c', 'Infra')]

it('removes every pane after the app confirmation while preserving running sessions and drafts', async () => {
  const engine = engineFixture({ sessions, activeSession: 'ses_a', historyInfo: Object.fromEntries(sessions.map(row => [row.id, { total: 0, hasMore: false }])) })
  for (const row of sessions) useBoardStore.getState().addPane(row.id)
  useComposerStore.getState().setTextFor('ses_a', 'borrador pendiente')
  useSessionDockStore.getState().reveal('ses_a', 'files')
  render(<BoardHarness engine={engine}><BoardActivityController /><BoardView /></BoardHarness>)
  act(() => {
    engine.runtime.getState().dispatch(event('turn.started', { turn_id: 'running', session_id: 'ses_b' }))
    useBoardStore.getState().setFocusMode(true)
  })
  const runtime = engine.runtime.getState()
  // «Quitar todos» vive en el menú «⋯» de la barra (plan-boards B.4.3).
  await userEvent.click(screen.getByRole('button', { name: 'Más acciones del board' }))
  const item = await screen.findByRole('menuitem', { name: 'Quitar todos' })
  expect(item.title).toContain('Las conversaciones y su trabajo en curso se conservan')
  await userEvent.click(item)
  // Cancelar el diálogo de la app no toca el board.
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog.textContent).toContain('¿Quitar los 3 paneles del board?')
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(useBoardStore.getState().panes).toHaveLength(3)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Más acciones del board' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Quitar todos' }))
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Quitar todos' }))
  await waitFor(() => expect(useBoardStore.getState().panes).toEqual([]))
  expect(screen.queryByTestId('board-toolbar')).toBeNull()
  expect(screen.getByRole('button', { name: 'Añadir panel' })).toBeTruthy()
  expect(engine.closeSession).not.toHaveBeenCalled()
  expect(engine.cancelTurnFor).not.toHaveBeenCalled()
  expect(engine.setActiveSession).not.toHaveBeenCalled()
  expect(engine.runtime.getState()).toBe(runtime)
  expect(useComposerStore.getState().getDraft('ses_a').text).toBe('borrador pendiente')
  expect(useSessionDockStore.getState().layoutFor('ses_a')).toMatchObject({ visible: true, views: ['files'] })
  await userEvent.click(screen.getByRole('button', { name: 'Añadir conversación actual' }))
  expect(screen.getByRole('region', { name: 'Backend API' })).toBeTruthy()
  expect(screen.getByRole('textbox', { name: 'Mensaje' })).toHaveProperty('value', 'borrador pendiente')
})

it('collapses a pane into a 48px strip without its chat, and expands it back from the strip button', async () => {
  const engine = engineFixture({ sessions, historyInfo: { ses_a: { total: 0, hasMore: false }, ses_b: { total: 0, hasMore: false } } })
  useBoardStore.getState().addPane('ses_a')
  useBoardStore.getState().addPane('ses_b')
  render(<BoardHarness engine={engine}><BoardActivityController /><BoardView /></BoardHarness>)
  const user = userEvent.setup()
  const paneB = await screen.findByRole('region', { name: 'Docs' })
  await user.click(within(paneB).getByRole('button', { name: 'Colapsar panel' }))
  const strip = screen.getByRole('region', { name: 'Docs' })
  expect(strip.dataset.collapsed).toBe('true')
  expect(strip.style.width).toBe('48px')
  expect(within(strip).queryByRole('textbox', { name: 'Mensaje' })).toBeNull()
  expect(screen.queryByTestId('workspace-ses_b')).toBeNull()
  // Focus moved to the remaining expanded pane.
  expect(useBoardStore.getState().focusedPaneId).toBe(useBoardStore.getState().panes[0].paneId)
  // The strip keeps confirmed status and badges while collapsed.
  act(() => {
    engine.runtime.getState().dispatch(event('turn.started', { turn_id: 't1', session_id: 'ses_b' }))
  })
  expect(screen.getByRole('region', { name: 'Docs' }).dataset.status).toBe('working')
  act(() => {
    engine.runtime.getState().dispatch(event('turn.completed', { turn_id: 't1', session_id: 'ses_b', content: 'ok' }))
  })
  expect(within(screen.getByRole('region', { name: 'Docs' })).getByRole('status', { name: '1 resultados sin leer' })).toBeTruthy()
  await user.click(within(screen.getByRole('region', { name: 'Docs' })).getByRole('button', { name: 'Expandir «Docs»' }))
  const expanded = screen.getByRole('region', { name: 'Docs' })
  expect(expanded.dataset.collapsed).toBeUndefined()
  expect(within(expanded).getByRole('textbox', { name: 'Mensaje' })).toBeTruthy()
  expect(useBoardStore.getState().focusedPaneId).toBe(useBoardStore.getState().panes[1].paneId)
})

it('toolbar: counts by session, collapse finished, focus mode and expand all', async () => {
  const engine = engineFixture({ sessions, historyInfo: Object.fromEntries(sessions.map((row) => [row.id, { total: 0, hasMore: false }])) })
  for (const row of sessions) useBoardStore.getState().addPane(row.id)
  useBoardStore.getState().focusPane(useBoardStore.getState().panes[0].paneId)
  render(<BoardHarness engine={engine}><BoardActivityController /><BoardView /></BoardHarness>)
  const user = userEvent.setup()
  const toolbar = await screen.findByRole('toolbar', { name: 'Acciones del board' })
  expect(toolbar.textContent).toContain('3 paneles')
  act(() => {
    engine.runtime.getState().dispatch(event('turn.started', { turn_id: 'tb', session_id: 'ses_b' }))
    engine.runtime.getState().dispatch(event('turn.started', { turn_id: 'tc', session_id: 'ses_c' }))
    engine.runtime.getState().dispatch(event('turn.completed', { turn_id: 'tc', session_id: 'ses_c', content: 'ok' }))
  })
  expect(within(toolbar).getByTestId('count-working').textContent).toBe('1 trabajando')
  expect(within(toolbar).getByTestId('count-unread').textContent).toBe('1 con resultados sin leer')

  // In view: counters, «Ajustar a la vista» and «Añadir panel»; the rest in «⋯» (plan-boards B.4.3).
  expect(within(toolbar).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Ajustar a la vista', 'Más acciones del board', 'Añadir panel'])
  const menu = async () => user.click(within(toolbar).getByRole('button', { name: 'Más acciones del board' }))

  const collapsed = () => useBoardStore.getState().panes.filter((pane) => pane.collapsed).map((pane) => pane.sessionId)

  // Collapse finished: only the idle/done, unfocused panes with nothing pending
  // fold (ses_b is working, and nobody has read what ses_c answered).
  await menu()
  await user.click(await screen.findByRole('menuitem', { name: 'Colapsar terminados' }))
  expect(collapsed()).toEqual([])
  await menu()
  await user.click(await screen.findByRole('menuitem', { name: 'Marcar todos los resultados como leídos' }))
  expect(within(toolbar).queryByTestId('count-unread')).toBeNull()
  await menu()
  await user.click(await screen.findByRole('menuitem', { name: 'Colapsar terminados' }))
  expect(collapsed()).toEqual(['ses_c'])

  await menu()
  await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Modo foco' }))
  expect(useBoardStore.getState().focusMode).toBe(true)
  expect(collapsed()).toEqual(['ses_b', 'ses_c'])
  // In focus mode a «Modo foco» button stays in view to leave it in one gesture.
  expect(within(toolbar).getByRole('button', { name: 'Modo foco' }).getAttribute('aria-pressed')).toBe('true')
  await menu()
  expect((await screen.findByRole('menuitem', { name: 'Colapsar terminados' })).getAttribute('aria-disabled')).toBe('true')

  await user.click(await screen.findByRole('menuitem', { name: 'Expandir todo' }))
  expect(useBoardStore.getState().focusMode).toBe(false)
  expect(useBoardStore.getState().panes.some((pane) => pane.collapsed)).toBe(false)
})

it('folds by itself only what is known to be finished: a message in its queue, or a queue nobody told about, keeps it open', async () => {
  const waiting = [...sessions, sessionFixture('ses_d', 'Pagos')]
  queueList.mockImplementation(async (id) => { if (id === 'ses_c') throw new Error('unknown method'); return id === 'ses_b' ? queued('y ahora las pruebas') : queued() })
  const engine = engineFixture({ sessions: waiting, historyInfo: Object.fromEntries(waiting.map((row) => [row.id, { total: 0, hasMore: false }])) })
  for (const row of waiting) useBoardStore.getState().addPane(row.id)
  useBoardStore.getState().focusPane(useBoardStore.getState().panes[0].paneId)
  render(<BoardHarness engine={engine}><BoardActivityController /><BoardView /></BoardHarness>)
  const status = (index: number) => useBoardStatusStore.getState().byPane[useBoardStore.getState().panes[index].paneId]
  await waitFor(() => expect([status(1).queued, status(2).queued, status(3).queued]).toEqual([1, null, 0]))
  await waitFor(() => expect(status(3)).toMatchObject({ kind: 'idle', availability: 'ready', pendingQuestions: 0 }))
  let result
  act(() => { result = collapseFinishedPanes() })
  expect(result).toEqual({ outcome: 'collapsed', count: 1 })
  expect(useBoardStore.getState().panes.filter((pane) => pane.collapsed).map((pane) => pane.sessionId)).toEqual(['ses_d'])
})

it('anima plegar y desplegar solo cuando cambian, no al montar', async () => {
  const engine = engineFixture({ sessions, activeSession: 'ses_a', historyInfo: Object.fromEntries(sessions.map(row => [row.id, { total: 0, hasMore: false }])) })
  useBoardStore.getState().addPane('ses_a')
  const { container } = render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  const pane = await waitFor(() => { const el = container.querySelector('.session-pane'); expect(el).toBeTruthy(); return el! })
  expect(pane.getAttribute('data-motion')).toBeNull()
  await userEvent.setup().click(within(pane as HTMLElement).getByRole('button', { name: 'Colapsar panel' }))
  const strip = await waitFor(() => { const el = container.querySelector('[data-collapsed]'); expect(el).toBeTruthy(); return el! as HTMLElement })
  expect(strip.getAttribute('data-motion')).toBe('collapse')
  expect(strip.style.getPropertyValue('--fold-from')).toMatch(/px$/)
  await userEvent.setup().click(within(strip).getAllByRole('button')[0])
  const again = await waitFor(() => { const el = container.querySelector('.session-pane'); expect(el).toBeTruthy(); return el! })
  expect(again.getAttribute('data-motion')).toBe('expand')
})
