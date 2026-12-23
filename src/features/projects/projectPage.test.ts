import { expect, it } from 'vitest'
import type { ProjectSummary, SessionSummary } from '../../services/engine'
import { projectPage } from './projectPage'

const projects = [
  { id: 'proj_here', root: '/repo' },
  { id: 'proj_far', root: '/repo', engine: 'srv' },
] as ProjectSummary[]
const sessions = [
  { id: 'ses_here', project_root: '/repo' },
  { id: 'ses_far', project_id: 'proj_far', project_root: '/repo', engine: 'srv' },
] as SessionSummary[]

it('the page is of the project it was opened for, also with the same folder in two environments', () => {
  const far = projectPage(projects, sessions, '/repo', 'proj_far')
  expect(far).toMatchObject({ project: { id: 'proj_far' }, engine: 'srv', sessions: [{ id: 'ses_far' }] })
  const here = projectPage(projects, sessions, '/repo', 'proj_here')
  expect(here).toMatchObject({ project: { id: 'proj_here' }, engine: 'local', sessions: [{ id: 'ses_here' }] })
  // One that is gone is not replaced by another with its folder.
  expect(projectPage(projects, sessions, '/repo', 'proj_gone').project).toBeNull()
})
