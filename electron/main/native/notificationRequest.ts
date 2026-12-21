/**
 * Lo que el renderer pide mostrar como notificación del sistema, validado.
 *
 * El cuerpo lo compone el renderer y puede llevar texto del modelo (un
 * resumen, la respuesta que propuso Presencia): un texto largo se recorta
 * con «…» en vez de dejarlo crecer, y nunca se rechaza por largo. Un aviso
 * rechazado no se ve, y lo que avisaba se perdía.
 */

import type { NotificationActionId, SystemNotificationRequest } from '../../shared/contracts'
import {
  NOTIFICATION_BODY_MAX,
  NOTIFICATION_LABEL_MAX,
  NOTIFICATION_PLACEHOLDER_MAX,
  NOTIFICATION_TITLE_MAX,
  clipText,
} from '../../shared/notificationText'
import { ValidationError, assertString } from '../../shared/validation'

const ACTIONS: readonly NotificationActionId[] = ['open', 'review-plan', 'send-reply']

/** Tiene que ser texto; si es largo, se acorta. */
function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`)
  return clipText(value, max)
}

export function assertNotification(value: unknown): SystemNotificationRequest {
  if (!value || typeof value !== 'object') throw new ValidationError('notification must be an object')
  const raw = value as Record<string, unknown>
  const target = raw.target
  if (target !== undefined && (typeof target !== 'object' || target === null || Array.isArray(target))) {
    throw new ValidationError('notification target must be an object')
  }
  const entry = (target ?? {}) as Record<string, unknown>
  const body = text(raw.body, 'body', NOTIFICATION_BODY_MAX)
  const cut = typeof raw.body === 'string' && body !== raw.body
  const actions = raw.actions === undefined ? undefined : (() => {
    if (!Array.isArray(raw.actions) || raw.actions.length > 2) throw new ValidationError('notification actions must be a list of at most 2')
    return raw.actions
      .map((item) => {
        const action = (item ?? {}) as Record<string, unknown>
        if (!ACTIONS.includes(action.id as NotificationActionId)) throw new ValidationError('unknown notification action')
        return { id: action.id as NotificationActionId, label: text(action.label, 'label', NOTIFICATION_LABEL_MAX) }
      })
      // «Enviar» manda la respuesta propuesta tal cual, y su texto es el
      // cuerpo: recortado, el dueño no la leyó entera, así que se abre en la
      // app para enviarla. «Responder» (lo que él escribe) sí queda.
      .filter((action) => !(cut && action.id === 'send-reply'))
  })()
  const reply = raw.reply === undefined ? undefined : (() => {
    const value = (raw.reply ?? {}) as Record<string, unknown>
    return { placeholder: text(value.placeholder, 'placeholder', NOTIFICATION_PLACEHOLDER_MAX) }
  })()
  return {
    title: text(raw.title, 'title', NOTIFICATION_TITLE_MAX),
    body,
    silent: raw.silent === true,
    target: {
      sessionId: entry.sessionId === undefined ? undefined : assertString(entry.sessionId, 'sessionId', 128),
      turnId: entry.turnId === undefined ? undefined : assertString(entry.turnId, 'turnId', 128),
      proposalId: entry.proposalId === undefined ? undefined : assertString(entry.proposalId, 'proposalId', 128),
    },
    ...(actions && actions.length > 0 ? { actions } : {}),
    ...(reply ? { reply } : {}),
  }
}
