/**
 * «Usar este equipo desde fuera» (plan «Entornos», E3): el reparto de los
 * eventos de este Engine entre las ventanas remotas que lo usan a través del
 * Gateway.
 *
 * El filtro vive aquí, en la PC (D2): el Gateway reenvía la apertura y el
 * cierre de cada ventana con su origen y las conversaciones que tiene a la
 * vista; esta pieza manda cada evento una sola vez, con la lista de ventanas
 * que lo reciben, y a las demás un resumen de esa conversación solo cuando
 * cambia. Las colas por ventana y el corte por lentitud siguen en el Gateway.
 *
 * El texto que se va escribiendo se agrupa antes de salir: unas pocas
 * actualizaciones por segundo en vez de una por token. Esos deltas no llevan
 * `seq` (el Engine no los guarda), así que agruparlos no abre huecos.
 */

/** De dónde viene una ventana: lo que el Engine guarda como origen del mensaje. */
export interface WindowVia {
  window: string
  device?: string
  label?: string
}

export interface RemoteWindow {
  id: string
  via: WindowVia
  /** Las conversaciones a la vista; `null` = todas (lo que pasa al abrir). */
  sessions: Set<string> | null
}

type Frame = Record<string, unknown>

/** Lo que sale hacia el Gateway: `{type: 'event', to?, frame}`. */
export type HostSend = (frame: Frame) => void

export interface HostDispatchOptions {
  /** Cada cuánto sale el texto agrupado, en ms. */
  flushMs?: number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export const TURN_ENDS = new Set(['turn.completed', 'turn.failed', 'turn.cancelled', 'turn.stopped'])
/** La ventana del puente de canales del servidor (plan «Entornos», E4). */
export const CHANNELS_WINDOW = 'channels'
const DELTA = 'model.content.delta'
export const DELTA_FLUSH_MS = 200

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** El origen de una ventana, de lo que mandó el Gateway; algo raro queda como «desktop». */
export function toVia(value: unknown): WindowVia {
  const raw = record(value) ?? {}
  const via: WindowVia = { window: typeof raw.window === 'string' && raw.window ? raw.window : 'desktop' }
  if (typeof raw.device === 'string' && raw.device) via.device = raw.device.slice(0, 120)
  if (typeof raw.label === 'string' && raw.label) via.label = raw.label.slice(0, 120)
  return via
}

/** `null` o una lista de ids: lo que una ventana dice tener a la vista. */
export function toSessions(value: unknown): Set<string> | null {
  if (!Array.isArray(value)) return null
  return new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0).slice(0, 500))
}

interface SessionState {
  running: boolean
  approvals: Set<string>
  questions: Set<string>
  /** De `session.unread.changed` (E5): el siguiente resumen lo lleva. */
  unread: boolean
}

const UNREAD_CHANGED = 'session.unread.changed'

/** Estado, «te espera» y «sin leer» de una conversación, de sus propios eventos. */
export class SessionSummaries {
  private readonly state = new Map<string, SessionState>()

  private entry(sessionId: string): SessionState {
    let state = this.state.get(sessionId)
    if (!state) {
      state = { running: false, approvals: new Set(), questions: new Set(), unread: false }
      this.state.set(sessionId, state)
    }
    return state
  }

  /** Aplica un evento; devuelve la conversación y su resumen, o `null` si no es de una. */
  apply(frame: Frame): { sessionId: string; key: string; payload: Frame } | null {
    const payload = record(frame.payload)
    if (frame.event === UNREAD_CHANGED) {
      // Sin resumen propio: el evento llega tal cual a todas las ventanas.
      for (const item of Array.isArray(payload?.items) ? payload.items : []) {
        const row = record(item)
        if (typeof row?.session_id === 'string' && row.session_id) this.entry(row.session_id).unread = row.unread === true
      }
      return null
    }
    const sessionId = payload?.session_id
    if (typeof sessionId !== 'string' || !sessionId) return null
    const state = this.entry(sessionId)
    const name = frame.event
    if (name === 'turn.started') state.running = true
    else if (typeof name === 'string' && TURN_ENDS.has(name)) {
      state.running = false
      // Lo que pedía ese turno ya no espera: una pregunta o un permiso no le sobreviven.
      state.approvals.clear()
      state.questions.clear()
    } else if (name === 'approval.requested' && typeof payload?.approval_id === 'string') {
      state.approvals.add(payload.approval_id)
    } else if (name === 'approval.resolved' || name === 'approval.expired') {
      state.approvals.delete(String(payload?.approval_id))
    } else if (name === 'question.requested' && typeof payload?.request_id === 'string') {
      // El Engine nombra cada pregunta por `request_id` (`question.resolve` lo pide igual).
      state.questions.add(payload.request_id)
    } else if (name === 'question.resolved' || name === 'question.expired') {
      state.questions.delete(String(payload?.request_id))
    }
    const summary = {
      session_id: sessionId,
      running: state.running,
      waiting: { approvals: state.approvals.size, questions: state.questions.size },
      unread: state.unread,
    }
    return {
      sessionId,
      key: `${summary.running ? 1 : 0}:${summary.waiting.approvals}:${summary.waiting.questions}:${summary.unread ? 1 : 0}`,
      payload: summary,
    }
  }
}

interface PendingDelta {
  key: string
  frame: Frame
  text: string
}

export class HostDispatch {
  private readonly windowsById = new Map<string, RemoteWindow>()
  /** Lo último que cada ventana oyó del resumen de cada conversación que no vigila. */
  private readonly told = new Map<string, Map<string, string>>()
  private readonly summaries = new SessionSummaries()
  private pending: PendingDelta | null = null
  private timer: unknown = null
  private readonly flushMs: number
  private readonly setTimer: (callback: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  constructor(
    private readonly send: HostSend,
    options: HostDispatchOptions = {},
  ) {
    this.flushMs = options.flushMs ?? DELTA_FLUSH_MS
    this.setTimer = options.setTimer ?? ((callback, ms) => {
      const handle = setTimeout(callback, ms)
      handle.unref?.()
      return handle
    })
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout))
  }

  // -- ventanas ---------------------------------------------------------------------

  open(id: string, via: WindowVia, sessions: Set<string> | null): void {
    this.windowsById.set(id, { id, via, sessions })
    this.told.set(id, new Map())
  }

  update(id: string, sessions: Set<string> | null): void {
    const window = this.windowsById.get(id)
    if (!window) return
    window.sessions = sessions
    // Lo que deja de vigilar recibe su resumen desde ahora, aunque no cambie.
    this.told.set(id, new Map())
  }

  close(id: string): void {
    this.windowsById.delete(id)
    this.told.delete(id)
  }

  /** La conexión con el Gateway se cortó: al volver, él reenvía las ventanas abiertas. */
  reset(): void {
    this.windowsById.clear()
    this.told.clear()
    this.dropPending()
  }

  get(id: string): RemoteWindow | undefined {
    return this.windowsById.get(id)
  }

  windows(): RemoteWindow[] {
    return [...this.windowsById.values()]
  }

  // -- eventos ----------------------------------------------------------------------

  /** Un evento de este Engine. Sin ventanas remotas no sale nada. */
  event(frame: Frame): void {
    if (this.windowsById.size === 0 && this.pending === null) {
      // Nadie mira: solo se lleva el estado de cada conversación.
      this.summaries.apply(frame)
      return
    }
    if (frame.event === DELTA) {
      this.bufferDelta(frame)
      return
    }
    this.flush()
    this.deliver(frame)
  }

  /** Lo que quede agrupado sale ya (también al cerrar). */
  flush(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer)
      this.timer = null
    }
    const pending = this.pending
    this.pending = null
    if (!pending) return
    const payload = { ...(record(pending.frame.payload) ?? {}), delta: pending.text }
    this.deliver({ ...pending.frame, payload })
  }

  private dropPending(): void {
    if (this.timer !== null) this.clearTimer(this.timer)
    this.timer = null
    this.pending = null
  }

  private bufferDelta(frame: Frame): void {
    const payload = record(frame.payload) ?? {}
    const key = [payload.session_id, payload.turn_id, payload.model_call_id ?? payload.activity_seq].map(String).join('|')
    const text = typeof payload.delta === 'string' ? payload.delta : ''
    if (this.pending && this.pending.key !== key) this.flush()
    if (this.pending) {
      this.pending.text += text
      this.pending.frame = frame
    } else {
      this.pending = { key, frame, text }
    }
    if (this.timer === null) this.timer = this.setTimer(() => {
      this.timer = null
      this.flush()
    }, this.flushMs)
  }

  private deliver(frame: Frame): void {
    if (this.windowsById.size === 0) {
      // Nadie mira desde fuera: el estado de cada conversación sigue al día
      // para el primer resumen de la próxima ventana.
      this.summaries.apply(frame)
      return
    }
    const summary = this.summaries.apply(frame)
    if (!summary) {
      // No es de una conversación (catálogo, perfiles, ajustes): a todas.
      this.send({ type: 'event', frame })
      return
    }
    const watching: string[] = []
    const behind: string[] = []
    // Una entrega al dueño («mándalo a Telegram») sale por los chats del servidor,
    // de la conversación que sea: la ventana del puente la recibe aunque no la vigile.
    // Un encargo a otro entorno también (E6a): el servidor es quien lo enruta.
    const binding = frame.event === 'channel.requested' ? record(frame.payload)?.binding_id : null
    const toChannels = binding === 'owner' || binding === 'environment'
    for (const window of this.windowsById.values()) {
      const forChannels = toChannels && window.via.window === CHANNELS_WINDOW
      if (window.sessions === null || window.sessions.has(summary.sessionId) || forChannels) {
        watching.push(window.id)
        continue
      }
      const told = this.told.get(window.id) as Map<string, string>
      if (told.get(summary.sessionId) !== summary.key) {
        told.set(summary.sessionId, summary.key)
        behind.push(window.id)
      }
    }
    if (watching.length > 0) this.send({ type: 'event', to: watching, frame })
    if (behind.length > 0) {
      this.send({ type: 'event', to: behind, frame: { type: 'event', event: 'session.summary', payload: summary.payload } })
    }
  }
}
