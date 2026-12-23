import { commandMessage, engineApi, isCommandError, type SessionSummary } from '../../services/engine'
import { LOCAL_ENGINE, engineOfSession, rememberSessionEngine } from '../../platform/environments'
import { environmentLabel, environmentOf, useEnvironments, type EnvironmentView } from '../../stores/environments'
import type { useI18n } from '../../i18n'

export type Translate = ReturnType<typeof useI18n>['t']

export type FoundSession =
  | { status: 'found'; session: SessionSummary }
  /** Every environment it could be in says it does not exist. */
  | { status: 'not_found'; message: string }
  /** Whoever could say it did not answer. */
  | { status: 'unknown'; message: string }

const isNotFound = (error: unknown) => isCommandError(error) && (error.code === 'NOT_FOUND' || error.code === 'SESSION_NOT_FOUND')

/**
 * The server that does not answer now, if a conversation lives in one. Also the
 * one whose connection was lost and is being recovered (`degraded`).
 */
function offlineEnvironment(engine: string | null): EnvironmentView | null {
  const environment = engine && engine !== LOCAL_ENGINE ? environmentOf(engine) : undefined
  return environment && environment.state !== 'ready' ? environment : null
}

/**
 * «En X, sin conexión ahora», or null when it can be asked. This computer's
 * Rinari is not judged here: whoever asks waits for it to be ready.
 */
export function offlineNote(engine: string | null, t: Translate): string | null {
  const environment = offlineEnvironment(engine)
  return environment ? t('environments.inOffline', { name: environmentLabel(environment, t('servers.thisComputer')) }) : null
}

/** Whether the Rinari that has a conversation answers now. `starting`: this computer's, which is not ready yet. */
export type SessionConnection = 'online' | 'starting' | 'offline'

/** `localReady`: this computer's Rinari, which whoever asks already follows. */
export function sessionConnection(sessionId: string, localReady: boolean): SessionConnection {
  const engine = engineOfSession(sessionId)
  if (engine === null || engine === LOCAL_ENGINE) return localReady ? 'online' : 'starting'
  return offlineEnvironment(engine) ? 'offline' : 'online'
}

/**
 * A conversation's row, from the environment it lives in. Without knowing which
 * one, all of them are asked: the first that has it answers, and only when every
 * one says no is it gone.
 */
export async function findSession(sessionId: string, t: Translate): Promise<FoundSession> {
  const home = engineOfSession(sessionId)
  const places = home ? [home] : useEnvironments.getState().environments.map((environment) => environment.engine)
  const asked = places.map(async (engine): Promise<FoundSession> => {
    const offline = offlineNote(engine, t)
    if (offline) return { status: 'unknown', message: offline }
    try {
      const { session } = await engineApi.sessionGet(sessionId, engine)
      rememberSessionEngine(sessionId, engine)
      return { status: 'found', session: { ...session, engine } }
    } catch (error) {
      return { status: isNotFound(error) ? 'not_found' : 'unknown', message: commandMessage(error) }
    }
  })
  // One that has it does not wait for the ones that take long.
  const found = asked.map((answer) => answer.then((value) => (value.status === 'found' ? value : Promise.reject(value))))
  return Promise.any(found).catch(async () => {
    const answers = await Promise.all(asked)
    return answers.find((answer) => answer.status === 'unknown') ?? answers[0] ?? { status: 'unknown', message: '' }
  })
}
