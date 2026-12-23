// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { I18nProvider } from '../../i18n'
import { engineApi, type ProfileBundle, type ProjectSummary, type SessionSummary } from '../../services/engine'
import { AppSidebar, type AppSidebarProps } from '../../components/app-shell/AppSidebar'
import { useProjectExpansionStore } from '../../stores/projectExpansion'
import { inProfile, onProfileEvent, useProfileStore } from './profileStore'
import { useProfileMoves } from './useProfileMoves'
import { profilePending, profileWorking } from './profilePending'
import { switchToProfileOf, useProfileWorkspace } from './useProfileWorkspace'
import { platform } from '../../platform'
import { useUIStore } from '../../stores/ui'
import { useSessionPendingStore, useSessionWorkingStore } from '../notifications/attentionIndicators'

const now = '2026-10-10T00:00:00Z'

const profiles: ProfileBundle[] = [
  { id: 'default', name: 'Default', description: '', soul_id: null, mode: null, agents: {}, builtin: true, active: true, counts: { projects: 1, sessions: 2 } },
  { id: 'trabajo', name: 'Trabajo', description: '', soul_id: null, mode: null, agents: {}, builtin: false, active: false, counts: { projects: 0, sessions: 0 } },
]

function project(id: string, name: string, profile = 'default'): ProjectSummary {
  return {
    id, root: `/repo/${id}`, canonical_root: `/repo/${id}`, name, description: '', pinned: false, archived: false,
    git_fingerprint: null, created_at: now, updated_at: now, last_opened_at: now, active_session_id: null, rinari_profile_id: profile,
  }
}

function session(id: string, title: string, projectId: string | null = null, profile = 'default'): SessionSummary {
  return {
    id, kind: projectId ? 'PROJECT' : 'CHAT', title, mode: 'build', state: 'active', updated_at: now, project_id: projectId,
    project_root: projectId ? `/repo/${projectId}` : null, current_cwd: null, git_branch: null, last_active_at: now,
    provider_id: 'p', model_id: 'm', permission_profile: 'workspace', effective_permission_profile: 'workspace', rinari_profile_id: profile,
  }
}

function sidebar(overrides: Partial<AppSidebarProps> = {}) {
  const props: AppSidebarProps = {
    collapsed: false, onSearch: vi.fn(), onOpenSettings: vi.fn(), onOpenEngine: vi.fn(), onOpenProjectHome: null,
    onNewChat: vi.fn(), onOpenFolder: vi.fn(),
    sessions: [session('ps', 'Arreglar el gobernador', 'repo'), session('chat', 'Investigación')],
    closedSessions: [], archivedSessions: [], projects: [project('repo', 'Rinari CLI')], archivedProjects: [],
    activeId: 'chat', onSelectSession: vi.fn(), onOpenProject: vi.fn(), onCloseSession: vi.fn(), onRenameSession: vi.fn(),
    onArchiveSession: vi.fn(), onRestoreSession: vi.fn(), onForkSession: vi.fn(), onDeleteSession: vi.fn(),
    onUpdateProject: vi.fn(), onArchiveProject: vi.fn(), approvals: [],
    ...overrides,
  }
  return render(<I18nProvider lang="es"><AppSidebar {...props} /></I18nProvider>)
}

beforeEach(() => {
  useProfileStore.setState({ activeId: 'default', profiles, loaded: true, revision: 0 })
  vi.spyOn(engineApi, 'bundleList').mockResolvedValue({ profiles, active_id: 'default' })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  useProjectExpansionStore.setState({ choices: {}, query: '' })
})

describe('profile filtering', () => {
  it('shows only the active profile, and everything when there is none', () => {
    expect(inProfile({ rinari_profile_id: 'trabajo' }, 'default')).toBe(false)
    expect(inProfile({}, 'default')).toBe(true)
    expect(inProfile({}, 'trabajo')).toBe(true)
    expect(inProfile({ rinari_profile_id: 'trabajo' }, null)).toBe(true)
  })

  it('the sidebar lists the active profile and greets an empty one', async () => {
    const view = sidebar()
    expect(screen.getByText('Rinari CLI')).toBeTruthy()
    expect(screen.getByText('Investigación')).toBeTruthy()
    expect(screen.queryByTestId('profile-empty')).toBeNull()
    act(() => useProfileStore.setState({ activeId: 'trabajo' }))
    await waitFor(() => expect(screen.queryByText('Rinari CLI')).toBeNull())
    const empty = await screen.findByTestId('profile-empty')
    expect(empty.textContent).toContain('«Trabajo» está vacío')
    view.unmount()
  })

  it('the switcher names the active profile and activates another', async () => {
    const activate = vi.spyOn(engineApi, 'bundleActivate').mockResolvedValue({ active_id: 'trabajo', previous_id: 'default', profile: profiles[1] })
    sidebar()
    const switcher = screen.getByTestId('profile-switcher')
    expect(switcher.textContent).toContain('Predeterminado')
    await userEvent.click(switcher)
    const item = await screen.findByRole('menuitem', { name: /Trabajo/ })
    expect(item.textContent).toContain('0 proyectos')
    vi.mocked(engineApi.bundleList).mockResolvedValue({ profiles, active_id: 'trabajo' })
    await userEvent.click(item)
    expect(activate).toHaveBeenCalledWith('trabajo')
    await waitFor(() => expect(useProfileStore.getState().activeId).toBe('trabajo'))
  })

  it('using a profile in another environment\'s settings asks that one, even with the same id active here', async () => {
    const { setContextEngine } = await import('../../platform/environments')
    const activate = vi.spyOn(engineApi, 'bundleActivate').mockResolvedValue({ active_id: 'default', previous_id: 'trabajo', profile: profiles[0] })
    await act(async () => { await useProfileStore.getState().load() })
    await useProfileStore.getState().activate('default')
    expect(activate).not.toHaveBeenCalled()
    setContextEngine('srv')
    await useProfileStore.getState().activate('default')
    expect(activate).toHaveBeenCalledWith('default')
    setContextEngine('local')
  })

  it('engine events bump the revision so lists refetch', () => {
    const before = useProfileStore.getState().revision
    onProfileEvent('project.moved')
    onProfileEvent('turn.completed')
    expect(useProfileStore.getState().revision).toBe(before + 1)
  })
})

function MoveHarness({ target }: { target: SessionSummary }) {
  const moves = useProfileMoves([project('repo', 'Rinari CLI')])
  return <>
    <button type="button" onClick={() => moves.moveSession(target, 'trabajo')}>mover</button>
    {moves.dialog}
  </>
}

describe('moving between profiles', () => {
  it('a loose conversation moves directly', async () => {
    const move = vi.spyOn(engineApi, 'sessionMoveProfile').mockResolvedValue({})
    render(<I18nProvider lang="es"><MoveHarness target={session('chat', 'Suelta')} /></I18nProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'mover' }))
    expect(move).toHaveBeenCalledWith('chat', 'trabajo', undefined)
    expect(screen.queryByTestId('profile-move-dialog')).toBeNull()
  })

  it('a project conversation asks: leave the project or move it whole', async () => {
    const move = vi.spyOn(engineApi, 'sessionMoveProfile').mockResolvedValue({})
    render(<I18nProvider lang="es"><MoveHarness target={session('ps', 'Del proyecto', 'repo')} /></I18nProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'mover' }))
    const dialog = await screen.findByTestId('profile-move-dialog')
    expect(dialog.textContent).toContain('Rinari CLI')
    expect(move).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /Mover el proyecto entero/ }))
    expect(move).toHaveBeenCalledWith('ps', 'trabajo', 'move_project')
    await waitFor(() => expect(screen.queryByTestId('profile-move-dialog')).toBeNull())
  })
})

describe('pending in other profiles (#34)', () => {
  const pending = (sessionId: string, profileId: string, needsYou = false) => ({ sessionId, profileId, needsYou, unread: needsYou ? [] : ['completed' as const], unreadPeers: 0, working: false })

  it('counts per profile, and the active one does not add to the others', () => {
    const result = profilePending({
      a: pending('a', 'default'),
      b: pending('b', 'trabajo'),
      c: pending('c', 'trabajo', true),
      d: { ...pending('d', 'x'), profileId: null },
    }, 'default')
    expect(result.byProfile).toEqual({ default: { count: 1, needsYou: false }, trabajo: { count: 2, needsYou: true } })
    expect(result.others).toEqual({ count: 2, needsYou: true })
  })

  it('the switcher shows a dot with the number, and the menu shows each other profile with its own', async () => {
    useSessionPendingStore.setState({ bySession: { a: pending('a', 'default'), b: pending('b', 'trabajo', true) } })
    sidebar()
    const badge = screen.getByTestId('profile-pending-badge')
    expect(badge.textContent).toBe('1')
    expect(badge.getAttribute('data-needs-you')).toBe('true')
    await userEvent.click(screen.getByTestId('profile-switcher'))
    const counts = await screen.findAllByTestId('profile-pending-count')
    expect(counts.map((item) => item.textContent)).toEqual(['1'])
    expect((await screen.findByRole('menuitem', { name: /Trabajo/ })).contains(counts[0])).toBe(true)
    useSessionPendingStore.setState({ bySession: {} })
  })

  it('counts the conversations working in each profile', () => {
    expect(profileWorking({ a: 'default', b: 'trabajo', c: 'trabajo', d: null })).toEqual({ default: 1, trabajo: 2 })
  })

  it('the menu says which profiles are working, each with its own conversations', async () => {
    useSessionWorkingStore.setState({ bySession: { x: 'trabajo', y: 'trabajo', z: 'default' } })
    // The header counts every running turn; a profile row only its own.
    sidebar({ busySessionIds: new Set(['chat', 'x']) })
    await userEvent.click(screen.getByTestId('profile-switcher'))
    const chips = await screen.findAllByTestId('profile-working')
    expect(chips.map((chip) => chip.textContent)).toEqual(['1', '2'])
    expect((await screen.findByRole('menuitem', { name: /Trabajo/ })).contains(chips[1])).toBe(true)
    expect(chips[1].getAttribute('aria-label')).toBe('2 conversaciones trabajando')
    useSessionWorkingStore.setState({ bySession: {} })
  })

  it('opening a notice from another profile switches profile without leaving a new draft behind', async () => {
    const activate = vi.spyOn(engineApi, 'bundleActivate').mockResolvedValue({ active_id: 'trabajo', previous_id: 'default', profile: profiles[1] })
    const openDraft = vi.fn()
    function Probe({ record }: { record: { id: string; rinari_profile_id: string } }) {
      useProfileWorkspace({ ready: false, activeRecord: record, refreshSessions: vi.fn(), refreshProjects: vi.fn(), openDraft })
      return null
    }
    const view = render(<Probe record={{ id: 'chat', rinari_profile_id: 'default' }} />)
    await act(async () => { await switchToProfileOf('trabajo') })
    expect(activate).toHaveBeenCalledWith('trabajo')
    view.rerender(<Probe record={{ id: 'chat', rinari_profile_id: 'default' }} />)
    expect(openDraft).not.toHaveBeenCalled()
    // Lo mismo sin pasar por un aviso: el perfil cambió y la conversación quedó en otro.
    act(() => useProfileStore.setState({ activeId: 'default' }))
    view.rerender(<Probe record={{ id: 'other', rinari_profile_id: 'trabajo' }} />)
    expect(openDraft).toHaveBeenCalledTimes(1)
  })

  it('the profile of a server\'s conversation is activated and read on that server', async () => {
    const activate = vi.spyOn(engineApi, 'bundleActivate').mockResolvedValue({ active_id: 'studio', previous_id: 'default', profile: profiles[1] })
    const list = vi.mocked(engineApi.bundleList)
    list.mockClear()
    useProfileStore.setState({ activeId: 'default', engine: 'local' })
    await act(async () => { await switchToProfileOf('studio', true, 'srv') })
    expect(activate).toHaveBeenCalledWith('studio', 'srv')
    // Read back from there, not from the environment still in use.
    expect(list).toHaveBeenCalledWith('srv')
  })

  it('a change of profile in Boards leaves the board on screen and takes Normal off the other profile\'s conversation', async () => {
    vi.spyOn(engineApi, 'bundleActivate').mockResolvedValue({ active_id: 'trabajo', previous_id: 'default', profile: profiles[1] })
    useProfileStore.setState({ activeId: 'default' })
    useUIStore.getState().goBoard()
    const openDraft = vi.fn()
    const showDraft = vi.fn()
    function Probe() {
      useProfileWorkspace({ ready: false, activeRecord: { id: 'chat', rinari_profile_id: 'default' }, refreshSessions: vi.fn(), refreshProjects: vi.fn(), openDraft, showDraft })
      return null
    }
    render(<Probe />)
    // The way a pane of another profile is reached from the board.
    await act(async () => { await switchToProfileOf('trabajo', false) })
    expect(openDraft).toHaveBeenCalledTimes(1)
    expect(showDraft).not.toHaveBeenCalled()
    useUIStore.getState().goChat()
  })

  it('a conversation that arrived does not hold back the next change of profile', async () => {
    vi.spyOn(engineApi, 'bundleActivate').mockResolvedValue({ active_id: 'trabajo', previous_id: 'default', profile: profiles[1] })
    useProfileStore.setState({ activeId: 'default' })
    vi.mocked(engineApi.bundleList).mockResolvedValue({ profiles, active_id: 'trabajo' })
    const openDraft = vi.fn()
    function Probe({ record }: { record: { id: string; rinari_profile_id: string } | null }) {
      useProfileWorkspace({ ready: false, activeRecord: record, refreshSessions: vi.fn(), refreshProjects: vi.fn(), openDraft })
      return null
    }
    // Nothing was open: the conversation arrives after the switch.
    const view = render(<Probe record={null} />)
    await act(async () => { await switchToProfileOf('trabajo') })
    view.rerender(<Probe record={{ id: 'run', rinari_profile_id: 'trabajo' }} />)
    act(() => useProfileStore.setState({ activeId: 'default' }))
    expect(openDraft).toHaveBeenCalledTimes(1)
  })

  it('a conversation that does not say its profile opens in the one on screen', async () => {
    const activate = vi.spyOn(engineApi, 'bundleActivate').mockResolvedValue({ active_id: 'default', previous_id: 'trabajo', profile: profiles[0] })
    act(() => useProfileStore.setState({ activeId: 'trabajo' }))
    const openDraft = vi.fn()
    function Probe({ record }: { record: { id: string } }) {
      useProfileWorkspace({ ready: false, activeRecord: record, refreshSessions: vi.fn(), refreshProjects: vi.fn(), openDraft })
      return null
    }
    render(<Probe record={{ id: 'old' }} />)
    await act(async () => { await switchToProfileOf(undefined) })
    expect(activate).not.toHaveBeenCalled()
    expect(openDraft).not.toHaveBeenCalled()
  })

  it('«View» after a move activates the profile where what moved lives', async () => {
    const activate = vi.spyOn(engineApi, 'bundleActivate').mockResolvedValue({ active_id: 'trabajo', previous_id: 'default', profile: profiles[1] })
    vi.spyOn(engineApi, 'sessionMoveProfile').mockResolvedValue({} as never)
    const success = vi.spyOn(toast, 'success')
    useProfileStore.setState({ activeId: 'default', engine: 'local', profiles })
    let moves!: ReturnType<typeof useProfileMoves>
    function Probe() {
      moves = useProfileMoves([])
      return null
    }
    render(<I18nProvider lang="es"><Probe /></I18nProvider>)
    await act(async () => { moves.moveSession({ id: 'far', project_id: null, engine: 'srv' } as never, 'trabajo') })
    const action = (success.mock.calls.at(-1)![1] as unknown as { action: { onClick: () => void } }).action
    await act(async () => { action.onClick() })
    expect(activate).toHaveBeenCalledWith('trabajo', 'srv')
  })

  it('the window coming back never replaces the open conversation with a draft; a move does', async () => {
    useProfileStore.setState({ activeId: 'default', loaded: true })
    vi.mocked(engineApi.bundleList).mockResolvedValue({ profiles, active_id: 'trabajo' })
    const openDraft = vi.fn()
    function Probe({ record }: { record: { id: string; rinari_profile_id: string } }) {
      useProfileWorkspace({ ready: true, activeRecord: record, refreshSessions: vi.fn(), refreshProjects: vi.fn(), openDraft })
      return null
    }
    const view = render(<Probe record={{ id: 'chat', rinari_profile_id: 'default' }} />)
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(useProfileStore.getState().activeId).toBe('trabajo')
    expect(openDraft).not.toHaveBeenCalled()
    view.rerender(<Probe record={{ id: 'chat', rinari_profile_id: 'other' }} />)
    expect(openDraft).toHaveBeenCalledTimes(1)
  })

  it('the Presence opens from any profile instead of a new draft (8-dic)', () => {
    act(() => useProfileStore.setState({ activeId: 'default' }))
    const openDraft = vi.fn()
    function Probe({ record }: { record: { id: string; rinari_profile_id: string; lineage_kind?: string } }) {
      useProfileWorkspace({ ready: false, activeRecord: record, refreshSessions: vi.fn(), refreshProjects: vi.fn(), openDraft })
      return null
    }
    render(<Probe record={{ id: 'presencia', rinari_profile_id: '0-4-5', lineage_kind: 'presence' }} />)
    expect(openDraft).not.toHaveBeenCalled()
  })

  it('a new conversation goes to the active profile, and to the active one there when that environment lacks it (G-2)', async () => {
    const calls: Array<Record<string, unknown>> = []
    const command = vi.spyOn(platform(), 'command').mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name !== 'session_create') return undefined as never
      calls.push({ ...args })
      if (args?.rinari_profile_id) throw { code: 'INVALID_PARAMS', message: "Unknown 'rinari_profile_id'." }
      return { session: { id: 's1', rinari_profile_id: 'default' }, created: true } as never
    })
    await engineApi.createSession({ chat: true, rinari_profile_id: 'trabajo' })
    expect(calls.map((c) => c.rinari_profile_id)).toEqual(['trabajo', null])
    calls.length = 0
    await engineApi.createSession({ project_id: 'proj_a', rinari_profile_id: 'trabajo' })
    expect(calls.map((c) => c.rinari_profile_id)).toEqual([null])
    command.mockRestore()
  })
})
