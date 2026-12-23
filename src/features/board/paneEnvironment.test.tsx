// @vitest-environment jsdom
// A pane works where its conversation lives or, a new one, where its chip says:
// not where the conversation open in Normal is, nor where another pane works.
import { createTestBridge } from '../../platform/testBridge'
import { setPlatformForTests } from '../../platform'
const bridge = createTestBridge()
setPlatformForTests(bridge)
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))
vi.mock('../workspace/WorkspaceView', () => ({ default: () => null }))
vi.mock('../terminal/XtermView', () => ({ default: () => null }))

import type { ModelSummary } from '../../services/engine'
import { engineForCall, rememberSessionEngine, resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { BOARD_STORAGE_KEY, defaultBoard, flushBoardPersistence, paneDraftKey, useBoardStore } from '../../stores/board'
import { useComposerStore } from '../../stores/composer'
import { resetSessionDockForTests, useSessionDockStore } from '../../stores/sessionDock'
import { resetEnvironmentCatalogsForTests } from '../engine/environmentCatalog'
import { useCreateProjectStore } from '../projects/createProjectStore'
import { folderKey } from '../projects/workRoot'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import { resetTerminalPanelForTests } from '../terminal/TerminalPanel'
import { resetTerminalStoreForTests } from '../terminal/terminalStore'
import { chooseOption } from '../../test/select'
import BoardView from './BoardView'
import { resetPanePreparationForTests } from './panePreparation'
import { BoardHarness, engineFixture, gitStatusFixture, projectFixture, sessionFixture } from './testUtils'

const environment = (engine: string, state: EnvironmentView['state'], name: string | null = null): EnvironmentView => ({
  engine, name, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state, environmentId: null, capabilities: {},
})
const model = (id: string, provider: string, active = false) => ({ id: `mdl_${id}`, alias: id, provider, provider_id: `prv_${provider}`, provider_model_id: id, active }) as ModelSummary

/** What each Rinari has. The conversation open in Normal is of this computer, and works with «opus». */
const here = [model('opus', 'anthropic'), model('sonnet', 'anthropic', true)]
let there: ModelSummary[]
const calls: Array<{ name: string; args: Record<string, unknown>; engine: string }> = []
const asked = (name: string) => calls.filter((call) => call.name === name).map((call) => call.engine)

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  Element.prototype.scrollIntoView = vi.fn()
  window.localStorage.clear()
  calls.length = 0
  there = [model('qwen', 'ollama', true), model('llama', 'ollama')]
  bridge.command = (async (name: string, args: Record<string, unknown> = {}, options?: { engine?: string }) => {
    const engine = engineForCall(args, options?.engine) ?? 'local'
    calls.push({ name, args, engine })
    const models = engine === 'srv_1' ? there : here
    if (name === 'model_list') return { models }
    if (name === 'provider_list') return { providers: [...new Set(models.map((item) => item.provider))].map((alias) => ({ id: `prv_${alias}`, alias, enabled: true })) }
    if (name === 'model_refresh') return { providers: [] }
    if (name === 'command_list') return { commands: [] }
    if (name === 'artifact_list') return { artifacts: [] }
    if (name === 'pty_list') return { ptys: [] }
    if (name === 'pty_shells') return { supported: true, shells: [{ id: 'bash', label: 'bash', command: '/bin/bash' }] }
    if (name === 'pty_start') return { pty_id: 'pty_1', session_id: args.session_id }
    if (name === 'checkpoint_list') return { checkpoints: [] }
    if (name === 'project_folders_validate') return { folders: [{ ok: true, error: null }] }
    return {}
  }) as typeof bridge.command
  bridge.engines.use = vi.fn(async (engine) => ({ active: engine, remotes: [{ id: 'srv_1', name: 'Taller', server: 'https://taller.example' }], statuses: [{ engine: 'local', state: 'ready' }, { engine: 'srv_1', state: 'ready' }] })) as unknown as typeof bridge.engines.use
  resetSessionDockForTests()
  resetTerminalStoreForTests()
  resetTerminalPanelForTests()
  resetPendingQuestionsForTests()
  resetEnvironmentsForTests()
  resetPanePreparationForTests()
  resetEnvironmentCatalogsForTests()
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
  useBoardStore.getState().hydrate(defaultBoard())
  useEnvironments.setState({ environments: [environment('local', 'ready'), environment('srv_1', 'ready', 'Taller')], defaultEngine: 'local', draftEngine: null })
})
afterEach(() => {
  cleanup()
  useCreateProjectStore.getState().close()
  useEnvironments.setState({ environments: [environment('local', 'stopped')], defaultEngine: 'local', draftEngine: null })
})

const fixture = (overrides: Parameters<typeof engineFixture>[0] = {}) => engineFixture({ models: here, providers: [], activeModel: here[0], ...overrides })
const pane = (paneId: string) => within(document.querySelector<HTMLElement>(`[data-pane-id="${paneId}"]`)!)
const chip = (paneId: string) => pane(paneId).getByTestId('environment-chip')
const picker = (paneId: string) => pane(paneId).getByTitle('Elegir modelo')
const writeAndSend = (paneId: string, text: string) => {
  const box = pane(paneId).getByRole('textbox', { name: 'Mensaje' })
  fireEvent.change(box, { target: { value: text } })
  fireEvent.keyDown(box, { key: 'Enter' })
}
/** Two new conversations side by side: the first one goes to the server. */
async function twoDrafts() {
  const first = useBoardStore.getState().addDraftPane(null).paneId
  useComposerStore.getState().setTextFor(paneDraftKey(first), 'uno')
  const second = useBoardStore.getState().addDraftPane(null).paneId
  return { first, second }
}

it('a new conversation is created where the chip of its pane says', async () => {
  // Normal has one of the server open, and its own new conversation would go there too.
  setContextEngine('srv_1')
  useEnvironments.setState({ draftEngine: 'srv_1' })
  const { first, second } = await twoDrafts()
  const engine = fixture({ materializeDraft: vi.fn(async (draft) => `ses_${draft.key}`) })
  const view = render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  expect(chip(first).textContent).toBe('Este equipo')
  await chooseOption(chip(first), 'Taller')
  expect(chip(first).textContent).toBe('Taller')
  // The other pane and the new conversation of Normal stay where they were.
  expect(chip(second).textContent).toBe('Este equipo')
  expect(useEnvironments.getState().draftEngine).toBe('srv_1')
  // The choice is what the next pane proposes.
  expect(useBoardStore.getState().addDraftPane('proj_new').engine).toBe('srv_1')

  view.unmount()
  flushBoardPersistence()
  useBoardStore.getState().hydrate(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!))
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  writeAndSend(first, 'uno')
  writeAndSend(second, 'dos')
  await waitFor(() => expect(engine.materializeDraft).toHaveBeenCalledTimes(2))
  expect(vi.mocked(engine.materializeDraft).mock.calls.map(([draft]) => [draft.key, draft.engine])).toEqual([[paneDraftKey(first), 'srv_1'], [paneDraftKey(second), 'local']])
})

it('one of a project is created where the project is, whatever was chosen last', async () => {
  rememberSessionEngine('proj_far', 'srv_1')
  const projects = [projectFixture('proj_far', 'Lejano', { engine: 'srv_1' }), projectFixture('proj_a', 'Cercano')]
  const { paneId } = useBoardStore.getState().addDraftPane('proj_far')
  const engine = fixture({ projects, materializeDraft: vi.fn(async () => 'ses_new') })
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  expect(chip(paneId).textContent).toBe('Taller')
  writeAndSend(paneId, 'Hola')
  await waitFor(() => expect(engine.materializeDraft).toHaveBeenCalled())
  expect(vi.mocked(engine.materializeDraft).mock.calls[0][0]).toMatchObject({ projectId: 'proj_far', engine: 'srv_1' })
})

it('changing where it goes lets go of the project and the model of the other place', async () => {
  rememberSessionEngine('proj_far', 'srv_1')
  const { paneId } = useBoardStore.getState().addDraftPane('proj_far')
  useBoardStore.getState().updatePaneDraft(paneId, { model: there[1] })
  render(<BoardHarness engine={fixture({ projects: [projectFixture('proj_far', 'Lejano', { engine: 'srv_1' })] })}><BoardView /></BoardHarness>)
  await waitFor(() => expect(picker(paneId).textContent).toBe('llama'))
  await chooseOption(chip(paneId), 'Este equipo')
  expect(useBoardStore.getState().panes[0]).toMatchObject({ engine: 'local', draft: { projectId: null, model: null } })
  expect(picker(paneId).textContent).toBe('sonnet')
})

it('one whose first message did not go stays where it was created', async () => {
  const { paneId } = useBoardStore.getState().addDraftPane(null)
  const engine = fixture({ materializeDraft: vi.fn(async () => 'ses_new'), sendTo: vi.fn(async () => false) })
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  writeAndSend(paneId, 'Hola')
  await waitFor(() => expect((chip(paneId) as HTMLButtonElement).disabled).toBe(true))
  expect((pane(paneId).getByTestId('composer-project-chip') as HTMLButtonElement).disabled).toBe(true)
})

it('a new conversation shows the model it will be born with, not the one of the chat open in Normal', async () => {
  const { paneId } = useBoardStore.getState().addDraftPane(null)
  render(<BoardHarness engine={fixture()}><BoardView /></BoardHarness>)
  expect(picker(paneId).textContent).toBe('sonnet')
  await chooseOption(chip(paneId), 'Taller')
  await waitFor(() => expect(picker(paneId).textContent).toBe('qwen'))
})

it('a pane of another environment offers, looks for and refreshes the models of that one', async () => {
  rememberSessionEngine('ses_far', 'srv_1')
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: [{ paneId: 'near', sessionId: 'ses_a' }, { paneId: 'far', sessionId: 'ses_far', engine: 'srv_1' }] })
  const engine = fixture({ sessions: [sessionFixture('ses_a', 'Cerca', null, { model_id: 'mdl_opus' }), sessionFixture('ses_far', 'Lejos', null, { model_id: 'mdl_llama' })] })
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  expect(picker('near').textContent).toBe('opus')
  // Nobody has said yet: it is not a model that is gone.
  expect(picker('far').textContent).toBe('…')
  await waitFor(() => expect(picker('far').textContent).toBe('llama'))
  expect(asked('model_list')).toEqual(['srv_1'])

  const user = userEvent.setup()
  await user.click(picker('far'))
  const menu = within(await screen.findByRole('dialog'))
  expect(menu.getByText('qwen')).toBeTruthy()
  expect(menu.queryByText('sonnet')).toBeNull()
  expect(asked('model_discovery_start')).toEqual(['srv_1'])
  expect(engine.discoverCatalog).not.toHaveBeenCalled()
  await user.click(menu.getByRole('button', { name: 'Actualizar modelos' }))
  await waitFor(() => expect(asked('model_refresh')).toEqual(['srv_1']))

  // A model the server gains shows there, without asking for the ones of here.
  there = [...there, model('mistral', 'ollama')]
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'models.changed', engine: 'srv_1', payload: { reason: 'added' } }))
  expect(await menu.findByText('mistral')).toBeTruthy()
  expect(new Set(asked('model_list'))).toEqual(new Set(['srv_1']))
})

it('folded, it names the model its conversation has', async () => {
  rememberSessionEngine('ses_far', 'srv_1')
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: [{ paneId: 'far', sessionId: 'ses_far', engine: 'srv_1', collapsed: true }] })
  render(<BoardHarness engine={fixture({ sessions: [sessionFixture('ses_far', 'Lejos', null, { model_id: 'mdl_llama' })] })}><BoardView /></BoardHarness>)
  const strip = document.querySelector<HTMLElement>('[data-pane-id="far"]')!
  expect(strip.textContent).not.toContain('Modelo no disponible')
  await waitFor(() => expect(strip.innerHTML).toContain('ollama › llama'))
  there = []
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'models.changed', engine: 'srv_1', payload: { reason: 'removed' } }))
  await waitFor(() => expect(strip.innerHTML).toContain('Modelo no disponible'))
})

it('what a new conversation asks before it exists goes where it will be created', async () => {
  const { paneId } = useBoardStore.getState().addDraftPane(null)
  useBoardStore.getState().setDraftEngine(paneId, 'srv_1')
  render(<BoardHarness engine={fixture()}><BoardView /></BoardHarness>)
  await waitFor(() => expect(picker(paneId).textContent).toBe('qwen'))
  // Whether its model reads images, and the commands it can write.
  await waitFor(() => expect(calls.filter((call) => call.name === 'session_image_support').at(-1)).toMatchObject({ engine: 'srv_1', args: { model_id: 'mdl_qwen' } }))
  fireEvent.change(pane(paneId).getByRole('textbox', { name: 'Mensaje' }), { target: { value: '/' } })
  await waitFor(() => expect(asked('command_list')).toEqual(['srv_1']))
})

it('«Abrir carpeta…» asks for a folder of where the conversation will be', async () => {
  const { paneId } = useBoardStore.getState().addDraftPane(null)
  useBoardStore.getState().setDraftEngine(paneId, 'srv_1')
  render(<BoardHarness engine={fixture()}><BoardView /></BoardHarness>)
  const user = userEvent.setup()
  await user.click(pane(paneId).getByTestId('composer-project-chip'))
  await user.click(await screen.findByTestId('composer-project-open-folder'))
  await user.type(await screen.findByLabelText('Ruta en el servidor'), '/srv/web')
  await user.click(screen.getByRole('button', { name: 'Usar esta carpeta' }))
  await waitFor(() => expect(useCreateProjectStore.getState()).toMatchObject({ open: true, paths: ['/srv/web'], options: { engine: 'srv_1' } }))
  expect(asked('project_folders_validate')).toEqual(['srv_1'])
})

it('the same path in this computer and in a server is not a shared folder, and each has its own changes', async () => {
  rememberSessionEngine('ses_far', 'srv_1')
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: [{ paneId: 'near', sessionId: 'ses_a' }, { paneId: 'far', sessionId: 'ses_far', engine: 'srv_1' }] })
  const engine = fixture({
    sessions: [sessionFixture('ses_a', 'Cerca', 'proj_a'), sessionFixture('ses_far', 'Lejos', 'proj_far', { project_root: '/repo/proj_a' })],
    projectStatusByRoot: { '/repo/proj_a': gitStatusFixture('/repo/proj_a'), [folderKey('/repo/proj_a', 'srv_1')]: gitStatusFixture('/repo/proj_a', 'dev', 1) },
  })
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  expect(screen.queryByText('Proyecto compartido')).toBeNull()
  expect(pane('far').getByText('Revisar cambios')).toBeTruthy()
  expect(pane('near').queryByText('Revisar cambios')).toBeNull()
})

it.each<{ who: string; here: Record<string, boolean> | null; there: Record<string, boolean>; steered: string[]; terminals: string[] }>([
  { who: 'a server that can, with this computer still starting', here: null, there: { turn_steering_v1: true, desktop_terminal_v1: true }, steered: ['ses_far'], terminals: ['srv_1'] },
  { who: 'a server with an earlier version', here: { turn_steering_v1: true, desktop_terminal_v1: true }, there: { activity_timeline_v1: true }, steered: ['ses_a'], terminals: [] },
])('a pane offers what the Rinari of its conversation can do: $who', async ({ here: local, there: far, steered, terminals }) => {
  rememberSessionEngine('ses_far', 'srv_1')
  useEnvironments.setState({ environments: [environment('local', local ? 'ready' : 'starting'), { ...environment('srv_1', 'ready', 'Taller'), capabilities: far }] })
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: [{ paneId: 'near', sessionId: 'ses_a' }, { paneId: 'far', sessionId: 'ses_far', engine: 'srv_1' }] })
  const steerTo = vi.fn(async () => true)
  const engine = fixture({
    sessions: [sessionFixture('ses_a', 'Cerca'), sessionFixture('ses_far', 'Lejos')],
    ready: Boolean(local),
    status: { state: local ? 'ready' : 'starting', engine_version: '0.1.0', protocol_version: 1, detail: null, capabilities: local ?? {} },
    steerTo,
  })
  for (const id of ['ses_a', 'ses_far']) engine.runtime.getState().dispatch({ type: 'busy/set', sessionId: id, busy: true })
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  writeAndSend('near', 'y el logo')
  writeAndSend('far', 'y el logo')
  await waitFor(() => expect(steerTo.mock.calls.map(([id]: unknown[]) => id)).toEqual(steered))
  act(() => useSessionDockStore.getState().openView('ses_far', 'terminal'))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  expect(asked('pty_start')).toEqual(terminals)
})

it('nothing that the side panel or the summary of a pane shows is asked anywhere else', async () => {
  rememberSessionEngine('ses_far', 'srv_1')
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: [{ paneId: 'far', sessionId: 'ses_far', engine: 'srv_1' }] })
  const engine = fixture({
    projects: [projectFixture('proj_far', 'Lejano', { engine: 'srv_1' })],
    sessions: [sessionFixture('ses_far', 'Lejos', 'proj_far', { model_id: 'mdl_llama' })],
    status: { state: 'ready', engine_version: '0.1.0', protocol_version: 1, detail: null, capabilities: { desktop_terminal_v1: true, scheduled_tasks_v1: true, session_summary_v1: true, repo_status_v1: true } },
  })
  render(<BoardHarness engine={engine}><BoardView /></BoardHarness>)
  expect(engine.loadProjectStatus).toHaveBeenCalledWith('/repo/proj_far', false, 'srv_1')
  act(() => useSessionDockStore.getState().openView('ses_far', 'changes', { section: 'checkpoints' }))
  await waitFor(() => expect(asked('checkpoint_list')).toHaveLength(1))
  act(() => useSessionDockStore.getState().openView('ses_far', 'terminal'))
  await waitFor(() => expect(asked('pty_start')).toHaveLength(1))
  act(() => useSessionDockStore.getState().openView('ses_far', 'files'))
  act(() => useSessionDockStore.getState().toggleSummary('ses_far'))
  await waitFor(() => expect(asked('schedule_list')).toHaveLength(1))
  expect(calls.filter((call) => call.engine !== 'srv_1')).toEqual([])
})
