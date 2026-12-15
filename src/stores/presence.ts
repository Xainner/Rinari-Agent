import { create } from 'zustand'
import { LOCAL_ENGINE, rememberSessionEngine } from '../platform/environments'
import { engineApi, type PresenceChatPermissions, type SessionSummary } from '../services/engine'

/**
 * Presencia: la conversación continua con Rinari (`presence_v1`).
 *
 * Es un modo que el dueño enciende en Ajustes. Cada Engine guarda una sola
 * conversación y la entrega con `presence.get`; no está en `session.list`, así
 * que su id se recuerda aquí para que la lista de chats no la dé por
 * desaparecida.
 *
 * Vive en un solo entorno (plan «Entornos», E6b): `engine` dice cuál, y todas
 * sus llamadas van ahí. Al cargar se pregunta a cada entorno conectado que la
 * conoce; vive donde está encendida. Moverla es continuar su conversación en
 * otro (Ajustes → Entornos).
 */
interface PresenceStore {
  /** Algún Engine conoce el modo. Sin ninguno no se ofrece nada. */
  supported: boolean
  /** Ya se preguntó en esta conexión. */
  loaded: boolean
  enabled: boolean
  /** El entorno donde vive (o donde se encenderá). */
  engine: string
  sessionId: string | null
  session: SessionSummary | null
  /** «Entrar del todo»: la conversación a pantalla completa con su panel. */
  full: boolean
  /**
   * Con qué permisos trabajan los chats que ella abre (plan 0.4.6 §9.2).
   * `null`: ese Engine todavía no le da manos.
   */
  chatPermissions: PresenceChatPermissions | null
  /**
   * `true`/`false`: solo este equipo (o nada). Una lista: los entornos
   * conectados que conocen el modo.
   */
  load: (engines: boolean | string[]) => Promise<void>
  setEnabled: (enabled: boolean) => Promise<void>
  /** Dónde se encenderá, con el modo apagado (encendida, se mueve). */
  setEngine: (engine: string) => void
  setFull: (full: boolean) => void
  setChatPermissions: (value: PresenceChatPermissions) => Promise<void>
}

type PresenceView = { enabled: boolean; session: SessionSummary | null; chat_permissions?: PresenceChatPermissions }

const ENGINE_KEY = 'rinari.presence.engine'

function storedEngine(): string {
  try {
    return globalThis.localStorage?.getItem(ENGINE_KEY) || LOCAL_ENGINE
  } catch {
    return LOCAL_ENGINE
  }
}

function storeEngine(engine: string): void {
  try {
    globalThis.localStorage?.setItem(ENGINE_KEY, engine)
  } catch {
    // Sin almacenamiento solo se pierde la preferencia.
  }
}

const view = (presence: PresenceView, engine: string) => {
  if (presence.session?.id) rememberSessionEngine(presence.session.id, engine)
  return {
    loaded: true,
    enabled: presence.enabled,
    engine,
    session: presence.session ? { ...presence.session, engine } : null,
    sessionId: presence.session?.id ?? null,
    chatPermissions: presence.chat_permissions ?? null,
  }
}

export const usePresenceStore = create<PresenceStore>((set, get) => ({
  supported: false,
  loaded: false,
  enabled: false,
  engine: LOCAL_ENGINE,
  sessionId: null,
  session: null,
  full: false,
  chatPermissions: null,
  load: async (engines) => {
    const list = engines === true ? [LOCAL_ENGINE] : engines === false ? [] : engines
    if (list.length === 0) {
      set({ supported: false, loaded: false, enabled: false, sessionId: null, session: null, full: false, chatPermissions: null })
      return
    }
    set({ supported: true })
    const preferred = storedEngine()
    const answers = await Promise.all(
      list.map(async (engine) => {
        try {
          return { engine, presence: (await engineApi.presenceGet(engine)).presence as PresenceView }
        } catch {
          return null
        }
      }),
    )
    const seen = answers.filter((item): item is { engine: string; presence: PresenceView } => item !== null)
    if (seen.length === 0) throw new Error('presence-unreachable')
    const on = seen.filter((item) => item.presence.enabled)
    const pick =
      on.find((item) => item.engine === preferred) ??
      on.find((item) => item.engine === LOCAL_ENGINE) ??
      on[0] ??
      seen.find((item) => item.engine === preferred) ??
      seen.find((item) => item.engine === LOCAL_ENGINE) ??
      seen[0]
    set({ ...view(pick.presence, pick.engine), full: pick.presence.enabled ? get().full : false })
  },
  setEnabled: async (enabled) => {
    const engine = get().engine
    const { presence } = await engineApi.presenceSet(enabled, engine)
    storeEngine(engine)
    set({ ...view(presence as PresenceView, engine), full: presence.enabled ? get().full : false })
  },
  setEngine: (engine) => {
    storeEngine(engine)
    set({ engine })
  },
  setFull: (full) => set({ full: full && get().enabled }),
  setChatPermissions: async (value) => {
    const engine = get().engine
    const { presence } = await engineApi.presenceSetChatPermissions(value, engine)
    set({ ...view(presence as PresenceView, engine), full: presence.enabled ? get().full : false })
  },
}))
