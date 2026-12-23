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

import { randomUUID } from 'node:crypto'

import { Notification } from 'electron'

import type { NotificationActionId, NotificationTarget } from '../../shared/contracts'
import type { NoticeMemory } from './noticeMemory'
import { noticeIdOf, noticeXml } from './noticeXml'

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
/** Notices already answered that are remembered, to answer each one once. */
const ANSWERED_KEPT = 200

export interface NotificationSupport {
  canSend: boolean
  /** Un clic puede llevar a un destino concreto. */
  canActivateTarget: boolean
}

export interface SystemNotification {
  title: string
  body: string
  /** Qué abrir al hacer clic. Es una referencia, no una acción. */
  target?: NotificationTarget
  /** Sin sonido del sistema: la app reproduce su propio tono. */
  silent?: boolean
  /** Botones (#64): abrir, abrir en el plan o enviar la respuesta propuesta. Nunca aprobar un permiso. */
  actions?: Array<{ id: NotificationActionId; label: string }>
  /** Caja «Responder» (#64). */
  reply?: { placeholder: string }
}

/** Clave de dedupe: mismo título, cuerpo y destino. */
function keyOf(notification: SystemNotification): string {
  const { kind = '', sessionId = '', turnId = '', requestId = '', proposalId = '', taskId = '', runId = '', name = '', engine = '' } = notification.target ?? {}
  return JSON.stringify([notification.title, notification.body, kind, sessionId, turnId, requestId, proposalId, taskId, runId, name, engine])
}

export interface NotificationsDeps {
  /** Se llama al hacer clic o al pulsar un botón: el renderer decide a dónde ir. No envía nada. */
  onActivate: (target: NotificationTarget) => void
  /** Lo que el dueño escribió en «Responder»: el renderer lo manda a esa conversación. */
  onReply?: (reply: { target: NotificationTarget; text: string }) => void
  /** Trae la ventana al frente cuando el usuario pulsa la notificación. */
  focusWindow: () => void
  /** What each notice was about, also the ones sent before this start. */
  memory: NoticeMemory
  /** The button that sends what was written in the notice, in the app's language. */
  replyLabel: () => string
  /** Tests only. */
  platform?: NodeJS.Platform
}

/** What was done with a notice: a click, one of its buttons (by its place) or an answer. */
type Done = { action?: number; reply?: string }

export function createNotifications(deps: NotificationsDeps) {
  const onWindows = (deps.platform ?? process.platform) === 'win32'
  const recent = new Map<string, number>()
  const live = new Map<string, Notification>()
  /** On until the renderer says what the owner chose. */
  let enabled = true
  const keep = (id: string, native: Notification) => {
    live.set(id, native)
    while (live.size > LIVE_LIMIT) live.delete(live.keys().next().value as string)
  }

  /** Sent since this page loaded: whoever sent them still remembers what for. */
  const ofThisPage = new Set<string>()
  const answered = new Set<string>()
  /** Until the page can open what a notice says, what was asked of it waits here. */
  let listening = false
  let waiting: Array<{ opens: boolean; run: () => void }> = []
  const whenListening = (opens: boolean, run: () => void) => {
    if (listening) return run()
    // Only one thing can be in front: the last one asked for. An answer or a
    // button that sends something is never dropped.
    if (opens) waiting = waiting.filter((item) => !item.opens)
    waiting.push({ opens, run })
  }

  /**
   * One notice, answered once: Windows tells it to its object and to
   * `handleActivation`, in any order, and to only one of them when the object
   * is gone.
   */
  const attend = (id: string | null, { action, reply }: Done) => {
    if (id !== null) {
      if (answered.has(id)) return
      answered.add(id)
      if (answered.size > ANSWERED_KEPT) answered.delete(answered.values().next().value as string)
      live.delete(id)
    }
    const notice = id === null ? undefined : deps.memory.find(id)
    if (id !== null) deps.memory.forget(id)
    const about = (): NotificationTarget => {
      // One nobody remembers: the bell has what it said.
      if (!notice) return { kind: 'bell', earlier: true }
      return ofThisPage.has(notice.id) ? notice.target : { ...notice.target, earlier: true }
    }
    if (reply !== undefined) {
      const text = reply.trim().slice(0, REPLY_MAX)
      // Responder no trae la ventana: el mensaje entra en esa conversación.
      if (!text) return
      if (!notice) deps.focusWindow()
      whenListening(false, () => deps.onReply?.({ target: about(), text }))
      return
    }
    const button = action === undefined ? undefined : notice?.actions[action]
    deps.focusWindow()
    // Solo resuelve el destino; no reenvía ni ejecuta nada.
    whenListening(button !== 'send-reply', () => deps.onActivate(button ? { ...about(), action: button } : about()))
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

    /** The page can open what a notice says, or no longer can. What waited is told in order. */
    setListening(next: boolean): void {
      listening = next
      if (!next) return
      const asked = waiting
      waiting = []
      for (const item of asked) item.run()
    },

    /** The page is another one, or none: the notices it sent are from before, and it does not listen yet. */
    pageGone(): void {
      listening = false
      ofThisPage.clear()
    },

    /**
     * The clicks Windows tells the app and not to a notice's object: its
     * object is gone, or the click is what started Rinari (that one waits for
     * this call). Asking for support first is what registers the app for them.
     */
    start(): void {
      if (!onWindows || !Notification.isSupported()) return
      Notification.handleActivation((details) => {
        const id = noticeIdOf(details.arguments)
        if (details.type === 'reply') attend(id, { reply: details.reply ?? '' })
        else attend(id, { action: details.type === 'action' ? details.actionIndex : undefined })
      })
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

      const id = randomUUID()
      const actions = notification.actions ?? []
      const reply = notification.reply && deps.onReply ? notification.reply : null
      // Con los tonos de Rinari activos, el aviso del sistema no suena aparte.
      const silent = notification.silent === true
      const native = new Notification({
        id,
        title: notification.title,
        body: notification.body,
        silent,
        ...(actions.length > 0 ? { actions: actions.map((action) => ({ type: 'button' as const, text: action.label })) } : {}),
        ...(reply ? { hasReply: true, replyPlaceholder: reply.placeholder } : {}),
        ...(onWindows ? {
          toastXml: noticeXml(id, {
            title: notification.title,
            body: notification.body,
            actions: actions.map((action) => action.label),
            ...(reply ? { reply: { placeholder: reply.placeholder, label: deps.replyLabel() } } : {}),
            silent,
          }),
        } : {}),
      })
      native.on('click', () => attend(id, {}))
      native.on('action', (details) => attend(id, { action: details.actionIndex }))
      native.on('reply', (details) => attend(id, { reply: details.reply }))
      native.on('close', (details) => {
        // Off the screen is not gone: it stays in the system's list, where it
        // can still be clicked.
        if (details?.reason !== 'timedOut' && details?.reason !== 'applicationHidden') live.delete(id)
      })
      keep(id, native)
      ofThisPage.add(id)
      const target = notification.target ?? {}
      // A reply told again came back, maybe with another text or for someone
      // else: the notice before it no longer says what its buttons would do.
      if (target.proposalId) deps.memory.forgetProposal(target.proposalId)
      deps.memory.keep({ id, target, actions: actions.map((action) => action.id) })
      return new Promise<boolean>((resolve) => {
        const unknown = setTimeout(() => resolve(false), SHOWN_WAIT_MS)
        const say = (shown: boolean) => {
          clearTimeout(unknown)
          resolve(shown)
        }
        native.on('show', () => say(true))
        native.on('failed', (_event, error) => {
          live.delete(id)
          deps.memory.forget(id)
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
