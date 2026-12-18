/**
 * Seguir una conversación en otro entorno (plan «Entornos», E6b, D21, D22).
 *
 * Los Engines no hablan entre sí: la app lleva el paquete. El de origen lo
 * escribe (`session.export`), la app lo trae a este equipo por el mismo camino
 * que cualquier archivo (`files.media`: un Engine de servidor lo baja, el de
 * aquí da su ruta) y el de destino lo importa (`session.import`; main lo sube
 * si ese destino es un servidor). Después la de origen dice dónde siguió.
 *
 * La Presencia se mueve igual, en el orden de D22: primero la adopta el
 * destino y solo después la suelta el origen.
 *
 * Repetir es seguro: el destino reconoce la conversación por su entorno, su id
 * y su último mensaje, venga en el paquete que venga. Si algo falla a mitad,
 * volver a pulsar hace solo el paso que faltó.
 */

import type { Language } from '../../types'
import type { ContinuedLink } from '../../types/protocol.generated'
import type { EnginesView } from '../../../electron/shared/contracts'
import { platform } from '../../platform'
import { LOCAL_ENGINE, rememberSessionEngine } from '../../platform/environments'
import { engineApi, type ContinueCheck, type ImportCheck, type SessionSummary } from '../../services/engine'
import { environmentLabel, environmentOf, type EnvironmentView } from '../../stores/environments'
import type { MissingConnection } from '../library/library'
import { missingProviderKey } from './providerKey'

export const CONTINUE_CAPABILITY = 'session_continue_v1'

/**
 * Las de la Agency se quedan en su oficina y las de encargos atadas al par que
 * las pidió: ninguna sigue en otro entorno.
 */
export function canContinue(session: Pick<SessionSummary, 'agent_id' | 'lineage_kind'>): boolean {
  return !session.agent_id && session.lineage_kind !== 'errand'
}

/**
 * El límite de subida del Gateway por el que se llega a `engine` (de su lista
 * de entornos), o `null` si es este equipo o el Gateway no lo dice.
 */
export function uploadLimitFor(view: Pick<EnginesView, 'pcs' | 'upload_limits'> | null, engine: string): number | null {
  if (!view || engine === LOCAL_ENGINE) return null
  const remote = view.pcs?.find((pc) => pc.id === engine)?.remote ?? engine
  const limit = view.upload_limits?.[remote]
  return typeof limit === 'number' && limit > 0 ? limit : null
}

/**
 * El paquete pasa por la subida del Gateway: si un lado es remoto y pesa más
 * de lo que acepta, se dice antes de empezar. Devuelve el límite superado.
 */
export function packageTooBig(bytes: number | undefined, limits: Array<number | null>): number | null {
  if (!bytes) return null
  const known = limits.filter((limit): limit is number => limit !== null)
  if (known.length === 0) return null
  const smallest = Math.min(...known)
  return bytes > smallest ? smallest : null
}

/** Los entornos conectados donde una conversación de `engine` puede seguir. */
export function continueTargets(environments: EnvironmentView[], engine: string | undefined): EnvironmentView[] {
  const from = engine || LOCAL_ENGINE
  const here = environments.find((item) => item.engine === from)
  if (!here?.capabilities[CONTINUE_CAPABILITY]) return []
  return environments.filter(
    (item) => item.engine !== from && item.state === 'ready' && item.capabilities[CONTINUE_CAPABILITY] && item.environmentId,
  )
}

/** El enlace a un entorno, con su id y el nombre que se ve. */
export function linkTo(engine: string, sessionId: string, thisComputer: string): ContinuedLink {
  const environment = environmentOf(engine)
  return {
    environment: { id: environment?.environmentId ?? '', name: environmentLabel(environment, thisComputer) },
    session_id: sessionId,
  }
}

/** El id y el nombre del entorno de un enlace (el protocolo lo tipa como objeto libre). */
function linkEnvironment(link: ContinuedLink | null | undefined): { id: string; name: string } {
  const environment = (link?.environment ?? {}) as { id?: unknown; name?: unknown }
  return {
    id: typeof environment.id === 'string' ? environment.id : '',
    name: typeof environment.name === 'string' ? environment.name : '',
  }
}

/** El nombre del entorno de un enlace; vacío si no lo trae. */
export function linkName(link: ContinuedLink | null | undefined): string {
  return linkEnvironment(link).name
}

/** El Engine de este momento que es el entorno de un enlace, si está conectado. */
export function engineOfLink(environments: EnvironmentView[], link: ContinuedLink | null | undefined): string | null {
  const { id } = linkEnvironment(link)
  if (!id) return null
  return environments.find((item) => item.environmentId === id && item.state === 'ready')?.engine ?? null
}

export interface ContinuePlan {
  check: ContinueCheck
  there: ImportCheck
  /** Su modelo se conserva allí pero sin clave: se copia antes de seguir. */
  key?: MissingConnection | null
}

/** La comprobación previa en los dos lados; no crea nada. */
export async function planContinue(sessionId: string, target: string, thisComputer = ''): Promise<ContinuePlan> {
  const { check } = await engineApi.sessionExportCheck(sessionId)
  const there = await engineApi.sessionImportCheck(target, { project: check.project, model: check.model })
  const key = there.model.kept ? await missingProviderKey(check.model?.library_key, target, thisComputer).catch(() => null) : null
  return { check, there, key }
}

/** Copia la conversación en `target` y devuelve la nueva; la de origen no cambia todavía. */
async function copyTo(sessionId: string, target: string): Promise<SessionSummary> {
  const exported = await engineApi.sessionExport(sessionId)
  const here = await platform().files.media({ session_id: sessionId, path: exported.package.uri })
  // Lo que llega al destino siempre es una copia: la de aquí bajada o la subida
  // allí. Una vez dentro, el destino la borra.
  const made = await engineApi.sessionImport(target, here.path, true)
  rememberSessionEngine(made.session.id, target)
  return { ...made.session, engine: target }
}

/** Sigue la conversación en `target`: la nueva allí y, aquí, «siguió en …». */
export async function continueIn(sessionId: string, target: string, thisComputer: string): Promise<SessionSummary> {
  const made = await copyTo(sessionId, target)
  await engineApi.sessionContinued(sessionId, linkTo(target, made.id, thisComputer))
  return made
}

/**
 * Mueve la Presencia de `from` a `to` (D22). Si algo falla antes de soltarla,
 * sigue donde estaba; repetir no duplica (el destino reconoce el paquete).
 */
export async function movePresence(
  from: string,
  to: string,
  language: Language,
  thisComputer: string,
  beforeAdopt?: (libraryKey: string | null) => Promise<void>,
): Promise<SessionSummary> {
  presenceMoving.current = true
  try {
    const { presence } = await engineApi.presenceGet(from)
    const sessionId = presence.session?.id
    if (!sessionId) throw new Error('presence-missing')
    rememberSessionEngine(sessionId, from)
    const made = await copyTo(sessionId, to)
    if (beforeAdopt) {
      // Antes de que empiece allí (su primer turno corre al adoptarla): la clave de su modelo.
      const { check } = await engineApi.sessionExportCheck(sessionId).catch(() => ({ check: null }))
      await beforeAdopt(check?.model?.library_key ?? null)
    }
    const adopted = await engineApi.presenceAdopt(to, made.id, language)
    await engineApi.presenceRelease(from, language)
    // La que se quedó, ya un chat, dice dónde siguió.
    await engineApi.sessionContinued(sessionId, linkTo(to, made.id, thisComputer)).catch(() => undefined)
    return adopted.presence.session ? { ...adopted.presence.session, engine: to } : made
  } finally {
    presenceMoving.current = false
  }
}

/**
 * Mientras se mueve, un instante vive en los dos lados (primero adopta el
 * destino): nadie debe tomarlo por una segunda y soltarla.
 */
export const presenceMoving = { current: false }
