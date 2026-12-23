// @vitest-environment jsdom
// «Añadir panel» con un chat o un proyecto deja un panel borrador: composer
// listo, ninguna sesión. El primer mensaje crea la sesión y el panel pasa a ella.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const toastWarning = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { warning: toastWarning, error: vi.fn(), success: vi.fn(), info: vi.fn() }) }))
vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))

import { BOARD_STORAGE_KEY, CLOSED_DRAFTS_MAX, defaultBoard, flushBoardPersistence, normalizeBoard, paneDraftKey, useBoardStore } from '../../stores/board'
import { useComposerStore } from '../../stores/composer'
import { resetSessionDockForTests } from '../../stores/sessionDock'
import { useProfileStore } from '../profiles/profileStore'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import BoardView from './BoardView'
import { BoardHarness, engineFixture, projectFixture, sessionFixture } from './testUtils'

beforeEach(() => {
  window.localStorage.clear()
  resetSessionDockForTests()
  resetPendingQuestionsForTests()
  useBoardStore.getState().hydrate(defaultBoard())
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
})
afterEach(cleanup)

it('a draft pane prepares no session; its first message creates one for its project and the pane becomes it', async () => {
  const engine = engineFixture({
    projects: [projectFixture('proj_a', 'Backend API')],
    sessions: [],
    materializeDraft: vi.fn(async () => 'ses_new'),
  })
  const pane = useBoardStore.getState().addDraftPane('proj_a')
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  const region = screen.getByRole('region', { name: 'Nueva conversación' })
  // In the header, and in the composer's project chip (#42).
  expect(region.querySelector('.pane-header-project')?.textContent).toBe('Backend API')
  expect(within(region).getByTestId('composer-project-chip').textContent).toContain('Backend API')
  expect(engine.ensureSessionReady).not.toHaveBeenCalled()
  const box = within(region).getByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(box, { target: { value: 'Arregla el login' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(engine.materializeDraft).toHaveBeenCalledTimes(1))
  expect(vi.mocked(engine.materializeDraft).mock.calls[0][0]).toMatchObject({ key: paneDraftKey(pane.paneId), projectId: 'proj_a', mode: 'build' })
  await waitFor(() => expect(engine.sendTo).toHaveBeenCalledWith('ses_new', 'Arregla el login', []))
  await waitFor(() => expect(useBoardStore.getState().panes[0]).toMatchObject({ paneId: pane.paneId, sessionId: 'ses_new' }))
  expect(useBoardStore.getState().panes[0].draft).toBeUndefined()
})

it('a failed first send keeps the draft pane and remembers the created session for the retry', async () => {
  const engine = engineFixture({ sessions: [], materializeDraft: vi.fn(async () => 'ses_new'), sendTo: vi.fn(async () => false) })
  const pane = useBoardStore.getState().addDraftPane(null)
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  const box = within(screen.getByRole('region', { name: 'Nueva conversación' })).getByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(box, { target: { value: 'Hola' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(useBoardStore.getState().panes[0].draft?.sessionId).toBe('ses_new'))
  expect(useBoardStore.getState().panes[0]).toMatchObject({ paneId: pane.paneId, sessionId: '' })
})

it('a pane whose model could not be set drops it and shows the model its conversation has', async () => {
  const picked = { id: 'm-local', alias: 'Local', provider: 'ollama', provider_model_id: 'qwen', active: false } as never
  const conversation = { id: 'm-global', alias: 'Global', provider: 'anthropic', provider_model_id: 'g', active: false } as never
  const theDefault = { id: 'm-new', alias: 'Nuevo', provider: 'anthropic', provider_model_id: 'n', active: true } as never
  const engine = engineFixture({
    sessions: [],
    sessionsById: { ses_new: sessionFixture('ses_new', 'Nueva', null, { model_id: 'm-global' }) },
    models: [picked, conversation, theDefault],
    materializeDraft: vi.fn(async (_draft, options) => {
      options.onModelNotSet?.()
      return 'ses_new'
    }),
    sendTo: vi.fn(async () => false),
  })
  const pane = useBoardStore.getState().addDraftPane(null)
  useBoardStore.getState().updatePaneDraft(pane.paneId, { model: picked })
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  const region = screen.getByRole('region', { name: 'Nueva conversación' })
  const box = within(region).getByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(box, { target: { value: 'Hola' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(useBoardStore.getState().panes[0].draft).toMatchObject({ sessionId: 'ses_new', model: null }))
  await waitFor(() => expect(within(region).getByTitle('Elegir modelo').textContent).toContain('Global'))
})

it('the warning of a shared folder names every pane that writes there, also one of another profile, as the dialog does', async () => {
  const engine = engineFixture({
    projects: [projectFixture('proj_a', 'Backend API', { rinari_profile_id: 'work' })],
    sessions: [
      sessionFixture('ses_a', 'Aqui', 'proj_a', { rinari_profile_id: 'work' }),
      sessionFixture('ses_b', 'Personal', 'proj_a', { rinari_profile_id: 'home' }),
    ],
  })
  useProfileStore.setState({ activeId: 'work' })
  useBoardStore.getState().addPane('ses_a')
  useBoardStore.getState().addPane('ses_b')
  useBoardStore.getState().addDraftPane(null)
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  fireEvent.click(within(screen.getByRole('region', { name: 'Nueva conversación' })).getByTestId('composer-project-chip'))
  fireEvent.click((await screen.findAllByTestId('composer-project-option')).find((option) => option.textContent?.includes('Backend API'))!)
  await waitFor(() => expect(toastWarning).toHaveBeenCalledTimes(1))
  expect(toastWarning.mock.calls[0][1].description).toContain('ya está abierto en: Aqui, Personal.')
  act(() => useProfileStore.setState({ activeId: null }))
})

it('asking again for an empty draft of the same destination focuses it instead of adding another', () => {
  const first = useBoardStore.getState().addDraftPane('proj_a')
  const again = useBoardStore.getState().addDraftPane('proj_a')
  expect(again.paneId).toBe(first.paneId)
  useComposerStore.getState().setTextFor(paneDraftKey(first.paneId), 'algo escrito')
  const third = useBoardStore.getState().addDraftPane('proj_a')
  expect(third.paneId).not.toBe(first.paneId)
  expect(useBoardStore.getState().panes).toHaveLength(2)
})

it('draft panes survive a reload of the layout and never collide with session dedupe', () => {
  const board = normalizeBoard({
    version: 4,
    panes: [
      { paneId: 'p1', sessionId: '', draft: { projectId: 'proj_a', mode: 'plan', permissionProfile: 'read-only' } },
      { paneId: 'p2', sessionId: '', draft: { projectId: null } },
      { paneId: 'p3', sessionId: 'ses_a' },
      { paneId: 'p4', sessionId: '' },
    ],
  })
  expect(board.panes.map((pane) => pane.paneId)).toEqual(['p1', 'p2', 'p3'])
  // Saved before panes followed their project, when every pane started in «workspace»:
  // read-only was picked by hand, so the project no longer changes it.
  expect(board.panes[0].draft).toEqual({ projectId: 'proj_a', mode: 'plan', permissionProfile: 'read-only', permissionPicked: true })
  expect(board.panes[1].draft).toEqual({ projectId: null, mode: 'build', permissionProfile: 'workspace' })
})

it('a board with an existing session keeps working beside a draft', async () => {
  const engine = engineFixture({ sessions: [sessionFixture('ses_a', 'Docs')] })
  useBoardStore.getState().addPane('ses_a')
  useBoardStore.getState().addDraftPane(null)
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  expect(screen.getByRole('region', { name: 'Docs' })).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Nueva conversación' })).toBeTruthy()
  await waitFor(() => expect(engine.ensureSessionReady).toHaveBeenCalledTimes(1))
  expect(engine.ensureSessionReady).toHaveBeenCalledWith('ses_a')
})

const file = { id: 'att_1', path: '/tmp/ventas.csv', name: 'ventas.csv', source: 'native' as const, status: 'ready' as const }
const draftOf = (paneId: string) => useComposerStore.getState().getDraft(paneDraftKey(paneId))
const reload = () => {
  flushBoardPersistence()
  useBoardStore.getState().hydrate(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!))
}

it.each([['a general draft', null], ['a draft of a project', 'proj_a']])('%s that was closed comes back as it was when one is added there again, and nothing is sent', async (_name, projectId) => {
  const engine = engineFixture({ projects: [projectFixture('proj_a', 'Backend API'), projectFixture('proj_b', 'Web')], sessions: [] })
  const pane = useBoardStore.getState().addDraftPane(projectId)
  useBoardStore.getState().updatePaneDraft(pane.paneId, { mode: 'plan', permissionProfile: 'read-only' })
  useComposerStore.getState().addAttachmentFor(paneDraftKey(pane.paneId), file)
  const view = render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  fireEvent.change(screen.getByRole('textbox', { name: 'Mensaje' }), { target: { value: 'Compara las ventas' } })
  fireEvent.click(screen.getByRole('button', { name: 'Quitar del board' }))
  expect(useBoardStore.getState().panes).toEqual([])
  view.unmount()
  reload()

  // Another destination is another conversation.
  const other = useBoardStore.getState().addDraftPane('proj_b')
  expect(other.paneId).not.toBe(pane.paneId)
  expect(draftOf(other.paneId).text).toBe('')

  const back = useBoardStore.getState().addDraftPane(projectId)
  expect(back).toMatchObject({ paneId: pane.paneId, collapsed: false, draft: { projectId, mode: 'plan', permissionProfile: 'read-only' } })
  expect(useBoardStore.getState().focusedPaneId).toBe(pane.paneId)
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  const region = document.querySelector<HTMLElement>(`[data-pane-id="${pane.paneId}"]`)!
  expect((within(region).getByRole('textbox', { name: 'Mensaje' }) as HTMLTextAreaElement).value).toBe('Compara las ventas')
  expect(within(region).getByText('ventas.csv')).toBeTruthy()
  expect(engine.materializeDraft).not.toHaveBeenCalled()
  expect(engine.sendTo).not.toHaveBeenCalled()
  // It came back once: the next one there is a new conversation.
  expect(useBoardStore.getState().addDraftPane(projectId).paneId).not.toBe(pane.paneId)
})

it('«Quitar todos» keeps what was written too, and the last one closed comes back first', () => {
  const store = useBoardStore.getState()
  const [first, second] = ['uno', 'dos'].map((text) => {
    const pane = store.addDraftPane(null)
    useComposerStore.getState().setTextFor(paneDraftKey(pane.paneId), text)
    return pane.paneId
  })
  store.removePanes([first, second])
  expect(store.addDraftPane(null).paneId).toBe(second)
  expect(store.addDraftPane(null).paneId).toBe(first)
})

it('a first message that fails after its pane was closed is not lost, and its retry uses the same conversation', async () => {
  let fail: (ok: boolean) => void = () => {}
  const engine = engineFixture({ sessions: [], materializeDraft: vi.fn(async () => 'ses_new'), sendTo: vi.fn(() => new Promise<boolean>((resolve) => { fail = resolve })) })
  const pane = useBoardStore.getState().addDraftPane(null)
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  const box = screen.getByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(box, { target: { value: 'Hola' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(engine.sendTo).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'Quitar del board' }))
  expect(draftOf(pane.paneId).text).toBe('')
  await act(async () => fail(false))
  await waitFor(() => expect(draftOf(pane.paneId).text).toBe('Hola'))
  expect(useBoardStore.getState().addDraftPane(null)).toMatchObject({ paneId: pane.paneId, draft: { sessionId: 'ses_new' } })
})

it('a draft whose message went out does not come back', () => {
  const store = useBoardStore.getState()
  store.addPane('ses_new')
  const pane = store.addDraftPane(null)
  // The composer lets go of the files right after the pane becomes its conversation.
  useComposerStore.getState().addAttachmentFor(paneDraftKey(pane.paneId), file)
  store.materializePane(pane.paneId, 'ses_new')
  expect(useBoardStore.getState().panes.map((item) => item.sessionId)).toEqual(['ses_new'])
  expect(store.addDraftPane(null).paneId).not.toBe(pane.paneId)
})

it('past the limit the oldest one goes, with what it had written', () => {
  const store = useBoardStore.getState()
  const closed = Array.from({ length: CLOSED_DRAFTS_MAX + 1 }, (_, index) => {
    const pane = store.addDraftPane(`proj_${index}`)
    useComposerStore.getState().setTextFor(paneDraftKey(pane.paneId), `nota ${index}`)
    store.removePane(pane.paneId)
    return pane.paneId
  })
  expect(useBoardStore.getState().closedDrafts.map((pane) => pane.paneId)).toEqual(closed.slice(1))
  expect(draftOf(closed[0]).text).toBe('')
  expect(draftOf(closed[1]).text).toBe('nota 1')
})

it('what is typed while the first message is on its way goes on in the conversation the pane becomes', async () => {
  let arrive = (_ok: boolean) => {}
  const engine = engineFixture({
    sessions: [],
    materializeDraft: vi.fn(async () => 'ses_new'),
    sendTo: vi.fn(() => new Promise<boolean>((resolve) => { arrive = resolve })),
  })
  const pane = useBoardStore.getState().addDraftPane(null)
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  const box = within(screen.getByRole('region', { name: 'Nueva conversación' })).getByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(box, { target: { value: 'Hola' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(engine.sendTo).toHaveBeenCalled())
  fireEvent.change(box, { target: { value: 'Y otra cosa' } })
  await act(async () => arrive(true))
  await waitFor(() => expect(useBoardStore.getState().panes[0]).toMatchObject({ sessionId: 'ses_new' }))
  expect(useComposerStore.getState().getDraft('ses_new').text).toBe('Y otra cosa')
  expect(draftOf(pane.paneId).text).toBe('')
})

it('a draft closed while it is being sent is not dropped by closing another pane: a failed send still has where to put its text', async () => {
  let arrive = (_ok: boolean) => {}
  const engine = engineFixture({
    sessions: [],
    materializeDraft: vi.fn(async () => 'ses_new'),
    sendTo: vi.fn(() => new Promise<boolean>((resolve) => { arrive = resolve })),
  })
  const pane = useBoardStore.getState().addDraftPane(null)
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  const box = within(screen.getByRole('region', { name: 'Nueva conversación' })).getByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(box, { target: { value: 'No me pierdas' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(engine.sendTo).toHaveBeenCalled())
  act(() => {
    useBoardStore.getState().removePane(pane.paneId)
    useBoardStore.getState().removePane(useBoardStore.getState().addPane('ses_other').paneId)
  })
  await act(async () => arrive(false))
  act(() => { useBoardStore.getState().addDraftPane(null) })
  expect(useBoardStore.getState().panes.map((item) => item.paneId)).toEqual([pane.paneId])
  expect(draftOf(pane.paneId).text).toBe('No me pierdas')
})
