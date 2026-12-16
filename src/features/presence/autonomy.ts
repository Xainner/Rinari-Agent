import type { I18nKey } from '../../i18n'
import type { PresenceAction, PresenceInboxItem, PresenceOrder } from '../../services/engine'
import { numberFormat } from '../../lib/numberFormat'

/**
 * La autonomía de Presencia contada en la app (`presence_autonomy_v1`,
 * idea-presencia §5): qué evento fue, por qué actuó sola, qué costó y qué se
 * puede deshacer. El Engine da los hechos; las palabras son de la app, en el
 * idioma del dueño.
 */

type Translate = (key: I18nKey, params?: Record<string, string | number>) => string

const EVENTS = new Set([
  'turn.completed',
  'turn.failed',
  'approval.requested',
  'question.requested',
  'schedule.run.completed',
  'schedule.run.needs_you',
  'channel.requested',
  'repo.pr.created',
  'repo.pr.failed',
  'repo.status.updated',
  'agency.chain.stopped',
  'mcp.status.changed',
  'model.failed',
  'model.fallback',
  'provider.usage.updated',
  'memory.candidate.created',
  'skill.proposed',
  'followup.suggested',
])

/** Categorías que la app ya cuenta por su lado (resultados de chats, chats que esperan). */
export const CHAT_CATEGORIES = new Set<PresenceInboxItem['category']>(['chat_finished', 'chat_failed', 'chat_waiting'])

/** Lo que la app ya avisa por su cuenta: Presencia no lo repite. */
export const ALREADY_NOTIFIED = new Set(['schedule.run.needs_you'])

export function eventLabel(event: string, t: Translate): string {
  return t(EVENTS.has(event) ? (`presence.auto.event.${event}` as I18nKey) : 'presence.auto.event.other')
}

/** «No se pudo abrir un PR: «Panel»». */
export function itemText(item: Pick<PresenceInboxItem, 'event' | 'title'>, t: Translate): string {
  const label = eventLabel(item.event, t)
  return item.title ? t('presence.auto.eventIn', { label, title: item.title }) : label
}

export function costText(usd: number | null, lang: string): string | null {
  if (usd === null || !Number.isFinite(usd)) return null
  const digits = usd > 0 && usd < 0.01 ? 4 : 2
  return numberFormat(lang === 'es' ? 'es' : 'en', { style: 'currency', currency: 'USD', maximumFractionDigits: digits }).format(usd)
}

export function triggerText(action: PresenceAction, orders: readonly PresenceOrder[], t: Translate): string {
  if (action.trigger === 'pulse') return t('presence.auto.trigger.pulse')
  if (action.trigger === 'schedule') {
    return action.reason ? t('presence.auto.trigger.schedule', { name: action.reason }) : t('presence.auto.trigger.scheduleUnnamed')
  }
  const order = orders.find((item) => item.id === action.order_id)
  return t('presence.auto.trigger.order', { text: order?.text ?? action.reason })
}

/** Lo que dice la fila de una acción: su resumen, o en qué quedó si no lo hay. */
export function actionText(action: PresenceAction, t: Translate): string {
  if (action.status === 'running') return t('presence.auto.status.running')
  if (action.summary) return action.summary
  if (action.status !== 'done') return t(`presence.auto.status.${action.status}` as I18nKey)
  return t('presence.auto.noSummary')
}

/** Detalle de la acción: tokens y costo, si los hay. */
export function actionMeta(action: PresenceAction, lang: string, t: Translate): string {
  const tokens = action.input_tokens + action.output_tokens
  const parts = [
    action.status !== 'done' && action.status !== 'running' && action.summary ? t(`presence.auto.status.${action.status}` as I18nKey) : null,
    tokens > 0 ? t('presence.auto.tokens', { n: numberFormat(lang === 'es' ? 'es' : 'en').format(tokens) }) : null,
    costText(action.cost_usd, lang),
  ]
  return parts.filter(Boolean).join(' · ')
}

export const canUndo = (action: PresenceAction) => action.undo.some((step) => step.state === 'can')

export function orderMeta(order: PresenceOrder, t: Translate): string {
  if (order.status === 'paused') return t('presence.auto.orderPaused')
  if (order.fired_count === 0) return t('presence.auto.orderNever')
  return order.fired_count === 1 ? t('presence.auto.orderFiredOne') : t('presence.auto.orderFired', { n: order.fired_count })
}

/**
 * Lo que dice un aviso de `presence.attention`: el resumen de lo que hizo
 * sola, o el evento que no podía esperar. `null` si la app ya lo avisa por
 * su lado (una tarea programada que te necesita) o si no se entiende.
 */
export function attentionText(payload: Record<string, unknown>, t: Translate): { title: string; body: string; sessionId: string | null } | null {
  if (payload.kind === 'action' && payload.action && typeof payload.action === 'object') {
    const action = payload.action as PresenceAction
    return { title: t('presence.attention.title'), body: action.summary || t('presence.auto.noSummary'), sessionId: null }
  }
  if (payload.kind === 'event' && payload.item && typeof payload.item === 'object') {
    const item = payload.item as PresenceInboxItem
    if (ALREADY_NOTIFIED.has(item.event)) return null
    return { title: itemText(item, t), body: item.detail, sessionId: item.session_id ?? null }
  }
  return null
}

/** ms epoch de una fecha ISO del Engine (0 si no se entiende). */
export const isoMs = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0)
