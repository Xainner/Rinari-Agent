import { expect, it } from 'vitest'
import type { BoardPane } from '../../stores/board'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { panesOnFolderOf } from './sharedFolder'
import { projectFixture, sessionFixture } from './testUtils'

const pane = (id: string, extra: Partial<BoardPane> = {}): BoardPane => ({ paneId: `pane_${id}`, sessionId: id, width: 700, collapsed: false, ...extra })

it('two panes share a folder by where they really write, not by their project', () => {
  const project = projectFixture('proj_a', 'Backend API')
  const sessions = [
    sessionFixture('ses_here', 'En la carpeta', 'proj_a'),
    sessionFixture('ses_copy', 'En su copia', 'proj_a', { work_root: '/copies/proj_a-1' }),
    sessionFixture('ses_link', 'Por un enlace', 'proj_a', { project_root: '/links/proj_a' }),
    // Another project whose conversation works in this folder.
    sessionFixture('ses_guest', 'De visita', 'proj_b', { work_root: '/repo/proj_a' }),
    sessionFixture('ses_chat', 'Chat suelto'),
  ]
  const panes = [
    ...sessions.map((session) => pane(session.id)),
    pane('', { paneId: 'pane_draft', draft: { projectId: 'proj_a', mode: 'build', permissionProfile: 'workspace' } }),
    pane('ses_unknown'),
  ]
  expect(panesOnFolderOf(project, panes, Object.fromEntries(sessions.map((session) => [session.id, session])), 'Conversación nueva'))
    .toEqual(['En la carpeta', 'Por un enlace', 'De visita', 'Conversación nueva'])
})

it('the same path of another environment is another folder', () => {
  const project = projectFixture('proj_a', 'Backend API')
  const sessions = [sessionFixture('ses_here', 'Aqui', 'proj_a'), sessionFixture('ses_far', 'Alla', 'proj_far', { project_root: '/repo/proj_a' })]
  const byId = Object.fromEntries(sessions.map((session) => [session.id, session]))
  const panes = sessions.map((session) => pane(session.id))
  expect(panesOnFolderOf(project, panes, byId, 'Conversación nueva')).toEqual(['Aqui', 'Alla'])
  rememberSessionEngine('ses_far', 'srv_1')
  expect(panesOnFolderOf(project, panes, byId, 'Conversación nueva')).toEqual(['Aqui'])
  resetEnvironmentsForTests()
})
