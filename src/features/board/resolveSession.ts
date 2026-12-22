import type { SessionSummary } from '../../services/engine'
import type { SessionResolution } from '../../stores/board'
import { findSession, type Translate } from '../engine/findSession'
import { isSessionHidden } from '../engine/sessionVisibility'

/** Un panel solo se retira por un estado de archivo (closed/archived) o por
 * inexistencia. `interrupted`/`stopped` son estados de runtime: la sesión
 * sigue visible y `session.open` la reanuda, igual que en el sidebar. */
export function resolutionForState(state: SessionSummary['state']): SessionResolution {
  return isSessionHidden({ state }) ? { status: state as 'closed' | 'archived' } : { status: 'active' }
}

/**
 * What became of a conversation that is in none of the lists. While nobody who
 * knows answers, its pane is not touched.
 */
export async function resolveSession(sessionId: string, t: Translate): Promise<SessionResolution> {
  const found = await findSession(sessionId, t)
  return found.status === 'found' ? resolutionForState(found.session.state) : found
}
