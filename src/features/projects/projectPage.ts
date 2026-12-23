import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'
import type { ProjectSummary, SessionSummary } from '../../services/engine'

/**
 * What the page of a project shows. The project is the one with the id it was
 * opened with: two environments can have the same folder, and everything the
 * page asks and does goes to that project's one.
 */
export function projectPage(
  projects: ProjectSummary[],
  sessions: SessionSummary[],
  root: string | null,
  projectId: string | null,
): { project: ProjectSummary | null; engine: string | undefined; sessions: SessionSummary[] } {
  if (root === null) return { project: null, engine: undefined, sessions: [] }
  const project = projects.find((item) => (projectId ? item.id === projectId : item.root === root)) ?? null
  const engine = project ? project.engine ?? LOCAL_ENGINE : engineOfSession(projectId) ?? undefined
  return {
    project,
    engine,
    sessions: sessions.filter((item) => (!engine || (item.engine ?? LOCAL_ENGINE) === engine)
      && ((project !== null && item.project_id === project.id) || item.project_root === root)),
  }
}
