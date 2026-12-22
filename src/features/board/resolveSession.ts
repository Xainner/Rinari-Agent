import { commandMessage, engineApi, isCommandError, type SessionSummary } from '../../services/engine'
import { LOCAL_ENGINE, engineOfSession, rememberSessionEngine } from '../../platform/environments'
import { environmentLabel, environmentOf, useEnvironments } from '../../stores/environments'
import type { SessionResolution } from '../../stores/board'
import type { useI18n } from '../../i18n'
import { isSessionHidden } from '../engine/sessionVisibility'

type Translate = ReturnType<typeof useI18n>['t']

/** Un panel solo se retira por un estado de archivo (closed/archived) o por
 * inexistencia. `interrupted`/`stopped` son estados de runtime: la sesión
 * sigue visible y `session.open` la reanuda, igual que en el sidebar. */
export function resolutionForState(state: SessionSummary['state']): SessionResolution {
  return isSessionHidden({ state }) ? { status: state as 'closed' | 'archived' } : { status: 'active' }
}

const isNotFound = (error: unknown) => isCommandError(error) && (error.code === 'NOT_FOUND' || error.code === 'SESSION_NOT_FOUND')

/**
 * «En X, sin conexión ahora», or null when it can be asked. This computer's
 * Rinari is not judged here: whoever asks waits for it to be ready.
 */
export function offlineNote(engine: string | null, t: Translate): string | null {
  const environment = engine && engine !== LOCAL_ENGINE ? environmentOf(engine) : undefined
  if (!environment || environment.state === 'ready' || environment.state === 'degraded') return null
  return t('environments.inOffline', { name: environmentLabel(environment, t('servers.thisComputer')) })
}

/**
 * What became of a conversation that is in none of the lists. Only the
 * environment it lives in can say that it is gone; without knowing which one,
 * all of them have to. With one that does not answer nobody knows, and its pane
 * is not touched.
 */
export async function resolveSession(sessionId: string, t: Translate): Promise<SessionResolution> {
  const home = engineOfSession(sessionId)
  const places = home ? [home] : useEnvironments.getState().environments.map((environment) => environment.engine)
  const answers = await Promise.all(places.map(async (engine): Promise<SessionResolution> => {
    const offline = offlineNote(engine, t)
    if (offline) return { status: 'unknown', message: offline }
    try {
      const { session } = await engineApi.sessionGet(sessionId, engine)
      rememberSessionEngine(sessionId, engine)
      return resolutionForState(session.state)
    } catch (error) {
      return isNotFound(error) ? { status: 'not_found' } : { status: 'unknown', message: commandMessage(error) }
    }
  }))
  return answers.find((answer) => answer.status !== 'unknown' && answer.status !== 'not_found')
    ?? answers.find((answer) => answer.status === 'unknown')
    ?? { status: 'not_found' }
}
