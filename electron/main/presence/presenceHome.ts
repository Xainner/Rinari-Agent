/**
 * Dónde vive Presencia, para sus bandejas de tipo página (plan 0.4.6 §11.2).
 *
 * Vive en un solo entorno: este equipo o un servidor emparejado (plan
 * «Entornos», E6b). Sus bandejas de página son de **este equipo** en los dos
 * casos: la pestaña vive aquí, en el perfil de Presencia, donde el dueño puede
 * entrar; lo que cuenta su título va al Engine donde vive ella.
 *
 * Encendida en más de un sitio (un instante al moverla, o hasta que la app
 * suelte la sobrante), manda la de un servidor, como en la app.
 */
import type { BrowserInbox, InboxHome } from './inboxWatcher'

export interface PresenceHome {
  /** El Engine donde vive: el de este equipo o el de un servidor. */
  engine: string
  sessionId: string
  /** Sus bandejas de tipo página, encendidas. */
  inboxes: BrowserInbox[]
}

export interface PresenceSource {
  engine: string
  /** `presence.get` de ese Engine. */
  get(): Promise<unknown>
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Lo que dice `presence.get` de un Engine: dónde vive y sus bandejas, o `null` si ahí está apagada. */
export function presenceOf(engine: string, answer: unknown): PresenceHome | null {
  const presence = record(record(answer)?.presence)
  const sessionId = record(presence?.session)?.id
  if (presence?.enabled !== true || typeof sessionId !== 'string' || !sessionId) return null
  const listed = record(presence.messages)?.inboxes
  const inboxes: BrowserInbox[] = []
  for (const value of Array.isArray(listed) ? listed : []) {
    const inbox = record(value)
    if (!inbox || inbox.kind !== 'browser' || inbox.enabled !== true) continue
    if (typeof inbox.id !== 'string' || typeof inbox.url !== 'string') continue
    inboxes.push({ id: inbox.id, name: typeof inbox.name === 'string' ? inbox.name : '', url: inbox.url })
  }
  return { engine, sessionId, inboxes }
}

/**
 * Pregunta a cada Engine conectado y devuelve dónde vive. Uno que no contesta
 * no cuenta: si ella vive ahí, mientras tanto no se la vigila.
 */
export async function findPresenceHome(sources: PresenceSource[], localEngine: string): Promise<PresenceHome | null> {
  const answers = await Promise.all(
    sources.map(async (source) => {
      try {
        return presenceOf(source.engine, await source.get())
      } catch {
        return null
      }
    }),
  )
  const on = answers.filter((home): home is PresenceHome => home !== null)
  return on.find((home) => home.engine !== localEngine) ?? on[0] ?? null
}

/**
 * Lo que se le manda a su Engine cuando cambia el contador de una bandeja.
 * Viviendo ella en otro entorno, la página está abierta en esta PC: se dice
 * cuál (`environment`, como la lista su servidor), para que la lea aquí con
 * `environment.use` y no la busque en su navegador de allí.
 */
export function inboxSignalParams(
  home: InboxHome,
  localEngine: string,
  here: { id: string; name: string } | null,
  inboxId: string,
  count: number,
  title: string,
  baseline: boolean,
): Record<string, unknown> {
  return {
    inbox_id: inboxId,
    count,
    title: title.slice(0, 300),
    ...(baseline ? { baseline: true } : {}),
    ...(home.engine !== localEngine && here?.id ? { environment: { id: here.id, name: here.name || here.id } } : {}),
  }
}
