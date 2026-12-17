/**
 * La copia de Rinari en esta PC («vivir en el servidor», pieza 4;
 * idea-presencia §7.1).
 *
 * Mientras vive en un servidor, la app guarda aquí una copia de su
 * conversación y la pone al día en cada conexión (y cada hora si habló). Es el
 * mismo paquete con el que se muda (`session.export`), guardado fuera de la
 * caché de archivos, que se vacía al abrir la app (`files.keep`).
 *
 * Si el servidor no vuelve, «Recuperar en esta PC» la trae desde esa copia:
 * la importa aquí y la hace la Presencia de este equipo. Lo que pasó en el
 * servidor después de la copia se pierde, y se dice. Si el servidor reaparece
 * con la suya, la app pregunta con cuál se queda (nunca hay dos).
 */

import type { Language } from '../../types'
import { platform } from '../../platform'
import { LOCAL_ENGINE, rememberSessionEngine } from '../../platform/environments'
import { engineApi, type SessionSummary } from '../../services/engine'
import { markRecovered, usePresenceStore } from '../../stores/presence'
import { usePresenceOutbox } from '../../stores/presenceOutbox'

const KEY = 'rinari.presence.copy.v1'
/** Con ella hablando, la copia se rehace como mucho una vez por hora. */
export const COPY_EVERY_MS = 60 * 60_000

export interface PresenceCopy {
  /** El entorno de donde es la copia (el id del servidor en esta app). */
  engine: string
  environmentId: string
  sessionId: string
  /** El paquete, en esta PC. */
  path: string
  size: number
  /** Cuándo se hizo. */
  at: number
  /** Su última actividad al copiarla: sin cambios, no hace falta otra. */
  lastActiveAt: string | null
}

function readAll(): Record<string, PresenceCopy> {
  try {
    const value: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, PresenceCopy>) : {}
  } catch {
    return {}
  }
}

function writeAll(copies: Record<string, PresenceCopy>): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(copies))
  } catch {
    // Sin almacenamiento no hay copia que ofrecer: nada más se rompe.
  }
}

/** La copia de este equipo de la Rinari de un servidor, si la hay. */
export function presenceCopyOf(engine: string): PresenceCopy | null {
  const copy = readAll()[engine]
  return copy && typeof copy.path === 'string' && typeof copy.at === 'number' ? copy : null
}

/** El hueco de la copia: uno por servidor, y la nueva reemplaza a la anterior. */
export function copySlot(environmentId: string): string {
  const id = environmentId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  return `presence-${id || 'server'}`
}

/** Si toca rehacer la copia: no la hay, es de otra conversación, o habló desde la última y pasó una hora. */
export function copyIsDue(copy: PresenceCopy | null, sessionId: string, lastActiveAt: string | null, now: number, onConnect: boolean): boolean {
  if (!copy || copy.sessionId !== sessionId) return true
  if (copy.lastActiveAt === lastActiveAt) return false
  return onConnect || now - copy.at >= COPY_EVERY_MS
}

/** Hace la copia de su conversación en `engine` y la guarda en esta PC. */
export async function takePresenceCopy(engine: string, environmentId: string, sessionId: string, lastActiveAt: string | null): Promise<PresenceCopy> {
  rememberSessionEngine(sessionId, engine)
  const exported = await engineApi.sessionExport(sessionId)
  const here = await platform().files.media({ session_id: sessionId, path: exported.package.uri })
  const kept = await platform().files.keep({ path: here.path, slot: copySlot(environmentId) })
  const copy: PresenceCopy = { engine, environmentId, sessionId, path: kept.path, size: kept.size, at: Date.now(), lastActiveAt }
  writeAll({ ...readAll(), [engine]: copy })
  return copy
}

/**
 * La trae a esta PC desde su copia: la conversación se importa aquí y pasa a
 * ser la Presencia de este equipo. Lo que esperaba en la cola sale hacia ella.
 */
export async function recoverPresenceHere(copy: PresenceCopy, language: Language): Promise<SessionSummary> {
  const made = await engineApi.sessionImport(LOCAL_ENGINE, copy.path)
  rememberSessionEngine(made.session.id, LOCAL_ENGINE)
  const adopted = await engineApi.presenceAdopt(LOCAL_ENGINE, made.session.id, language)
  markRecovered({ from: copy.engine, environmentId: copy.environmentId, at: copy.at })
  usePresenceOutbox.getState().retarget(copy.sessionId, made.session.id, LOCAL_ENGINE)
  usePresenceStore.getState().liveHere(LOCAL_ENGINE)
  return adopted.presence.session ?? made.session
}

/** «17 dic 2026, 10:30»: de cuándo es la copia, en el idioma de la app. */
export function copyWhen(at: number, language: Language): string {
  return new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(at)
}
