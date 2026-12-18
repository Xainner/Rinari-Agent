/**
 * El navegador que este equipo guarda para Presencia cuando vive en otro
 * entorno (plan 0.4.6 §11.2), y su conversación de uso directo de aquí
 * (`environment.use`, RC-17).
 *
 * Son el mismo navegador: el suyo en esta PC. Las pestañas de sus bandejas
 * tienen que estar donde ella las busca cuando usa la PC desde el servidor, y
 * donde el dueño entra a ellas desde el panel de su conversación. Así que:
 *
 * - si el uso directo pide navegador y este equipo le guarda uno (solo del
 *   host), lo **adopta**: desde ahí es de esa conversación y de su Engine
 *   (control, pestañas, herramientas), y la de otro entorno lo sigue viendo
 *   (`keptFor`);
 * - si este equipo va a guardarle uno y su uso directo ya tiene navegador en
 *   su perfil, se usa ese.
 *
 * Aquí solo están las reglas, sobre lo mínimo de un contexto; el registro las
 * aplica a sus vistas.
 */

export interface KeptContext {
  sessionId: string
  partition: string
  /** Solo del host: lo guarda este equipo y ningún Engine sabe de él. */
  hostOnly?: boolean
  /** La conversación de otro entorno para la que se guarda, si no es `sessionId`. */
  keptFor?: string
}

/**
 * La conversación `sessionId` pide su navegador y no tiene: si corre el uso
 * directo de una Presencia (`source`) cuyo navegador guarda este equipo, ese
 * es el suyo.
 */
export function keptToAdopt<T extends KeptContext>(
  source: string | null,
  find: (sessionId: string) => T | undefined,
): T | undefined {
  if (!source) return undefined
  const kept = find(source)
  return kept?.hostOnly && kept.sessionId === source ? kept : undefined
}

/** Lo adopta esa conversación: ya es de su Engine, y la de otro entorno lo sigue viendo. */
export function adoptKept(context: KeptContext, sessionId: string): void {
  context.keptFor = context.sessionId
  context.sessionId = sessionId
  context.hostOnly = false
}

/**
 * Este equipo va a guardarle navegador a Presencia en otro entorno: si su uso
 * directo de aquí ya tiene uno en su perfil, se usa ese.
 */
export function directToShare<T extends KeptContext>(
  directSessionId: string | null,
  profile: string,
  find: (sessionId: string) => T | undefined,
): T | undefined {
  const direct = directSessionId ? find(directSessionId) : undefined
  return direct && direct.sessionId === directSessionId && direct.partition === profile && !direct.hostOnly && !direct.keptFor
    ? direct
    : undefined
}

/**
 * Cómo se describe el navegador que ve la conversación `sessionId`: `host`, el
 * que este equipo guarda sin Engine; `direct`, el que adoptó su uso directo
 * (lo describe el Engine de aquí con el id de esa); `null`, ninguno de estos.
 */
export function keptKind(context: KeptContext | undefined, sessionId: string): 'host' | 'direct' | null {
  if (!context) return null
  if (context.hostOnly) return 'host'
  if (context.keptFor === sessionId && context.sessionId !== sessionId) return 'direct'
  return null
}
