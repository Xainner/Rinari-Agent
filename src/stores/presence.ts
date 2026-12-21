import { create } from 'zustand'
import { LOCAL_ENGINE, rememberSessionEngine } from '../platform/environments'
import { useEnvironments } from './environments'
import {
  engineApi,
  type PresenceAction,
  type PresenceAutonomy,
  type PresenceAutonomyChange,
  type PresenceChatPermissions,
  type PresenceInboxDraft,
  type PresenceInboxItem,
  type PresenceMessages,
  type PresenceOrder,
  type PresenceReply,
  type PresenceRuleDraft,
  type SessionSummary,
  type PresenceReplyAction,
} from '../services/engine'

export type PresenceMessagesChange = {
  inboxes?: PresenceInboxDraft[]
  rules?: PresenceRuleDraft[]
  unknown?: PresenceMessages['unknown']
  max_in_row?: number
}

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
 *
 * Con autonomía (`presence_autonomy_v1`, idea-presencia §5) guarda también
 * sus encargos, lo que hizo sola y lo que te guardó: se vuelven a leer
 * cuando el Engine dice que cambiaron (`presence.autonomy.changed`).
 *
 * Con «Rinari atiende tus mensajes» (plan 0.4.6 §11.2), sus bandejas, las
 * reglas por persona y las respuestas que propuso o envió.
 */
interface PresenceStore {
  /** Algún Engine conoce el modo. Sin ninguno no se ofrece nada. */
  supported: boolean
  /** Ya se preguntó en esta conexión. */
  loaded: boolean
  enabled: boolean
  /** El entorno donde vive (o donde se encenderá). */
  engine: string
  /**
   * Vive en un servidor que ahora no responde («vivir en el servidor», pieza
   * 3): sigue siendo la de allí, con lo último que se supo de ella. Aquí no se
   * abre otra y lo que se le escribe espera en `presenceOutbox`.
   */
  away: boolean
  /**
   * Otros entornos donde también está encendida. Nunca hay dos: manda la del
   * servidor y las demás se sueltan (quedan como chat).
   */
  duplicates: string[]
  /**
   * El servidor del que se la recuperó en esta PC volvió con la suya (pieza
   * 4): manda la de aquí hasta que el dueño elija con cuál se queda.
   */
  contested: string | null
  /** Vive aquí ya (se la recuperó o se la trajo): deja de esperar a su servidor. */
  liveHere: (engine: string) => void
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
  /** El freno, horas de silencio, topes y pulso. `null`: ese Engine no la tiene. */
  autonomy: PresenceAutonomy | null
  orders: PresenceOrder[]
  /** Lo último que hizo sola, lo más nuevo primero. */
  actions: PresenceAction[]
  /** Lo que te guardó y aún no viste (atención ahora o luego). */
  kept: PresenceInboxItem[]
  refreshAutonomy: () => Promise<void>
  setAutonomy: (change: PresenceAutonomyChange) => Promise<void>
  setOrderStatus: (id: string, status: 'active' | 'paused') => Promise<void>
  deleteOrder: (id: string) => Promise<void>
  undoAction: (id: string) => Promise<PresenceAction>
  markKeptSeen: (ids?: string[]) => Promise<void>
  /** Bandejas y reglas. `null`: ese Engine no atiende mensajes. */
  messages: PresenceMessages | null
  /** Lo que propuso o envió, lo más nuevo primero. */
  replies: PresenceReply[]
  setMessages: (change: PresenceMessagesChange) => Promise<void>
  resolveProposal: (id: string, action: PresenceReplyAction, text?: string) => Promise<PresenceReply>
}

type PresenceView = {
  enabled: boolean
  session: SessionSummary | null
  chat_permissions?: PresenceChatPermissions
  autonomy?: PresenceAutonomy
  messages?: PresenceMessages
}

/** Cuántas acciones de «Hice sola» se traen. */
const ACTIONS = 20
const KEPT = 50

const ENGINE_KEY = 'rinari.presence.engine'
const HOME_KEY = 'rinari.presence.home.v1'

/** Lo último que se supo de dónde vive, para no perderla si su servidor calla. */
type RememberedHome = { engine: string; enabled: boolean; sessionId: string | null; session: SessionSummary | null }

function rememberedHome(): RememberedHome | null {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(HOME_KEY) ?? 'null') as RememberedHome | null
    return value && typeof value.engine === 'string' ? value : null
  } catch {
    return null
  }
}

const RECOVERED_KEY = 'rinari.presence.recovered.v1'

/** Se la recuperó en esta PC desde la copia de un servidor que no respondía. */
export type RecoveredFrom = { from: string; environmentId: string; at: number }

export function recoveredFrom(): RecoveredFrom | null {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(RECOVERED_KEY) ?? 'null') as RecoveredFrom | null
    return value && typeof value.from === 'string' ? value : null
  } catch {
    return null
  }
}

export function markRecovered(value: RecoveredFrom | null): void {
  try {
    if (value) globalThis.localStorage?.setItem(RECOVERED_KEY, JSON.stringify(value))
    else globalThis.localStorage?.removeItem(RECOVERED_KEY)
  } catch {
    // Sin almacenamiento, al volver el servidor manda la suya (como sin recuperar).
  }
}

function rememberHome(home: RememberedHome): void {
  try {
    globalThis.localStorage?.setItem(HOME_KEY, JSON.stringify(home))
  } catch {
    // Sin almacenamiento, un servidor caído se ve como «apagada».
  }
}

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
  rememberHome({ engine, enabled: presence.enabled, sessionId: presence.session?.id ?? null, session: presence.session ?? null })
  return {
    loaded: true,
    enabled: presence.enabled,
    away: false,
    engine,
    session: presence.session ? { ...presence.session, engine } : null,
    sessionId: presence.session?.id ?? null,
    chatPermissions: presence.chat_permissions ?? null,
    autonomy: presence.autonomy ?? null,
    messages: presence.messages ?? null,
  }
}

export const usePresenceStore = create<PresenceStore>((set, get) => ({
  supported: false,
  loaded: false,
  enabled: false,
  engine: LOCAL_ENGINE,
  away: false,
  duplicates: [],
  contested: null,
  sessionId: null,
  session: null,
  full: false,
  chatPermissions: null,
  autonomy: null,
  orders: [],
  actions: [],
  kept: [],
  messages: null,
  replies: [],
  load: async (engines) => {
    const list = engines === true ? [LOCAL_ENGINE] : engines === false ? [] : engines
    if (list.length === 0) {
      set({ supported: false, loaded: false, enabled: false, away: false, duplicates: [], contested: null, sessionId: null, session: null, full: false, chatPermissions: null, autonomy: null, orders: [], actions: [], kept: [], messages: null, replies: [] })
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
    // Vive en un servidor que ahora no contesta (o aún conecta): sigue siendo
    // la de allí. Se ve lo último que se supo y aquí no se enciende otra.
    const home = rememberedHome()
    if (
      home?.enabled &&
      home.engine !== LOCAL_ENGINE &&
      !seen.some((item) => item.engine === home.engine) &&
      useEnvironments.getState().environments.some((item) => item.engine === home.engine)
    ) {
      if (home.sessionId) rememberSessionEngine(home.sessionId, home.engine)
      set({
        loaded: true,
        enabled: true,
        away: true,
        duplicates: [],
        contested: null,
        engine: home.engine,
        sessionId: home.sessionId,
        session: home.session ? { ...home.session, engine: home.engine } : null,
        chatPermissions: null,
        autonomy: null,
        messages: null,
      })
      return
    }
    if (seen.length === 0) throw new Error('presence-unreachable')
    const on = seen.filter((item) => item.presence.enabled)
    // Recuperada aquí desde la copia de un servidor: si ese servidor vuelve con
    // la suya, manda la de aquí hasta que el dueño elija (idea-presencia §7.1).
    const recovered = recoveredFrom()
    const back = recovered ? seen.find((item) => item.engine === recovered.from) : undefined
    if (recovered && back && !back.presence.enabled) markRecovered(null)
    const here = on.find((item) => item.engine === LOCAL_ENGINE)
    const contested = recovered && back?.presence.enabled && here ? recovered.from : null
    // Encendida en más de un sitio: manda la de un servidor.
    const remoteOn = on.filter((item) => item.engine !== LOCAL_ENGINE)
    const pick =
      (contested ? here : undefined) ??
      remoteOn.find((item) => item.engine === preferred) ??
      remoteOn[0] ??
      on[0] ??
      seen.find((item) => item.engine === preferred) ??
      seen.find((item) => item.engine === LOCAL_ENGINE) ??
      seen[0]
    set({
      ...view(pick.presence, pick.engine),
      duplicates: on.filter((item) => item.engine !== pick.engine && item.engine !== contested).map((item) => item.engine),
      contested,
      full: pick.presence.enabled ? get().full : false,
    })
    if (pick.presence.autonomy) void get().refreshAutonomy().catch(() => {})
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
  liveHere: (engine) => {
    storeEngine(engine)
    rememberHome({ engine, enabled: true, sessionId: null, session: null })
    set({ engine, away: false })
  },
  setFull: (full) => set({ full: full && get().enabled }),
  setChatPermissions: async (value) => {
    const engine = get().engine
    const { presence } = await engineApi.presenceSetChatPermissions(value, engine)
    set({ ...view(presence as PresenceView, engine), full: presence.enabled ? get().full : false })
  },
  refreshAutonomy: async () => {
    const engine = get().engine
    if (!get().autonomy) return
    const [presence, orders, actions, kept] = await Promise.all([
      engineApi.presenceGet(engine),
      engineApi.presenceOrders(engine),
      engineApi.presenceActions({ limit: ACTIONS }, engine),
      engineApi.presenceInbox({ unseen: true, limit: KEPT }, engine),
    ])
    if (get().engine !== engine) return
    const messages = (presence.presence as PresenceView).messages ?? null
    // Un Engine sin mensajes no conoce el método: no se le pregunta.
    const replies = messages ? (await engineApi.presenceMessages(engine)).replies : []
    if (get().engine !== engine) return
    set({
      autonomy: (presence.presence as PresenceView).autonomy ?? null,
      orders: orders.orders,
      actions: actions.actions,
      kept: kept.items.filter((item) => item.status === 'filed' && item.attention !== 'log'),
      messages,
      replies,
    })
  },
  setAutonomy: async (change) => {
    const engine = get().engine
    const { presence } = await engineApi.presenceSetAutonomy(change, engine)
    set({ autonomy: (presence as PresenceView).autonomy ?? null })
  },
  setOrderStatus: async (id, status) => {
    const engine = get().engine
    const { order } = await engineApi.presenceOrderUpdate(id, { status }, engine)
    set({ orders: get().orders.map((item) => (item.id === id ? order : item)) })
  },
  deleteOrder: async (id) => {
    await engineApi.presenceOrderDelete(id, get().engine)
    set({ orders: get().orders.filter((item) => item.id !== id) })
  },
  undoAction: async (id) => {
    const { action } = await engineApi.presenceActionUndo(id, get().engine)
    set({ actions: get().actions.map((item) => (item.id === id ? action : item)) })
    return action
  },
  markKeptSeen: async (ids) => {
    const kept = get().kept
    const which = ids ?? kept.map((item) => item.id)
    if (which.length === 0) return
    await engineApi.presenceInboxSeen({ ids: which }, get().engine)
    set({ kept: get().kept.filter((item) => !which.includes(item.id)) })
  },
  setMessages: async (change) => {
    const { messages } = await engineApi.presenceMessagesSet(change, get().engine)
    set({ messages })
  },
  resolveProposal: async (id, action, text) => {
    const { proposal } = await engineApi.presenceProposalResolve(id, action, text, get().engine)
    set({ replies: get().replies.map((item) => (item.id === id ? proposal : item)) })
    return proposal
  },
}))
