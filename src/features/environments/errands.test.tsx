// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import MessageBubble from '../../components/MessageBubble'
import { AppSidebar, type AppSidebarProps } from '../../components/app-shell/AppSidebar'
import type { SessionSummary } from '../../services/engine'
import { engineForCall, rememberEventEngine, rememberSessionEngine, resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'
import { SteerBubble } from '../activity/SteerBubble'
import { createInitialTimelineState, engineEventAction, turnTimelineReducer } from '../activity/turnTimelineReducer'

afterEach(cleanup)

const NOW = 1_700_000_000_000

describe('errands between environments (E6a)', () => {
  it('a tool Rinari used here from the server reads as her line, naming the tool', () => {
    render(
      <I18nProvider lang="es">
        <MessageBubble
          message={{
            id: 'm-direct',
            role: 'user',
            createdAt: 0,
            content: 'fs.read',
            origin: {
              kind: 'environment',
              direct: { run_id: 'direct_1', tool: 'fs.read', arguments: { path: 'C:/nota.txt' } },
              environment: { id: 'env-server', name: 'Servidor' },
              session_id: 'ses-remote',
              request: 'fs.read',
            } as never,
          }}
        />
      </I18nProvider>,
    )
    const line = screen.getByTestId('direct-received')
    expect(line.textContent).toContain('Rinari, desde')
    expect(line.textContent).toContain('Servidor')
    expect(screen.queryByTestId('errand-received')).toBeNull()
  })

  it('an errand another environment sent reads as a line, not as the owner writing', () => {
    render(
      <I18nProvider lang="es">
        <MessageBubble
          message={{
            id: 'm1',
            role: 'user',
            createdAt: 0,
            content: 'Busca el informe de octubre',
            origin: {
              kind: 'environment',
              errand_id: 'err-1',
              environment: { id: 'env-server', name: 'Servidor' },
              session_id: 'ses-remote',
              request: 'Busca el informe de octubre',
              owner_message: 'búscalo en la PC\ny mándamelo',
            } as never,
          }}
        />
      </I18nProvider>,
    )
    const line = screen.getByTestId('errand-received')
    expect(line.textContent).toContain('Encargo de')
    expect(line.textContent).toContain('Servidor')
    expect(screen.queryByTestId('user-message-bubble')).toBeNull()
    // The conversation that asked lives in the other environment: no link here.
    expect(screen.queryByRole('button', { name: 'Servidor' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Desplegar' }))
    expect(screen.getByText('Busca el informe de octubre')).toBeTruthy()
    expect(screen.getByText(/Lo que pediste: búscalo en la PC y mándamelo/)).toBeTruthy()
  })

  it('the reports that woke the conversation say where each errand was done', () => {
    render(
      <I18nProvider lang="es">
        <MessageBubble
          message={{
            id: 'm2',
            role: 'user',
            createdAt: 0,
            content: '«PC de casa», «Servidor»',
            origin: {
              kind: 'automation',
              source: 'errand_report',
              errands: ['err-1', 'err-2'],
              reports: { 'err-1': 'Está en D:/Informes.', 'err-2': 'Sin errores en el log.' },
              environments: { 'err-1': 'PC de casa', 'err-2': 'Servidor' },
              report_files: { 'err-1': ['D:/Informes/octubre.pdf'] },
              errand_chain: 1,
            } as never,
          }}
        />
      </I18nProvider>,
    )
    const report = screen.getByTestId('errand-report')
    expect(report.textContent).toContain('Informe del encargo en')
    expect(report.textContent).toContain('PC de casa')
    expect(report.textContent).toContain('Servidor')
    fireEvent.click(screen.getAllByRole('button', { name: 'Desplegar' })[0])
    expect(screen.getByText('Está en D:/Informes.')).toBeTruthy()
    // The files it changed there are listed under what it said (D20).
    expect(screen.getByText('Archivos que cambió allí:')).toBeTruthy()
    expect(screen.getByText('D:/Informes/octubre.pdf')).toBeTruthy()
  })

  it('a report read mid-turn is the same line where the turn read it', () => {
    const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!
    const ids = { turn_id: 't1', session_id: 's1' }
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('steer.applied', {
      ...ids,
      steer_id: 't1:steer_1',
      content: '«PC de casa»',
      source: 'errand_report',
      errands: ['err-1'],
      reports: { 'err-1': 'Copiado.' },
      environments: { 'err-1': 'PC de casa' },
      report_files: { 'err-1': ['C:/x.txt'] },
      activity_seq: 2,
    }))
    const steer = state.timelines.t1.items.find((item) => item.type === 'steer')
    expect(steer).toMatchObject({ source: 'errand_report', errands: ['err-1'], environments: { 'err-1': 'PC de casa' }, reportFiles: { 'err-1': ['C:/x.txt'] } })
    if (steer?.type !== 'steer') throw new Error('no steer')
    render(<I18nProvider lang="es"><SteerBubble item={steer} sessionId="s1" /></I18nProvider>)
    expect(screen.getByTestId('errand-report').textContent).toContain('PC de casa')
    expect(screen.queryByTestId('steer-message')).toBeNull()
  })

  it('the conversation that does the errands of another environment says so in the sidebar', () => {
    const base: SessionSummary = {
      id: 'ses-errand',
      kind: 'CHAT',
      title: 'Informes',
      mode: 'build',
      state: 'active',
      updated_at: '2026-11-30T00:00:00Z',
      project_id: null,
      project_root: null,
      current_cwd: null,
      git_branch: null,
      last_active_at: '2026-11-30T00:00:00Z',
      provider_id: 'provider',
      model_id: 'model',
      permission_profile: 'workspace',
      effective_permission_profile: 'workspace',
    }
    const props: AppSidebarProps = {
      collapsed: false,
      onSearch: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenEngine: vi.fn(),
      onOpenProjectHome: null,
      onNewChat: vi.fn(),
      onOpenFolder: vi.fn(),
      sessions: [
        { ...base, lineage_kind: 'errand', brief: { environment_id: 'env-server', environment_name: 'Servidor', session_id: 'ses-remote' } },
        { ...base, id: 'ses-plain', title: 'Charla' },
        { ...base, id: 'ses-remote-errand', title: 'Registros', engine: 'server-1', lineage_kind: 'errand', brief: { environment_id: 'env-pc', environment_name: 'PC de casa', session_id: 'ses-pc' } },
      ],
      closedSessions: [],
      archivedSessions: [],
      projects: [],
      archivedProjects: [],
      activeId: 'ses-plain',
      onSelectSession: vi.fn(),
      onOpenProject: vi.fn(),
      onCloseSession: vi.fn(),
      onRenameSession: vi.fn(),
      onArchiveSession: vi.fn(),
      onRestoreSession: vi.fn(),
      onForkSession: vi.fn(),
      onDeleteSession: vi.fn(),
      onUpdateProject: vi.fn(),
      onArchiveProject: vi.fn(),
      approvals: [],
    }
    render(<I18nProvider lang="es"><AppSidebar {...props} /></I18nProvider>)
    const icon = screen.getByText('Informes').closest('li')?.querySelector('[data-testid="session-errand-icon"]')
    expect(icon?.getAttribute('title')).toBe('Encargos de Servidor')
    expect(screen.getByTestId('session-errand-from').textContent).toBe('Servidor')
    // A server's row keeps its badge and the icon; the name would leave the title no room.
    const remote = screen.getByText('Registros').closest('li')
    expect(remote?.querySelector('[data-testid="session-errand-icon"]')?.getAttribute('title')).toBe('Encargos de PC de casa')
    expect(remote?.querySelector('[data-testid="session-errand-from"]')).toBeNull()
    expect(screen.getByText('Charla').closest('li')?.querySelector('[data-testid="session-errand-icon"]')).toBeNull()
  })

  it('a conversation born in an Engine routes to it from its first event, not to the one in context', () => {
    resetEnvironmentsForTests()
    // Looking at a conversation of the server: calls without a known conversation go there.
    setContextEngine('server-1')
    expect(engineForCall({ session_id: 'ses_errand' })).toBe('server-1')
    // The errand conversation is born on this computer: its first event says so.
    rememberEventEngine({ engine: 'local', payload: { session_id: 'ses_errand', turn_id: 't1' } })
    expect(engineForCall({ session_id: 'ses_errand' })).toBe('local')
    rememberEventEngine({ engine: 'server-1', payload: { session: { id: 'ses_child' } } })
    expect(engineForCall({ session_id: 'ses_child' })).toBe('server-1')
    // What a list said is not changed by an event.
    rememberSessionEngine('ses_listed', 'server-1')
    rememberEventEngine({ engine: 'local', payload: { session_id: 'ses_listed' } })
    expect(engineForCall({ session_id: 'ses_listed' })).toBe('server-1')
    resetEnvironmentsForTests()
  })
})
