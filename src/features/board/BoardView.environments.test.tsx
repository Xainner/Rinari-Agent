// @vitest-environment jsdom
// A pane whose conversation is in none of the lists: only where it lives can say
// that it is gone.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))
vi.mock('../workspace/WorkspaceView', () => ({ default: () => null }))
const toastInfo = vi.fn()
vi.mock('sonner', async (original) => {
  const actual = await original<typeof import('sonner')>()
  return { ...actual, toast: Object.assign(vi.fn(), actual.toast, { info: (...args: unknown[]) => toastInfo(...args) }) }
})

import { engineApi } from '../../services/engine'
import { engineOfSession, rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { BOARD_STORAGE_KEY, defaultBoard, flushBoardPersistence, useBoardStore } from '../../stores/board'
import { resetSessionDockForTests } from '../../stores/sessionDock'
import { useUIStore } from '../../stores/ui'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import { useProfileStore } from '../profiles/profileStore'
import BoardView from './BoardView'
import { resetPanePreparationForTests } from './panePreparation'
import { visiblePanes } from './profilePanes'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const environment = (engine: string, state: EnvironmentView['state'], name: string | null = null): EnvironmentView => ({
  engine, name, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state, environmentId: null, capabilities: {},
})
const withServer = (state: EnvironmentView['state']) => useEnvironments.setState({ environments: [environment('local', 'ready'), environment('srv_1', state, 'Taller')] })
const notFound = Object.assign(new Error('Session not found'), { code: 'NOT_FOUND' })
const sessionGet = vi.spyOn(engineApi, 'sessionGet')
const paneIds = () => useBoardStore.getState().panes.map((pane) => pane.paneId)
const errors = () => useBoardStore.getState().paneErrors

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  window.localStorage.clear()
  resetSessionDockForTests()
  resetPendingQuestionsForTests()
  resetEnvironmentsForTests()
  resetPanePreparationForTests()
  sessionGet.mockReset()
  toastInfo.mockClear()
})
afterEach(() => {
  cleanup()
  useProfileStore.setState({ activeId: null })
  useEnvironments.setState({ environments: [environment('local', 'stopped')] })
})

const layout = (...panes: Array<{ paneId: string; sessionId: string; engine?: string }>) => useBoardStore.getState().hydrate({ ...defaultBoard(), panes })
const board = (sessions = [sessionFixture('ses_a', 'Informe')]) => <BoardHarness engine={engineFixture({ sessions })}><BoardView /></BoardHarness>

it('one that lives in a server without connection stays and says so; nobody else is asked about it', async () => {
  withServer('failed')
  layout({ paneId: 'p1', sessionId: 'ses_a' }, { paneId: 'p2', sessionId: 'ses_far', engine: 'srv_1' })
  sessionGet.mockRejectedValue(notFound)
  render(board())
  expect((await screen.findByText('En Taller, sin conexión ahora')).closest('[role="status"]')).toBeTruthy()
  expect(sessionGet).not.toHaveBeenCalled()
  expect(paneIds()).toEqual(['p1', 'p2'])
  // Whatever is asked about it goes to its server.
  expect(engineOfSession('ses_far')).toBe('srv_1')
})

it('without knowing where it lives, «not found» here is not enough: every environment has to say it', async () => {
  withServer('failed')
  layout({ paneId: 'p1', sessionId: 'ses_a' }, { paneId: 'p2', sessionId: 'ses_far' })
  sessionGet.mockRejectedValue(notFound)
  const view = render(board())
  await waitFor(() => expect(errors()).toEqual({ p2: 'En Taller, sin conexión ahora' }))
  expect(sessionGet.mock.calls).toEqual([['ses_far', 'local']])
  expect(paneIds()).toEqual(['p1', 'p2'])

  // It comes back, and its list with it: there the conversation is.
  sessionGet.mockImplementation(async (id, engine) => { if (engine !== 'srv_1') throw notFound; return { session: sessionFixture(id, 'Lejos') } })
  act(() => withServer('ready'))
  view.rerender(board())
  await waitFor(() => expect(errors()).toEqual({}))
  expect(engineOfSession('ses_far')).toBe('srv_1')

  // Its own server says it does not exist: now it goes.
  sessionGet.mockRejectedValue(notFound)
  view.rerender(board())
  await waitFor(() => expect(paneIds()).toEqual(['p1']))
  expect(toastInfo).toHaveBeenLastCalledWith('Un panel retirado: su sesión está cerrada, archivada o eliminada.', expect.anything())
})

it('keeps whose each pane is and where it lives, so the next start knows it before the lists come', () => {
  withServer('ready')
  useProfileStore.setState({ activeId: 'work' })
  layout({ paneId: 'p1', sessionId: 'ses_a' }, { paneId: 'p2', sessionId: 'ses_far' })
  rememberSessionEngine('ses_far', 'srv_1')
  render(board([sessionFixture('ses_a', 'Informe', null, { rinari_profile_id: 'work' }), sessionFixture('ses_far', 'Lejos', null, { rinari_profile_id: 'home' })]))
  expect(screen.queryByRole('region', { name: 'Lejos' })).toBeNull()
  cleanup()
  flushBoardPersistence()

  const saved = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!)
  expect(saved.panes).toMatchObject([{ paneId: 'p1', profileId: 'work' }, { paneId: 'p2', profileId: 'home', engine: 'srv_1' }])
  resetEnvironmentsForTests()
  useBoardStore.getState().hydrate(saved)
  // Nothing is loaded yet, and the pane of the other profile is not on screen.
  render(<BoardHarness engine={engineFixture({ sessions: [], ready: false, sessionsLoaded: false })}><BoardView /></BoardHarness>)
  expect(visiblePanes().map((pane) => pane.paneId)).toEqual(['p1'])
  expect(engineOfSession('ses_far')).toBe('srv_1')
})

it('a general draft stays on the board it was opened in', () => {
  useProfileStore.setState({ activeId: 'work' })
  layout()
  const { paneId } = useBoardStore.getState().addDraftPane(null)
  expect(visiblePanes().map((pane) => pane.paneId)).toEqual([paneId])
  act(() => useProfileStore.setState({ activeId: 'home' }))
  expect(visiblePanes()).toEqual([])
  // Asking for one there opens another: the empty one of «work» cannot be seen.
  expect(useBoardStore.getState().addDraftPane(null).paneId).not.toBe(paneId)
  expect(visiblePanes()).toHaveLength(1)
})

it('managing the models from a pane opens the settings of where that pane works', async () => {
  withServer('ready')
  layout({ paneId: 'p1', sessionId: 'ses_a', engine: 'local' }, { paneId: 'p2', sessionId: 'ses_far', engine: 'srv_1' })
  rememberSessionEngine('prj_far', 'srv_1')
  useBoardStore.getState().addDraftPane('prj_far')
  // The conversation open in Normal is of this computer: without saying another, its settings are the ones that open.
  render(board([sessionFixture('ses_a', 'Informe'), sessionFixture('ses_far', 'Lejos')]))
  const user = userEvent.setup()
  const opened = async (pane: string) => {
    act(() => { useUIStore.getState().goBoard(); useEnvironments.getState().setSettingsEngine(null) })
    await user.click(within(screen.getByRole('region', { name: pane })).getByTitle('Elegir modelo'))
    await user.click(await screen.findByRole('button', { name: 'Sin modelos: configúralos en Proveedores' }))
    const { view, settingsSection } = useUIStore.getState()
    return [view, settingsSection, useEnvironments.getState().settingsEngine]
  }
  expect(await opened('Lejos')).toEqual(['settings', 'providers', 'srv_1'])
  expect(await opened('Informe')).toEqual(['settings', 'providers', 'local'])
  expect(await opened('Nueva conversación')).toEqual(['settings', 'providers', 'srv_1'])
})

it('an environment that takes long does not hold the answer about the others', async () => {
  withServer('ready')
  layout({ paneId: 'p1', sessionId: 'ses_slow', engine: 'srv_1' }, { paneId: 'p2', sessionId: 'ses_gone', engine: 'local' }, { paneId: 'p3', sessionId: 'ses_a' })
  sessionGet.mockImplementation((id) => (id === 'ses_slow' ? new Promise(() => {}) : Promise.reject(notFound)))
  render(board())
  await waitFor(() => expect(paneIds()).toEqual(['p1', 'p3']))
})

it('this computer starting again prepares its own panes, and does not touch the ones of a server', async () => {
  withServer('ready')
  layout({ paneId: 'p1', sessionId: 'ses_a', engine: 'local' }, { paneId: 'p2', sessionId: 'ses_far', engine: 'srv_1' })
  const engine = engineFixture({ sessions: [sessionFixture('ses_a', 'Informe'), sessionFixture('ses_far', 'Lejos')], engineGeneration: 1 })
  const view = render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  await waitFor(() => expect(screen.queryByText('Preparando sesión…')).toBeNull())
  expect(engine.ensureSessionReady).toHaveBeenCalledTimes(2)

  vi.mocked(engine.ensureSessionReady).mockClear().mockReturnValue(new Promise(() => {}))
  view.rerender(<BoardHarness engine={{ ...engine, engineGeneration: 2 }}><BoardView /></BoardHarness>)
  await waitFor(() => expect(within(screen.getByRole('region', { name: 'Informe' })).getByText('Preparando sesión…')).toBeTruthy())
  expect(within(screen.getByRole('region', { name: 'Lejos' })).queryByText('Preparando sesión…')).toBeNull()
  expect(vi.mocked(engine.ensureSessionReady).mock.calls).toEqual([['ses_a']])
})

it('one of a server without connection is not prepared: it is when the server comes back, by itself', async () => {
  withServer('failed')
  layout({ paneId: 'p1', sessionId: 'ses_a' }, { paneId: 'p2', sessionId: 'ses_far', engine: 'srv_1' })
  const engine = engineFixture({ sessions: [sessionFixture('ses_a', 'Informe'), sessionFixture('ses_far', 'Lejos')] })
  const view = render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  await waitFor(() => expect(engine.ensureSessionReady).toHaveBeenCalledWith('ses_a'))
  const far = screen.getByRole('region', { name: 'Lejos' })
  expect(within(far).getByText('En Taller, sin conexión ahora')).toBeTruthy()
  // Nothing to retry by hand, and it is not said to be preparing.
  expect(within(far).queryByRole('button', { name: 'Reintentar' })).toBeNull()
  expect(within(far).queryByText('Preparando sesión…')).toBeNull()
  expect(engine.ensureSessionReady).toHaveBeenCalledTimes(1)

  act(() => withServer('ready'))
  await waitFor(() => expect(engine.ensureSessionReady).toHaveBeenLastCalledWith('ses_far'))
  await waitFor(() => expect(within(far).queryByText('Preparando sesión…')).toBeNull())
  expect(within(far).queryByText('En Taller, sin conexión ahora')).toBeNull()
  expect(engine.ensureSessionReady).toHaveBeenCalledTimes(2)

  // The cut may have lost something: what was read there is forgotten, and read again.
  view.rerender(<BoardHarness engine={{ ...engine, historyPhases: { ses_a: 'loaded', ses_far: 'unloaded' } }}><BoardView /></BoardHarness>)
  await waitFor(() => expect(engine.ensureSessionReady).toHaveBeenCalledTimes(3))
  expect(engine.ensureSessionReady).toHaveBeenLastCalledWith('ses_far')
  // Once: a history that still cannot be read does not ask forever.
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(engine.ensureSessionReady).toHaveBeenCalledTimes(3)
})
