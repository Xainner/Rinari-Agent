// @vitest-environment jsdom
// One board per profile: what you see is what the bar, the shortcuts, the
// commands and the bell act on. The other profiles' panes keep being followed.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))
vi.mock('../workspace/WorkspaceView', () => ({
  default: ({ session }: { session: { id: string } | null }) => <div data-testid={`workspace-${session?.id ?? 'none'}`} />,
}))
const toastInfo = vi.fn()
const toastPlain = vi.fn()
vi.mock('sonner', async (original) => {
  const actual = await original<typeof import('sonner')>()
  return { ...actual, toast: Object.assign((...args: unknown[]) => toastPlain(...args), actual.toast, { info: (...args: unknown[]) => toastInfo(...args) }) }
})

import { engineApi } from '../../services/engine'
import { engineEventAction } from '../activity/turnTimelineReducer'
import { resetSessionQueuesForTests } from '../engine/sessionQueue'
import { useBoardStore, defaultBoard } from '../../stores/board'
import { unreadTurnIds, useBoardAttentionStore } from '../../stores/boardAttention'
import { useBoardStatusStore } from '../../stores/boardStatus'
import { useComposerStore } from '../../stores/composer'
import { useUIStore } from '../../stores/ui'
import { resetSessionDockForTests } from '../../stores/sessionDock'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import { useProfileStore } from '../profiles/profileStore'
import { sessionAttended } from '../sounds/SoundCoordinator'
import { refreshWindowAttentionForTests } from '../../hooks/useWindowAttention'
import { dispatchAction } from '../../services/actions'
import { collapseAllPanes, collapseFinishedPanes, collapseFocusedPane, expandAllPanes, expandPaneShortcut, markAllBoardResultsRead, toggleFocusMode } from './boardCommands'
import BoardActivityController from './BoardActivityController'
import BoardAttentionSection from './BoardAttentionSection'
import BoardView, { type BoardActions } from './BoardView'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  window.localStorage.clear()
  resetSessionDockForTests()
  resetPendingQuestionsForTests()
  resetSessionQueuesForTests()
  vi.spyOn(engineApi, 'queueList').mockResolvedValue({ session_id: '', queue: [], pending: 0, entries: [] })
  useProfileStore.setState({ activeId: 'work', profiles: [], loaded: true, activate: async (id) => { useProfileStore.setState({ activeId: id }); return true } })
  useBoardStore.getState().hydrate({ ...defaultBoard(), boardId: 'board_1' })
  useBoardAttentionStore.getState().hydrate({})
  useBoardStatusStore.getState().publish({})
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
  toastInfo.mockClear()
  toastPlain.mockClear()
})
afterEach(() => {
  cleanup()
  useProfileStore.setState({ activeId: null })
})

// Interleaved on purpose: the visible second pane is the fourth one stored.
const sessions = [
  sessionFixture('ses_h1', 'Recetas', null, { rinari_profile_id: 'home' }),
  sessionFixture('ses_w1', 'Informe', null, { rinari_profile_id: 'work' }),
  sessionFixture('ses_h2', 'Viaje', null, { rinari_profile_id: 'home' }),
  sessionFixture('ses_w2', 'Catálogo', null, { rinari_profile_id: 'work' }),
]
const everySession = [...sessions, sessionFixture('ses_w3', 'Carrito', null, { rinari_profile_id: 'work' })]

function mount() {
  const engine = engineFixture({ sessions: everySession, historyInfo: Object.fromEntries(everySession.map((row) => [row.id, { total: 0, hasMore: false }])) })
  const actions: { current: BoardActions } = { current: { addPane: () => {}, removePane: () => {} } }
  for (const row of sessions) useBoardStore.getState().addPane(row.id)
  render(
    <BoardHarness engine={engine}>
      <BoardActivityController />
      <BoardView actionsRef={actions} />
      <BoardAttentionSection labelFor={(id) => everySession.find((row) => row.id === id)?.title ?? id} goBoard={() => useUIStore.getState().goBoard()} onNavigate={() => {}} />
    </BoardHarness>,
  )
  return { engine, dispatch: engine.runtime.getState().dispatch, actions }
}

const board = () => useBoardStore.getState()
const paneOf = (sessionId: string) => board().panes.find((pane) => pane.sessionId === sessionId)!
const focusedSession = () => board().panes.find((pane) => pane.paneId === board().focusedPaneId)?.sessionId ?? null
const collapsed = () => board().panes.filter((pane) => pane.collapsed).map((pane) => pane.sessionId)
const sessionIds = () => board().panes.map((pane) => pane.sessionId)
const unread = (sessionId: string) => unreadTurnIds(useBoardAttentionStore.getState().sessions[sessionId])

function finish(dispatch: (action: ReturnType<typeof event>) => void, sessionId: string, turnId: string) {
  dispatch(event('turn.started', { turn_id: turnId, session_id: sessionId }))
  dispatch(event('turn.completed', { turn_id: turnId, session_id: sessionId, content: 'ok' }))
}

async function confirmRemoveAll(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Más acciones del board' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Quitar todos' }))
  return screen.findByRole('alertdialog')
}

it('counts, focuses and walks only the panes on screen', async () => {
  const { dispatch } = mount()
  const toolbar = screen.getByRole('toolbar', { name: 'Acciones del board' })
  expect(screen.queryByRole('region', { name: 'Recetas' })).toBeNull()
  expect(toolbar.textContent).toContain('2 paneles')
  act(() => dispatch(event('turn.started', { turn_id: 'th', session_id: 'ses_h1' })))
  // Another profile's work is followed, and never counted here.
  await waitFor(() => expect(useBoardStatusStore.getState().byPane[paneOf('ses_h1').paneId]?.kind).toBe('working'))
  expect(within(toolbar).queryByTestId('count-working')).toBeNull()
  act(() => dispatch(event('turn.started', { turn_id: 'tw', session_id: 'ses_w1' })))
  expect((await within(toolbar).findByTestId('count-working')).textContent).toBe('1 trabajando')

  fireEvent.keyDown(window, { key: '1', ctrlKey: true })
  expect(focusedSession()).toBe('ses_w1')
  fireEvent.keyDown(window, { key: '2', ctrlKey: true })
  expect(focusedSession()).toBe('ses_w2')
  fireEvent.keyDown(window, { key: '3', ctrlKey: true })
  expect(focusedSession()).toBe('ses_w2')

  // A permission waiting in another profile is not next here.
  act(() => dispatch(event('approval.requested', { turn_id: 'th', session_id: 'ses_h1', approval_id: 'apr_h', capability: 'shell.exec', target: 'ls', risk: 'medium', description: 'run', choices: ['deny', 'allow_once'] })))
  await waitFor(() => expect(useBoardStatusStore.getState().byPane[paneOf('ses_h1').paneId]?.kind).toBe('needs_you'))
  expect(within(toolbar).queryByTestId('count-needs-you')).toBeNull()
  act(() => dispatchAction('board-next-needs-you'))
  expect(focusedSession()).toBe('ses_w2')
  expect(toastInfo).toHaveBeenCalledWith('Nada te necesita', expect.anything())
  act(() => dispatch(event('approval.requested', { turn_id: 'tw', session_id: 'ses_w1', approval_id: 'apr_w', capability: 'shell.exec', target: 'ls', risk: 'medium', description: 'run', choices: ['deny', 'allow_once'] })))
  expect((await within(toolbar).findByTestId('count-needs-you')).textContent).toBe('1 te necesita')
  act(() => dispatchAction('board-next-needs-you'))
  expect(focusedSession()).toBe('ses_w1')
})

it('collapses, expands and focuses only the panes on screen', async () => {
  mount()
  act(() => collapseAllPanes())
  expect(collapsed()).toEqual(['ses_w1', 'ses_w2'])
  act(() => expandAllPanes())
  expect(collapsed()).toEqual([])
  expect(sessionIds().indexOf(focusedSession()!)).toBeGreaterThanOrEqual(0)

  act(() => { board().focusPane(paneOf('ses_w2').paneId); toggleFocusMode() })
  expect(collapsed()).toEqual(['ses_w1'])
  act(() => { toggleFocusMode() })
  expect(collapsed()).toEqual([])

  // «Collapse finished» leaves the focused one and every pane of another profile.
  await waitFor(() => expect(useBoardStatusStore.getState().byPane[paneOf('ses_w1').paneId]).toMatchObject({ kind: 'idle', queued: 0, pendingQuestions: 0 }))
  let result
  act(() => { result = collapseFinishedPanes() })
  expect(result).toEqual({ outcome: 'collapsed', count: 1 })
  expect(collapsed()).toEqual(['ses_w1'])
})

it('the keyboard never reaches a hidden pane, even when the focus was left on one', () => {
  mount()
  act(() => { board().setCollapsed(paneOf('ses_w2').paneId, true) })
  act(() => useBoardStore.setState({ focusedPaneId: paneOf('ses_h1').paneId, lastExpandedPaneId: paneOf('ses_h2').paneId }))
  let done
  act(() => { done = collapseFocusedPane() })
  expect(done).toBe(false)
  expect(collapsed()).toEqual(['ses_w2'])
  act(() => { done = expandPaneShortcut() })
  expect(done).toBe(true)
  expect(focusedSession()).toBe('ses_w2')
  expect(collapsed()).toEqual([])
})

it('«Quitar del board» does not touch a hidden focused pane, and the focus moves to a visible neighbour', () => {
  const { actions } = mount()
  act(() => useBoardStore.setState({ focusedPaneId: paneOf('ses_h1').paneId }))
  act(() => actions.current.removePane())
  expect(sessionIds()).toHaveLength(4)
  act(() => board().focusPane(paneOf('ses_w1').paneId))
  act(() => actions.current.removePane())
  // Its closest neighbours in the stored order are another profile's.
  expect(sessionIds()).toEqual(['ses_h1', 'ses_h2', 'ses_w2'])
  expect(focusedSession()).toBe('ses_w2')
})

it('«Marcar todos» leaves the unread results of another profile', async () => {
  const { dispatch } = mount()
  act(() => { finish(dispatch, 'ses_h1', 'th'); finish(dispatch, 'ses_w1', 'tw') })
  const toolbar = screen.getByRole('toolbar', { name: 'Acciones del board' })
  expect((await within(toolbar).findByTestId('count-unread')).textContent).toBe('1 con resultados sin leer')
  let marked
  act(() => { marked = markAllBoardResultsRead() })
  expect(marked).toBe(1)
  expect(unread('ses_w1')).toEqual([])
  expect(unread('ses_h1')).toEqual(['th'])
  expect(within(toolbar).queryByTestId('count-unread')).toBeNull()
})

it('«Quitar todos» removes the panes it asked about: not one added meanwhile, not another profile’s', async () => {
  mount()
  const user = userEvent.setup()
  const dialog = await confirmRemoveAll(user)
  expect(dialog.textContent).toContain('¿Quitar los 2 paneles del board?')
  act(() => { board().addPane('ses_w3') })
  await user.click(within(dialog).getByRole('button', { name: 'Quitar todos' }))
  await waitFor(() => expect(sessionIds()).toEqual(['ses_h1', 'ses_h2', 'ses_w3']))
  expect(focusedSession()).toBe('ses_w3')
})

it('«Quitar todos» removes nothing when the profile changed with the question open, and says so', async () => {
  mount()
  const user = userEvent.setup()
  const dialog = await confirmRemoveAll(user)
  act(() => useProfileStore.setState({ activeId: 'home' }))
  await user.click(within(dialog).getByRole('button', { name: 'Quitar todos' }))
  await waitFor(() => expect(toastInfo).toHaveBeenCalledWith('Cambiaste de perfil: no se quitó ningún panel.'))
  expect(sessionIds()).toEqual(['ses_h1', 'ses_w1', 'ses_h2', 'ses_w2'])
})

it('the question names a single pane in singular', async () => {
  mount()
  act(() => board().removePane(paneOf('ses_w2').paneId))
  const dialog = await confirmRemoveAll(userEvent.setup())
  expect(dialog.textContent).toContain('¿Quitar el panel del board?')
})

it('the bell keeps a pending pane of another profile, and going to it switches the profile first', async () => {
  const { dispatch } = mount()
  act(() => { finish(dispatch, 'ses_h1', 'th'); finish(dispatch, 'ses_w1', 'tw') })
  const bell = await screen.findByRole('list', { name: 'Pendientes del board' })
  // The visible ones first.
  expect(within(bell).getAllByRole('button').map((row) => row.textContent)).toEqual([expect.stringContaining('Informe'), expect.stringContaining('Recetas')])
  await userEvent.setup().click(within(bell).getByRole('button', { name: /Recetas/ }))
  await waitFor(() => expect(useProfileStore.getState().activeId).toBe('home'))
  await waitFor(() => expect(focusedSession()).toBe('ses_h1'))
  expect(screen.getByRole('region', { name: 'Recetas' })).toBeTruthy()
})

it('a notice of another profile brings its board on screen, at its pane', async () => {
  useUIStore.setState({ view: 'board' })
  const { engine, dispatch } = mount()
  act(() => finish(dispatch, 'ses_h1', 'th'))
  await waitFor(() => expect(toastPlain).toHaveBeenCalled())
  const { action } = toastPlain.mock.calls[0][1] as { action: { label: string; onClick: () => void } }
  expect(action.label).toBe('Ir')
  act(() => action.onClick())
  // Its own board comes up, at its pane; Normal is not touched.
  await waitFor(() => expect(focusedSession()).toBe('ses_h1'))
  expect(useProfileStore.getState().activeId).toBe('home')
  expect(useUIStore.getState().view).toBe('board')
  expect(engine.selectSession).not.toHaveBeenCalled()
})

it('a sound is not silenced by a pane nobody can see', () => {
  mount()
  useUIStore.setState({ view: 'board' })
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  refreshWindowAttentionForTests()
  expect(sessionAttended('ses_h1', '')).toBe(false)
  expect(sessionAttended('ses_w1', '')).toBe(true)
  focus.mockRestore()
  refreshWindowAttentionForTests()
})
