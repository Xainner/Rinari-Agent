import type { ProjectSummary, SessionSummary } from '../../services/engine'
import type { BoardPane } from '../../stores/board'
import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'
import { workRoot } from '../projects/workRoot'

/**
 * The panes that write in this project's own folder, by name: its conversations
 * and the drafts for it. One that works in its own copy of the project
 * (`work_root`) writes somewhere else, so it does not count; neither does the
 * same path of another environment. `panes` are the ones of every profile: one
 * that is not on screen writes there all the same.
 */
export function panesOnFolderOf(
  project: Pick<ProjectSummary, 'id' | 'root' | 'canonical_root'>,
  panes: readonly BoardPane[],
  sessionsById: Record<string, SessionSummary>,
  draftName: string,
): string[] {
  const home = (id: string) => engineOfSession(id) ?? LOCAL_ENGINE
  const own = (session: SessionSummary) => {
    if (home(session.id) !== home(project.id)) return false
    const root = workRoot(session)
    if (root !== null && (root === project.root || root === project.canonical_root)) return true
    // The same project written another way (a link, a short name): its copy is the only other folder it can be in.
    return session.project_id === project.id && !session.work_root
  }
  return [
    ...panes.flatMap((pane) => {
      const session = sessionsById[pane.sessionId]
      return session && own(session) ? [session.title || session.id] : []
    }),
    ...panes.flatMap((pane) => (pane.draft?.projectId === project.id ? [draftName] : [])),
  ]
}
