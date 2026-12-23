// @vitest-environment jsdom
// Several panes get ready at the same time (`panePreparation`), seen from the board.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))
vi.mock('../workspace/WorkspaceView', () => ({ default: () => null }))

import { defaultBoard, useBoardStore } from '../../stores/board'
import type { PrepareSessionResult } from '../engine/useSessionList'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import BoardView from './BoardView'
import { resetPanePreparationForTests } from './panePreparation'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const names = ['Alfa', 'Beta', 'Gamma', 'Delta']
const sessions = names.map((name) => sessionFixture(`ses_${name}`, name))
const LOADING = 'Preparando sesión…'
const pane = (name: string) => screen.getByRole('region', { name })
const loading = () => names.filter((name) => screen.queryByRole('region', { name }) && within(pane(name)).queryByText(LOADING))

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  window.localStorage.clear()
  resetPendingQuestionsForTests()
  resetPanePreparationForTests()
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: sessions.map((row) => ({ paneId: `p_${row.id}`, sessionId: row.id })) })
})
afterEach(cleanup)

/** Each conversation answers when it is told to. */
function slowEngine() {
  const answers = new Map<string, () => void>()
  const ensureSessionReady = vi.fn((id: string) => new Promise<PrepareSessionResult>((resolve) => {
    answers.set(id, () => resolve({ ok: true, session: sessions[0] }))
  }))
  return { engine: engineFixture({ sessions, ensureSessionReady }), answer: (name: string) => act(async () => answers.get(`ses_${name}`)!()), asked: () => ensureSessionReady.mock.calls.map(([id]) => id.slice(4)) }
}

it('a pane that never gets ready does not hold the others', async () => {
  const { engine, answer, asked } = slowEngine()
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  await waitFor(() => expect(asked()).toEqual(['Alfa', 'Beta']))
  expect(loading()).toEqual(names)
  await answer('Beta')
  await answer('Gamma')
  await answer('Delta')
  expect(asked()).toEqual(names)
  expect(loading()).toEqual(['Alfa'])
})

it('a pane that is removed while it waits its turn is not prepared', async () => {
  const { engine, answer, asked } = slowEngine()
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  await waitFor(() => expect(asked()).toHaveLength(2))
  act(() => useBoardStore.getState().removePane('p_ses_Gamma'))
  await answer('Alfa')
  await answer('Beta')
  expect(asked()).toEqual(['Alfa', 'Beta', 'Delta'])
})

it('the focused pane goes first', async () => {
  useBoardStore.getState().focusPane('p_ses_Delta')
  const { engine, asked } = slowEngine()
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  await waitFor(() => expect(asked()).toEqual(['Delta', 'Alfa']))
})

it('coming back to Boards checks the panes again without blanking them', async () => {
  const { engine, answer, asked } = slowEngine()
  const board = () => render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  board()
  await waitFor(() => expect(asked()).toHaveLength(2))
  for (const name of names) await answer(name)
  expect(loading()).toEqual([])
  cleanup()
  board()
  expect(loading()).toEqual([])
  await waitFor(() => expect(asked()).toHaveLength(6))
  expect(loading()).toEqual([])
})
