// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const { bridge, invoke, openFiles: openFolderDialog } = installMockPlatform()
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'


import { resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'
import { useBoardStore, defaultBoard } from '../../stores/board'
import { useProjectExpansionStore } from '../../stores/projectExpansion'
import { useCreateProjectStore } from '../projects/createProjectStore'
import AddPaneDialog from './AddPaneDialog'
import { BoardHarness, engineFixture, projectFixture, sessionFixture } from './testUtils'

beforeEach(() => {
  window.localStorage.clear()
  useProjectExpansionStore.setState({ choices: {}, query: '' })
  useBoardStore.getState().hydrate(defaultBoard())
  useCreateProjectStore.getState().close()
  vi.mocked(invoke).mockReset()
})
afterEach(cleanup)

const projects = [projectFixture('proj_a', 'Backend API'), projectFixture('proj_b', 'Desktop UI')]
const sessions = [sessionFixture('ses_a', 'Backend chat', 'proj_a'), sessionFixture('ses_free', 'Libre')]

/** The Engine's answer for a folder that already belongs to `projectId`. */
function folderOf(projectId: string) {
  vi.mocked(invoke).mockImplementation(async (command: string) => {
    if (command === 'project_folders_validate') {
      return { folders: [{ ok: false, error: { code: 'IN_PROJECT', message: 'taken', project_id: projectId, project_name: 'x' } }] }
    }
    return {}
  })
}

it('a registered project opens a draft pane; no session is created until its first message', async () => {
  const onAdded = vi.fn()
  const onAddDraft = vi.fn()
  const engine = engineFixture({ projects, sessions, createSession: vi.fn(async () => 'ses_new') })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={onAdded} onAddDraft={onAddDraft} /></BoardHarness>)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /Desktop UI/ }))
  expect(onAddDraft).toHaveBeenCalledWith('proj_b')
  expect(engine.createSession).not.toHaveBeenCalled()
  expect(engine.openProject).not.toHaveBeenCalled()
  expect(onAdded).not.toHaveBeenCalled()
})

it('warns before adding a second pane on a root already present and only creates after confirming', async () => {
  useBoardStore.getState().addPane('ses_a')
  const onAddDraft = vi.fn()
  const engine = engineFixture({ projects, sessions, createSession: vi.fn(async () => 'ses_second') })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={vi.fn()} onAddDraft={onAddDraft} /></BoardHarness>)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /Backend API/ }))
  expect(onAddDraft).not.toHaveBeenCalled()
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog.textContent).toContain('Backend chat')
  await user.click(screen.getByRole('button', { name: 'Añadir de todos modos' }))
  expect(onAddDraft).toHaveBeenCalledWith('proj_a')
  expect(engine.createSession).not.toHaveBeenCalled()
})

it('a new folder opens the «Nuevo proyecto» window; creating there adds a draft pane', async () => {
  vi.mocked(openFolderDialog).mockResolvedValue(['/repo/new'])
  const onOpenChange = vi.fn()
  const onAddDraft = vi.fn()
  const engine = engineFixture({ projects, sessions, createSession: vi.fn(async () => 'ses_folder') })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={onOpenChange} onAdded={vi.fn()} onAddDraft={onAddDraft} /></BoardHarness>)
  await userEvent.click(screen.getByRole('button', { name: /Abrir carpeta/ }))
  await vi.waitFor(() => expect(useCreateProjectStore.getState().open).toBe(true))
  const state = useCreateProjectStore.getState()
  expect(state.paths).toEqual(['/repo/new'])
  // The pane is a draft: the window must not create a first conversation.
  expect(state.options.openSession).toBe(false)
  expect(onOpenChange).toHaveBeenCalledWith(false)
  // Nothing is registered until the window creates the project.
  expect(invoke).not.toHaveBeenCalledWith('project_add', expect.anything())
  expect(onAddDraft).not.toHaveBeenCalled()

  state.options.onCreated?.(projectFixture('proj_new', 'Nuevo', { root: '/repo/new', canonical_root: '/repo/new' }), null)
  expect(engine.refreshProjects).toHaveBeenCalled()
  expect(onAddDraft).toHaveBeenCalledWith('proj_new')
  expect(engine.createSession).not.toHaveBeenCalled()
  expect(engine.openProject).not.toHaveBeenCalled()
})

it('a folder is of where a new conversation goes, not of where the one open in Normal is', async () => {
  // Normal has one of a server open: from here nobody sees it.
  setContextEngine('srv_1')
  vi.mocked(openFolderDialog).mockResolvedValue(['/repo/new'])
  const command = vi.spyOn(bridge, 'command')
  render(<BoardHarness engine={engineFixture({ projects, sessions })}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={vi.fn()} onAddDraft={vi.fn()} /></BoardHarness>)
  await userEvent.click(screen.getByRole('button', { name: /Abrir carpeta/ }))
  await vi.waitFor(() => expect(useCreateProjectStore.getState()).toMatchObject({ open: true, paths: ['/repo/new'], options: { engine: 'local' } }))
  expect(command.mock.calls.find(([name]) => name === 'project_folders_validate')?.[2]).toEqual({ engine: 'local' })
  command.mockRestore()
  resetEnvironmentsForTests()
})

it('a folder the Engine says belongs to a visible project adds that project without the window', async () => {
  // The renderer cannot compare canonical paths (8.3 names, links, case): the Engine decides.
  vi.mocked(openFolderDialog).mockResolvedValue(['C:\\Users\\RUNNER~1\\web'])
  folderOf('proj_b')
  const onAddDraft = vi.fn()
  const engine = engineFixture({ projects, sessions })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={vi.fn()} onAddDraft={onAddDraft} /></BoardHarness>)
  await userEvent.click(screen.getByRole('button', { name: /Abrir carpeta/ }))
  await vi.waitFor(() => expect(onAddDraft).toHaveBeenCalledWith('proj_b'))
  expect(invoke).toHaveBeenCalledWith('project_folders_validate', expect.objectContaining({ paths: ['C:\\Users\\RUNNER~1\\web'] }))
  expect(useCreateProjectStore.getState().open).toBe(false)
})

it('a folder of a project in another profile still goes to the window, which explains it', async () => {
  vi.mocked(openFolderDialog).mockResolvedValue(['/elsewhere/web'])
  folderOf('proj_hidden')
  const engine = engineFixture({ projects, sessions })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={vi.fn()} onAddDraft={vi.fn()} /></BoardHarness>)
  await userEvent.click(screen.getByRole('button', { name: /Abrir carpeta/ }))
  await vi.waitFor(() => expect(useCreateProjectStore.getState().paths).toEqual(['/elsewhere/web']))
})

it('does not reveal an existing folder when duplicate creation is cancelled', async () => {
  useBoardStore.getState().addPane('ses_a')
  useProjectExpansionStore.setState({ choices: { proj_a: false }, query: 'hidden' })
  vi.mocked(openFolderDialog).mockResolvedValue(['/repo/proj_a'])
  folderOf('proj_a')
  const engine = engineFixture({ projects, sessions })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={vi.fn()} onAddDraft={vi.fn()} /></BoardHarness>)
  await userEvent.click(screen.getByRole('button', { name: /Abrir carpeta/ }))
  await screen.findByRole('alertdialog')
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(engine.createSession).not.toHaveBeenCalled()
  expect(useProjectExpansionStore.getState().choices.proj_a).toBe(false)
  expect(useProjectExpansionStore.getState().query).toBe('hidden')
})

it('lists the existing conversations, says which are on the board and creates nothing', async () => {
  useBoardStore.getState().addPane('ses_a')
  const onAdded = vi.fn()
  const engine = engineFixture({ projects, sessions })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={onAdded} onAddDraft={vi.fn()} /></BoardHarness>)
  const user = userEvent.setup()
  expect(screen.getByRole('button', { name: /Backend chat/ }).textContent).toContain('En el board')
  expect(screen.getByRole('button', { name: /Libre/ }).textContent).not.toContain('En el board')
  await user.click(screen.getByRole('button', { name: /Libre/ }))
  await user.click(screen.getByRole('button', { name: /Backend chat/ }))
  expect(engine.createSession).not.toHaveBeenCalled()
  // Whoever opened the dialog adds the pane, or goes to the one there is.
  expect(onAdded.mock.calls).toEqual([['ses_free'], ['ses_a']])
})

it('offers a conversation that was interrupted or stopped, as the sidebar does', async () => {
  const onAdded = vi.fn()
  const engine = engineFixture({ projects, sessions: [sessionFixture('ses_cut', 'A medias', null, { state: 'interrupted' }), sessionFixture('ses_stopped', 'Detenida', null, { state: 'stopped' })] })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={onAdded} onAddDraft={vi.fn()} /></BoardHarness>)
  await userEvent.click(screen.getByRole('button', { name: /A medias/ }))
  await userEvent.click(screen.getByRole('button', { name: /Detenida/ }))
  expect(onAdded.mock.calls).toEqual([['ses_cut'], ['ses_stopped']])
})

it('a conversation that works in its own copy of the project is not on the same folder', async () => {
  useBoardStore.getState().addPane('ses_copy')
  const onAddDraft = vi.fn()
  const engine = engineFixture({ projects, sessions: [sessionFixture('ses_copy', 'En su copia', 'proj_a', { work_root: '/copies/proj_a-1' })] })
  render(<BoardHarness engine={engine}><AddPaneDialog open onOpenChange={vi.fn()} onAdded={vi.fn()} onAddDraft={onAddDraft} /></BoardHarness>)
  await userEvent.click(screen.getByRole('button', { name: /Backend API/ }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(onAddDraft).toHaveBeenCalledWith('proj_a')
})
