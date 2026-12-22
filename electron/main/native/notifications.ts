/**
 * Notificaciones del sistema (documento 02 §7).
 *
 * «Implementar el adaptador real de sistema, con detección de disponibilidad,
 * dedupe y click que resuelve sesión/turno **sin enviar nada**. Un permiso
 * ausente se muestra como no disponible, no como éxito simulado.»
 *
 * La decisión de *si* notificar no está aquí: la toma `notificationPolicy` en
 * el renderer, que ya comprueba foco y visibilidad del destino. Este módulo
 * solo sabe mostrarla y decir la verdad sobre lo que puede hacer. El
 * interruptor del dueño sí se respeta aquí también: main da avisos propios
 * (la app sigue en la bandeja) que no pasan por el renderer.
 */

import { Notification } from 'electron'

/** Ventana de deduplicación: el mismo aviso repetido no se muestra dos veces. */
export const DEDUPE_WINDOW_MS = 10_000
/**
 * Notificaciones vivas que se conservan: un objeto `Notification` recogido por
 * el recolector deja de recibir el clic, los botones y la respuesta.
 */
export const LIVE_LIMIT = 20
export const REPLY_MAX = 4_000
/** What the system gets to say whether it put a notice up. Past it, nobody knows. */
export const SHOWN_WAIT_MS = 5_000

export type NotificationActionId = 'open' | 'review-plan' | 'send-reply'

export interface NotificationSupport {
  canSend: boolean
  /** Un clic puede llevar a un destino concreto. */
  canActivateTarget: boolean
}

export interface SystemNotification {
  title: string
  body: string
  /** Qué abrir al hacer clic. Es una referencia, no una acción. */
  target?: NotificationRef
  /** Sin sonido del sistema: la app reproduce su propio tono. */
  silent?: boolean
  /** Botones (#64): abrir, abrir en el plan o enviar la respuesta propuesta. Nunca aprobar un permiso. */
  actions?: Array<{ id: NotificationActionId; label: string }>
  /** Caja «Responder» (#64). */
  reply?: { placeholder: string }
}

/** A qué se refiere un aviso: una conversación, un turno o una respuesta propuesta. */
export interface NotificationRef {
  sessionId?: string
  turnId?: string
  proposalId?: string
}

export interface ActivatedTarget extends NotificationRef {
  action?: NotificationActionId
}

/** Clave de dedupe: mismo título, cuerpo y destino. */
function keyOf(notification: SystemNotification): string {
  const { sessionId = '', turnId = '', proposalId = '' } = notification.target ?? {}
  return `${notification.title}${notification.body}${sessionId}${turnId}${proposalId}`
}

export interface NotificationsDeps {
  /** Se llama al hacer clic o al pulsar un botón: el renderer decide a dónde ir. No envía nada. */
  onActivate: (target: ActivatedTarget) => void
  /** Lo que el dueño escribió en «Responder»: el renderer lo manda a esa conversación. */
  onReply?: (reply: { target: NotificationRef; text: string }) => void
  /** Trae la ventana al frente cuando el usuario pulsa la notificación. */
  focusWindow: () => void
}

export function createNotifications(deps: NotificationsDeps) {
  const recent = new Map<string, number>()
  const live = new Set<Notification>()
  /** On until the renderer says what the owner chose. */
  let enabled = true
  const keep = (native: Notification) => {
    live.add(native)
    while (live.size > LIVE_LIMIT) live.delete(live.values().next().value as Notification)
  }

  return {
    /**
     * Disponibilidad real. En Linux sin servicio de notificaciones y en
     * Windows sin permiso, `isSupported()` es falso y se dice.
     */
    support(): NotificationSupport {
      const canSend = Notification.isSupported()
      return { canSend, canActivateTarget: canSend }
    },

    setEnabled(next: boolean): void {
      enabled = next
    },

    /**
     * `true` only when the system says it put the notice up. Off, without
     * support, repeated, failed or without a word from the system in time, it
     * is `false`: asked for is not shown, and nobody may count it as told.
     */
    async send(notification: SystemNotification): Promise<boolean> {
      if (!enabled || !Notification.isSupported()) return false

      const key = keyOf(notification)
      const now = Date.now()
      const last = recent.get(key)
      if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return false
      recent.set(key, now)
      // La tabla no crece sin fin: se purga lo caducado en cada envío.
      for (const [entry, at] of recent) if (now - at >= DEDUPE_WINDOW_MS) recent.delete(entry)

      const actions = notification.actions ?? []
      const reply = notification.reply && deps.onReply ? notification.reply : null
      const native = new Notification({
        title: notification.title,
        body: notification.body,
        // Con los tonos de Rinari activos, el aviso del sistema no suena aparte.
        silent: notification.silent === true,
        ...(actions.length > 0 ? { actions: actions.map((action) => ({ type: 'button' as const, text: action.label })) } : {}),
        ...(reply ? { hasReply: true, replyPlaceholder: reply.placeholder } : {}),
      })
      const target = notification.target ?? {}
      const done = () => live.delete(native)
      native.on('click', () => {
        done()
        deps.focusWindow()
        // Solo resuelve el destino; no reenvía ni ejecuta nada.
        deps.onActivate(target)
      })
      native.on('action', (details) => {
        done()
        const action = actions[details.actionIndex]
        deps.focusWindow()
        deps.onActivate(action ? { ...target, action: action.id } : target)
      })
      native.on('reply', (details) => {
        done()
        const text = details.reply.trim().slice(0, REPLY_MAX)
        // Responder no trae la ventana: el mensaje entra en esa conversación.
        if (text) deps.onReply?.({ target, text })
      })
      native.on('close', done)
      keep(native)
      return new Promise<boolean>((resolve) => {
        const unknown = setTimeout(() => resolve(false), SHOWN_WAIT_MS)
        const say = (shown: boolean) => {
          clearTimeout(unknown)
          resolve(shown)
        }
        native.on('show', () => say(true))
        native.on('failed', (_event, error) => {
          done()
          // Nobody saw it, so the same notice is not a repeated one.
          if (recent.get(key) === now) recent.delete(key)
          console.warn('[rinari] the system could not show a notice:', error)
          say(false)
        })
        native.show()
      })
    },
  }
}
