// @vitest-environment jsdom
// Adding what is already on the board takes you to its pane, where you can see it.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))
vi.mock('../workspace/WorkspaceView', () => ({ default: () => null }))
const toastInfo = vi.fn()
const toastWarning = vi.fn()
vi.mock('sonner', async (original) => {
  const actual = await original<typeof import('sonner')>()
  return { ...actual, toast: Object.assign(vi.fn(), actual.toast, { info: (...args: unknown[]) => toastInfo(...args), warning: (...args: unknown[]) => toastWarning(...args) }) }
})

import { defaultBoard, useBoardStore } from '../../stores/board'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useComposerStore } from '../../stores/composer'
import { useUIStore } from '../../stores/ui'
import { resetSessionDockForTests } from '../../stores/sessionDock'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import { useProfileStore } from '../profiles/profileStore'
import { openDraftOnBoard, openOnBoard } from './boardCommands'
import BoardView from './BoardView'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const scrolled: string[] = []
const board = () => useBoardStore.getState()
const paneOf = (sessionId: string) => board().panes.find((pane) => pane.sessionId === sessionId)!
const pointedAt = () => [...document.querySelectorAll<HTMLElement>('[data-pointed]')].map((element) => element.dataset.paneId)

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  Element.prototype.scrollIntoView = function (this: HTMLElement) { if (this.dataset.paneId) scrolled.push(this.dataset.paneId) }
  window.localStorage.clear()
  resetSessionDockForTests()
  resetPendingQuestionsForTests()
  useUIStore.setState({ lang: 'es' })
  useProfileStore.setState({ activeId: null })
  board().hydrate(defaultBoard())
  useBoardAttentionStore.getState().hydrate({})
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
  scrolled.length = 0
  toastInfo.mockClear()
  toastWarning.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useProfileStore.setState({ activeId: null })
})

const sessions = [sessionFixture('ses_a', 'Informe'), sessionFixture('ses_b', 'Catálogo'), sessionFixture('ses_c', 'Carrito')]
function mount(rows = sessions) {
  render(<BoardHarness engine={engineFixture({ sessions: rows, historyInfo: Object.fromEntries(rows.map((row) => [row.id, { total: 0, hasMore: false }])) })}><BoardView /></BoardHarness>)
}

it('the dialog names the chats that already have a pane, and choosing one goes there, says so and adds nothing', async () => {
  board().addPane('ses_a')
  board().addPane('ses_b')
  board().setSoftLimit(1)
  mount()
  act(() => board().setCollapsed(paneOf('ses_a').paneId, true))
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Añadir panel' }))
  const there = await screen.findByRole('button', { name: /^Informe/ })
  expect(there.textContent).toContain('En el board')
  expect(screen.getByRole('button', { name: /^Carrito/ }).textContent).not.toContain('En el board')
  scrolled.length = 0
  await user.click(there)

  expect(board().panes.map((pane) => pane.sessionId)).toEqual(['ses_a', 'ses_b'])
  expect(paneOf('ses_a').collapsed).toBe(false)
  expect(board().focusedPaneId).toBe(paneOf('ses_a').paneId)
  expect(scrolled[0]).toBe(paneOf('ses_a').paneId)
  expect(pointedAt()).toEqual([paneOf('ses_a').paneId])
  expect(toastInfo.mock.calls.map(([text]) => text)).toEqual(['Esa conversación ya está en el board: este es su panel.'])
  // Nothing was added: there is nothing to say about how many there are.
  expect(toastWarning).not.toHaveBeenCalled()
})

it('it is brought into view and pointed at also when it already had the focus, and only for a moment', () => {
  vi.useFakeTimers()
  board().addPane('ses_b')
  board().addPane('ses_a')
  mount()
  const { paneId } = paneOf('ses_a')
  expect(board().focusedPaneId).toBe(paneId)
  scrolled.length = 0
  act(() => { expect(openOnBoard('ses_a')).toBe(false) })
  expect(scrolled).toEqual([paneId])
  expect(pointedAt()).toEqual([paneId])
  act(() => { vi.advanceTimersByTime(1500) })
  expect(pointedAt()).toEqual([])
})

it('a pane that has to unfold comes into view again once it is open', () => {
  vi.useFakeTimers()
  board().addPane('ses_a')
  board().addPane('ses_b')
  mount()
  const { paneId } = paneOf('ses_a')
  act(() => board().setCollapsed(paneId, true))
  act(() => { vi.advanceTimersByTime(700) })
  scrolled.length = 0
  act(() => { openOnBoard('ses_a') })
  expect(scrolled).toEqual([paneId])
  act(() => { vi.advanceTimersByTime(380) })
  expect(scrolled).toEqual([paneId, paneId])
})

it('one of another profile brings its board on screen first', async () => {
  useProfileStore.setState({ activeId: 'work', profiles: [], loaded: true, activate: async (id) => { useProfileStore.setState({ activeId: id }); return true } })
  mount([
    sessionFixture('ses_w', 'Informe', null, { rinari_profile_id: 'work' }),
    sessionFixture('ses_w2', 'Catálogo', null, { rinari_profile_id: 'work' }),
    sessionFixture('ses_h', 'Recetas', null, { rinari_profile_id: 'home' }),
  ])
  act(() => { board().addPane('ses_h'); board().addPane('ses_w') })
  expect(document.querySelector(`[data-pane-id="${paneOf('ses_h').paneId}"]`)).toBeNull()
  act(() => { expect(openOnBoard('ses_h')).toBe(false) })
  await waitFor(() => expect(pointedAt()).toEqual([paneOf('ses_h').paneId]))
  expect(useProfileStore.getState().activeId).toBe('home')
  expect(board().focusedPaneId).toBe(paneOf('ses_h').paneId)
  expect(toastWarning).not.toHaveBeenCalled()

  // A new one counts on the board it goes to.
  board().setSoftLimit(1)
  act(() => { expect(openOnBoard('ses_w2')).toBe(true) })
  await waitFor(() => expect(useProfileStore.getState().activeId).toBe('work'))
  await waitFor(() => expect(toastWarning.mock.calls.map(([text]) => String(text).split('.')[0])).toEqual(['Ya hay 2 paneles']))
})

it('the notice about many panes counts the ones there are', () => {
  board().setSoftLimit(2)
  mount()
  act(() => { openOnBoard('ses_a'); openOnBoard('ses_b') })
  expect(toastWarning).not.toHaveBeenCalled()
  act(() => { openOnBoard('ses_c'); openDraftOnBoard(null) })
  expect(toastWarning.mock.calls.map(([text]) => String(text).split('.')[0])).toEqual(['Ya hay 3 paneles', 'Ya hay 4 paneles'])
})

it('asking again for a new conversation while an empty one waits points at that one', () => {
  board().addPane('ses_a')
  mount()
  act(() => openDraftOnBoard(null))
  const draft = board().panes.at(-1)!
  expect(pointedAt()).toEqual([])
  act(() => openDraftOnBoard(null))
  expect(board().panes).toHaveLength(2)
  expect(pointedAt()).toEqual([draft.paneId])
})

it('dropping one that is already there moves its pane and points at it', () => {
  for (const { id } of sessions) board().addPane(id)
  mount()
  const canvas = screen.getByRole('region', { name: 'Boards' })
  fireEvent.drop(canvas, { dataTransfer: { types: ['application/x-rinari-session'], getData: () => 'ses_a' } })
  expect(board().panes.at(-1)?.sessionId).toBe('ses_a')
  expect(pointedAt()).toEqual([paneOf('ses_a').paneId])
  expect(toastInfo).not.toHaveBeenCalled()
})
