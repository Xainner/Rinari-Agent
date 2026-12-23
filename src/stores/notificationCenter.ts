import { create } from 'zustand'

/**
 * Centro de notificaciones: lo que la app avisó (tareas programadas, skills…)
 * queda aquí, agrupado por módulo, además del aviso emergente. Boards no pasa
 * por aquí: su sección se deriva en vivo del estado de los paneles.
 *
 * Es presentación de este escritorio (localStorage, con tope); la verdad de
 * cada cosa sigue en el Engine.
 */
export type NotificationModule = 'schedules' | 'agency' | 'skills' | 'system'

/** `engine`: el entorno donde vive lo que nombra. Sin él (un aviso de antes), el que esté en uso. */
export type NotificationTarget =
  /** `requestId`: el permiso o la pregunta de que habla. */
  | { kind: 'session'; sessionId: string; turnId?: string; requestId?: string; runId?: string; engine?: string }
  /** Tareas programadas, con esa tarea elegida si la nombra. */
  | { kind: 'schedules'; taskId?: string; engine?: string }
  /** Rinari Agency: la vista «Reglas» del chat de un agente. */
  | { kind: 'agency-rules'; agentId: string; engine?: string }
  /** Rinari Agency: la oficina de un equipo (una cadena cortada, un recado entregado). */
  | { kind: 'agency-office'; teamId: string; engine?: string }
  | { kind: 'skills'; skill?: string; engine?: string }
  | { kind: 'providers' }
  /** Ajustes > Acerca de, con la versión ofrecida y su acción. */
  | { kind: 'update' }
  /** Ajustes > Conectores con el detalle de ese conector (p. ej. «hay que reconectar»). */
  | { kind: 'connector'; name: string; engine?: string }

export interface CenterNotification {
  id: string
  module: NotificationModule
  title: string
  /**
   * The app's own text, translated when shown: a notice saved in one
   * language reads in the one the owner switches to. `title` stays as the
   * fallback (an unknown key, or an older entry).
   */
  titleKey?: string
  titleParams?: Record<string, string | number>
  body?: string
  /** ms epoch */
  at: number
  read: boolean
  /** A reminder's own words, kept apart from what is said about its delivery. */
  said?: string
  tone?: 'info' | 'success' | 'warning' | 'error'
  target?: NotificationTarget
  /**
   * A scheduled run its Engine waits to hear was seen (`schedule.seen`):
   * opening this row says so, and it leaves once seen anywhere.
   */
  scheduleRun?: { engine: string; taskId: string; runId: string }
  /**
   * El perfil de Rinari al que pertenece (una tarea de un proyecto, la regla
   * de un agente…). Sin él, es de toda la app (una actualización, un
   * conector) y se ve en cualquier perfil.
   */
  profileId?: string | null
  /**
   * Algo espera al dueño (una tarea programada que pide permiso). Cerrar la
   * campana no lo da por visto: sigue sin leer hasta que se resuelve
   * (`resolveNeedsYou`) o el dueño lo marca a mano.
   */
  needsYou?: boolean
  /**
   * Los permisos por los que espera (`needsYou`) y el entorno que los pidió:
   * al volver a leer lo pendiente (`settleWaiting`), si ninguno sigue
   * esperando, el aviso se va.
   */
  waitingFor?: { engine: string; approvals: string[] }
  /**
   * The scheduled run a «needs you» row is about. It outlives the window, so
   * the next one can say how that run ended instead of leaving it asking.
   */
  asked?: { engine: string; taskId: string; runId: string }
}

/** Si un aviso se ve con este perfil activo: el suyo, o uno de toda la app. */
export function visibleIn(item: CenterNotification, activeId: string | null): boolean {
  return !item.profileId || !activeId || item.profileId === activeId
}

export const NOTIFICATION_CENTER_KEY = 'rinari.notifications.v1'
export const NOTIFICATION_LIMIT = 100
export const NOTIFICATION_MODULES: readonly NotificationModule[] = ['schedules', 'agency', 'skills', 'system']

function load(): CenterNotification[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(NOTIFICATION_CENTER_KEY) ?? '[]')
    return Array.isArray(raw)
      ? raw
        .filter((item) => item && typeof item.id === 'string' && NOTIFICATION_MODULES.includes(item.module))
        .slice(0, NOTIFICATION_LIMIT)
        // «Te necesita» vale mientras esta ventana sigue lo que espera: tras
        // reabrir, lo pendiente de verdad lo dice el Engine (la sección
        // Conversaciones), y un aviso viejo no se queda esperando para siempre.
        .map((item: CenterNotification) => (item.needsYou || item.waitingFor ? { ...item, needsYou: undefined, waitingFor: undefined } : item))
      : []
  } catch {
    return []
  }
}

/** Para las pruebas: vuelve a leer lo guardado, como al abrir la app. */
export function reloadNotificationCenterForTests(): void {
  useNotificationCenter.setState({ items: load() })
}

function save(items: CenterNotification[]) {
  try {
    window.localStorage.setItem(NOTIFICATION_CENTER_KEY, JSON.stringify(items))
  } catch {
    // Storage deshabilitado: el centro dura lo que la ventana.
  }
}

interface NotificationCenterState {
  items: CenterNotification[]
  /** `read`: a row corrected with nothing new to look at stays as it was. */
  push: (item: Omit<CenterNotification, 'id' | 'at' | 'read'> & { id?: string; at?: number; read?: boolean }) => void
  /** Con `profileId`, solo los que se ven en ese perfil (los de otro siguen sin leer allí). */
  markRead: (module?: NotificationModule, profileId?: string | null) => void
  /**
   * Los que la campana enseñó, al cerrarla: verlos es leerlos. Lo que espera
   * al dueño (`needsYou`) no: cerrar no lo resuelve.
   */
  markShownRead: (ids: Iterable<string>) => void
  /** Lo que esperaba al dueño ya se resolvió: el aviso se va, si sigue esperando. */
  resolveNeedsYou: (id: string) => void
  /**
   * Lo que el entorno `engine` dice que espera ahora (`approval.list`, al
   * conectar o reconectar): un «te necesita» suyo, anterior a la pregunta
   * (`askedAt`), cuyos permisos ya no esperan (el Engine se reinició, o se
   * respondieron sin que esta ventana lo oyera), se va.
   */
  settleWaiting: (engine: string, pending: Iterable<string>, askedAt: number) => void
  /** Los avisos de una conversación, cuando se lee en cualquier ventana (E5, D15). */
  markSessionRead: (sessionId: string) => void
  dismiss: (id: string) => void
  clear: (module?: NotificationModule, profileId?: string | null) => void
}

let counter = 0

export const useNotificationCenter = create<NotificationCenterState>((set) => ({
  items: typeof window === 'undefined' ? [] : load(),
  push: (item) =>
    set((state) => {
      const id = item.id ?? `ntf_${Date.now().toString(36)}_${(counter += 1)}`
      const next: CenterNotification = { ...item, id, at: item.at ?? Date.now(), read: item.read ?? false }
      // Mismo id: el aviso se actualiza (p. ej. «te necesita» → «completada»).
      const items = [next, ...state.items.filter((existing) => existing.id !== id)].slice(0, NOTIFICATION_LIMIT)
      save(items)
      return { items }
    }),
  markRead: (module, profileId) =>
    set((state) => {
      const items = state.items.map((item) => (
        (!module || item.module === module) && (profileId === undefined || visibleIn(item, profileId)) ? { ...item, read: true } : item
      ))
      save(items)
      return { items }
    }),
  markShownRead: (ids) =>
    set((state) => {
      const shown = new Set(ids)
      if (!state.items.some((item) => !item.read && !item.needsYou && shown.has(item.id))) return state
      const items = state.items.map((item) => (!item.read && !item.needsYou && shown.has(item.id) ? { ...item, read: true } : item))
      save(items)
      return { items }
    }),
  resolveNeedsYou: (id) =>
    set((state) => {
      if (!state.items.some((item) => item.id === id && item.needsYou)) return state
      const items = state.items.filter((item) => !(item.id === id && item.needsYou))
      save(items)
      return { items }
    }),
  settleWaiting: (engine, pending, askedAt) =>
    set((state) => {
      const still = new Set(pending)
      const gone = (item: CenterNotification) => Boolean(
        item.needsYou && item.waitingFor && item.waitingFor.engine === engine && item.at < askedAt
        && !item.waitingFor.approvals.some((id) => still.has(id)),
      )
      if (!state.items.some(gone)) return state
      const items = state.items.filter((item) => !gone(item))
      save(items)
      return { items }
    }),
  markSessionRead: (sessionId) =>
    set((state) => {
      if (!state.items.some((item) => !item.read && item.target?.kind === 'session' && item.target.sessionId === sessionId)) return state
      const items = state.items.map((item) => (
        item.target?.kind === 'session' && item.target.sessionId === sessionId ? { ...item, read: true } : item
      ))
      save(items)
      return { items }
    }),
  dismiss: (id) =>
    set((state) => {
      if (!state.items.some((item) => item.id === id)) return state
      const items = state.items.filter((item) => item.id !== id)
      save(items)
      return { items }
    }),
  clear: (module, profileId) =>
    set((state) => {
      const items = state.items.filter((item) => (
        (module && item.module !== module) || (profileId !== undefined && !visibleIn(item, profileId))
      ))
      save(items)
      return { items }
    }),
}))

export const selectUnreadCount = (state: NotificationCenterState) => state.items.filter((item) => !item.read).length
/** Los sin leer que se ven con este perfil activo. */
export const selectUnreadCountIn = (activeId: string | null) => (state: NotificationCenterState) =>
  state.items.filter((item) => !item.read && visibleIn(item, activeId)).length

/** Solo tests. */
export function resetNotificationCenterForTests(): void {
  useNotificationCenter.setState({ items: [] })
}
