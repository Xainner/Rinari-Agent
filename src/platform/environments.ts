/**
 * A qué entorno va cada llamada al Engine (plan «Entornos», E2).
 *
 * La app trabaja con todos los Engines a la vez: el de este equipo (`local`)
 * y uno por servidor emparejado. Una llamada de una conversación va al
 * entorno de esa conversación; una llamada sin conversación (catálogo,
 * ajustes, crear una conversación) va al entorno «de contexto»: el de la
 * conversación abierta, el elegido en el composer para una nueva o el que se
 * edita en Ajustes. Main enruta lo que el renderer no nombra por lo que ya
 * vio (aprobaciones, preguntas), y si no sabe, a este equipo.
 *
 * Sin React a propósito: lo usa el puente de `platform()` en cada llamada.
 */

export const LOCAL_ENGINE = 'local'

/** Campos de los argumentos del renderer que nombran una conversación o un proyecto. */
const SESSION_ARGS = [
  'session_id',
  'sessionId',
  'ref',
  'reference',
  'session',
  'project_id',
  'projectId',
  'root',
  'project_root',
] as const
/** A file that a conversation keeps says which one in its address: `artifact://<session>/…`. */
const sessionOfArtifact = (uri: unknown) => (typeof uri === 'string' ? /^artifact:\/\/([^/]+)\//.exec(uri)?.[1] : undefined)
/** Ids que main ya sabe enrutar por lo que vio: el renderer no los adivina. */
const ROUTED_BY_MAIN = ['approval_id', 'question_id'] as const

const sessionEngines = new Map<string, string>()
let current = LOCAL_ENGINE
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of [...listeners]) listener()
}

/** Avisa cuando cambia el entorno de contexto (el catálogo y los ajustes lo siguen). */
export function onContextEngineChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function contextEngine(): string {
  return current
}

export function setContextEngine(engine: string | null | undefined): void {
  const next = engine || LOCAL_ENGINE
  if (next === current) return
  current = next
  notify()
}

/**
 * La conversación (o el proyecto, por id o raíz) `id` es del entorno
 * `engine`: lo dicen sus listas o un evento. Los ids son ULID, únicos entre
 * entornos; una raíz igual en dos entornos queda con el último que la listó.
 */
export function rememberSessionEngine(id: string | null | undefined, engine: string | null | undefined): void {
  if (id) assign(id, engine || LOCAL_ENGINE)
}

const moved = new Set<() => void>()

/** Told when it is learnt, or changes, where something lives: what was asked elsewhere is asked again. */
export function onSessionEngine(listener: () => void): () => void {
  moved.add(listener)
  return () => moved.delete(listener)
}

function assign(id: string, engine: string): void {
  if (sessionEngines.get(id) === engine) return
  sessionEngines.set(id, engine)
  for (const listener of [...moved]) listener()
}

/**
 * Un evento de un entorno: la conversación que nombra es de allí. Las que
 * nacen dentro de un Engine (encargos de otro entorno, hijas, tareas) llegan
 * por un evento antes que por una lista; sin esto, una llamada suya iría al
 * entorno de contexto. Lo que ya se sabe por una lista no cambia. An event that
 * lists several (`session.unread.changed`) names them in `items`.
 */
export function rememberEventEngine(event: { engine?: unknown; payload?: unknown } | null | undefined): void {
  const engine = typeof event?.engine === 'string' && event.engine ? event.engine : null
  const payload = event?.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : null
  if (!engine || !payload) return
  const nested = payload.session && typeof payload.session === 'object' ? (payload.session as Record<string, unknown>).id : null
  const listed = Array.isArray(payload.items) ? payload.items.map((item) => (item as { session_id?: unknown } | null)?.session_id) : []
  for (const id of [payload.session_id, nested, ...listed]) {
    if (typeof id === 'string' && id && !sessionEngines.has(id)) assign(id, engine)
  }
}

export function engineOfSession(sessionId: string | null | undefined): string | null {
  return sessionId ? (sessionEngines.get(sessionId) ?? null) : null
}

/** Who answers for a conversation: one that nobody knows yet is taken for this computer's, as Main does. */
export function homeOfSession(sessionId: string): string {
  return engineOfSession(sessionId) ?? LOCAL_ENGINE
}

/**
 * La conversación es de este equipo (o de ningún entorno conocido). Lo que
 * solo existe aquí —el navegador nativo, con sus pestañas y su perfil— es
 * solo de estas: una conversación de un servidor tiene el suyo allí, y el
 * Engine de aquí no la conoce («Session not found»).
 */
export function livesHere(sessionId: string | null | undefined): boolean {
  const owner = engineOfSession(sessionId)
  return owner === null || owner === LOCAL_ENGINE
}

/** Un entorno olvidado: sus conversaciones dejan de enrutarse allí. */
export function forgetEngine(engine: string): void {
  for (const [id, owner] of [...sessionEngines]) if (owner === engine) sessionEngines.delete(id)
  if (current === engine) setContextEngine(LOCAL_ENGINE)
}

/**
 * El entorno de una llamada: el nombrado, el de la conversación que lleva o,
 * sin conversación, el de contexto. `undefined` deja decidir a main (una
 * aprobación o pregunta que ya vio, o este equipo).
 */
export function engineForCall(args: Record<string, unknown> | undefined, explicit?: string | null): string | undefined {
  if (explicit) return explicit
  if (args) {
    for (const value of [...SESSION_ARGS.map((key) => args[key]), sessionOfArtifact(args.uri)]) {
      if (typeof value === 'string') {
        const owner = sessionEngines.get(value)
        if (owner) return owner
      }
    }
    if (ROUTED_BY_MAIN.some((key) => typeof args[key] === 'string')) return undefined
    if (SESSION_ARGS.some((key) => typeof args[key] === 'string' && args[key] !== '')) {
      // Una conversación que aún no está en la lista: main sabe de quién es si la vio.
      return current === LOCAL_ENGINE ? undefined : current
    }
  }
  return current === LOCAL_ENGINE ? undefined : current
}

/** Solo pruebas. */
export function resetEnvironmentsForTests(): void {
  sessionEngines.clear()
  current = LOCAL_ENGINE
  listeners.clear()
}
