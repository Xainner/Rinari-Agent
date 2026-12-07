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
 */

import type { Language } from '../../types'
import type { ContinuedLink } from '../../types/protocol.generated'
import { platform } from '../../platform'
import { LOCAL_ENGINE, rememberSessionEngine } from '../../platform/environments'
import { engineApi, type ContinueCheck, type ImportCheck, type SessionSummary } from '../../services/engine'
import { environmentLabel, environmentOf, type EnvironmentView } from '../../stores/environments'

export const CONTINUE_CAPABILITY = 'session_continue_v1'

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
}

/** La comprobación previa en los dos lados; no crea nada. */
export async function planContinue(sessionId: string, target: string): Promise<ContinuePlan> {
  const { check } = await engineApi.sessionExportCheck(sessionId)
  const there = await engineApi.sessionImportCheck(target, { project: check.project, model: check.model })
  return { check, there }
}

/** Copia la conversación en `target` y devuelve la nueva; la de origen no cambia todavía. */
async function copyTo(sessionId: string, target: string): Promise<SessionSummary> {
  const exported = await engineApi.sessionExport(sessionId)
  const here = await platform().files.media({ session_id: sessionId, path: exported.package.uri })
  const made = await engineApi.sessionImport(target, here.path)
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
export async function movePresence(from: string, to: string, language: Language, thisComputer: string): Promise<SessionSummary> {
  const { presence } = await engineApi.presenceGet(from)
  const sessionId = presence.session?.id
  if (!sessionId) throw new Error('presence-missing')
  rememberSessionEngine(sessionId, from)
  const made = await copyTo(sessionId, to)
  const adopted = await engineApi.presenceAdopt(to, made.id, language)
  await engineApi.presenceRelease(from, language)
  // La que se quedó, ya un chat, dice dónde siguió.
  await engineApi.sessionContinued(sessionId, linkTo(to, made.id, thisComputer)).catch(() => undefined)
  return adopted.presence.session ? { ...adopted.presence.session, engine: to } : made
}
