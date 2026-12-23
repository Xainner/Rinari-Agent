import type { I18nKey } from '../../i18n'
import type { PresenceAction, PresenceInboxItem, PresenceOrder, PresenceReply } from '../../services/engine'
import { numberFormat } from '../../lib/numberFormat'
import { CHAIN_MAX_HOPS, chainReasonKey, isChainReason } from '../agency/chainStop'
import { reasonText, summaryText, wasUndelivered } from '../schedules/runReason'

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
  'message.received',
  'presence.note',
])

/** Categorías que la app ya cuenta por su lado (resultados de chats, chats que esperan). */
export const CHAT_CATEGORIES = new Set<PresenceInboxItem['category']>(['chat_finished', 'chat_failed', 'chat_waiting'])

/** Lo que la app ya avisa por su cuenta: Presencia no lo repite. */
export const ALREADY_NOTIFIED = new Set(['schedule.run.needs_you'])

export function eventLabel(event: string, t: Translate): string {
  return t(EVENTS.has(event) ? (`presence.auto.event.${event}` as I18nKey) : 'presence.auto.event.other')
}

/** «No se pudo abrir un PR: «Panel»». Una tarea programada dice cómo acabó: su evento es el mismo si falló o si su resultado no llegó. */
export function itemText(item: Pick<PresenceInboxItem, 'event' | 'title' | 'outcome' | 'detail'>, t: Translate): string {
  const outcome = item.outcome === 'completed' && wasUndelivered(item.detail) ? 'undelivered' : item.outcome
  const label = outcome && outcome !== 'completed' ? t(`presence.auto.run.${outcome}`) : eventLabel(item.event, t)
  return item.title ? t('presence.auto.eventIn', { label, title: item.title }) : label
}

/** Su detalle. Donde el Engine guardó un código («loop», «too_many_hops»), va en palabras. */
export function itemDetail(item: Pick<PresenceInboxItem, 'event' | 'detail'>, t: Translate): string {
  const { event, detail } = item
  if (event === 'schedule.run.completed') return summaryText(reasonText(detail, t), t)
  if (event === 'agency.chain.stopped' && isChainReason(detail)) return t(chainReasonKey(detail), { max: CHAIN_MAX_HOPS })
  if (event === 'mcp.status.changed' && detail === 'reauth_required') return t('connectors.hint.reauth_required')
  if (event === 'mcp.status.changed' && detail === 'error') return t('connectors.hint.unknown')
  return detail
}

export function costText(usd: number | null, lang: string): string | null {
  if (usd === null || !Number.isFinite(usd)) return null
  const digits = usd > 0 && usd < 0.01 ? 4 : 2
  return numberFormat(lang === 'es' ? 'es' : 'en', { style: 'currency', currency: 'USD', maximumFractionDigits: digits }).format(usd)
}

export function triggerText(action: PresenceAction, orders: readonly PresenceOrder[], t: Translate): string {
  if (action.trigger === 'pulse') return t('presence.auto.trigger.pulse')
  if (action.trigger === 'messages') return t('presence.auto.trigger.messages', { name: action.reason })
  if (action.trigger === 'reply') return t('presence.auto.trigger.reply', { name: action.reason })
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
  const proposal = proposalOf(payload)
  if (proposal) {
    const note = replyNote(proposal, t)
    return { title: replyTitle(proposal, t, 'notify'), body: note ? `${note} «${proposal.text}»` : proposal.text, sessionId: null }
  }
  if (payload.kind === 'action' && payload.action && typeof payload.action === 'object') {
    const action = payload.action as PresenceAction
    return { title: t('presence.attention.title'), body: action.summary || t('presence.auto.noSummary'), sessionId: null }
  }
  if (payload.kind === 'event' && payload.item && typeof payload.item === 'object') {
    const item = payload.item as PresenceInboxItem
    if (ALREADY_NOTIFIED.has(item.event)) return null
    // Un aviso que ella escribió (plan 0.4.6 §11.1): sus palabras, tal cual.
    if (item.event === 'presence.note') return { title: t('presence.attention.title'), body: item.title, sessionId: item.session_id ?? null }
    return { title: itemText(item, t), body: itemDetail(item, t), sessionId: item.session_id ?? null }
  }
  return null
}

/** The bell's row of something she could not wait to tell: what happened, or what she did on her own. */
export const toldRow = (id: string) => `presence:${id}`

/** The bell's row of a reply she proposed. */
export const replyRow = (id: string) => toldRow(`proposal:${id}`)

/** Lo que pasó y espera la respuesta del dueño: un permiso o una pregunta. `channel.requested` no: es Rinari pidiéndole a una app suya que corra algo. */
const WAITS_FOR_OWNER = new Set(['approval.requested', 'question.requested'])

/** Si lo que avisa `presence.attention` espera al dueño (una respuesta por aprobar o revisar, un permiso, una pregunta) o solo lo cuenta. */
export function attentionNeedsYou(payload: Record<string, unknown>): boolean {
  if (proposalOf(payload)) return true
  if (payload.kind !== 'event' || !payload.item || typeof payload.item !== 'object') return false
  return WAITS_FOR_OWNER.has((payload.item as PresenceInboxItem).event)
}

/**
 * Lo mismo sin su contenido («Mostrar el contenido en la notificación»
 * apagado): de quién y qué fue. Sus palabras y el texto de una respuesta no
 * salen, y de un evento que la app no conoce no se sabe qué lleva el título.
 */
export function attentionDiscreet(payload: Record<string, unknown>, t: Translate): string {
  const proposal = proposalOf(payload)
  if (proposal) return replyTitle(proposal, t, 'notify')
  const item = payload.kind === 'event' ? payload.item as PresenceInboxItem | undefined : undefined
  return item && item.event !== 'presence.note' && EVENTS.has(item.event) ? itemText(item, t) : t('presence.attention.hidden')
}

/** ms epoch de una fecha ISO del Engine (0 si no se entiende). */
export const isoMs = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0)

/** La respuesta que propuso, si el aviso es de una (`presence.attention {kind: proposal}`). */
export function proposalOf(payload: Record<string, unknown>): PresenceReply | null {
  if (payload.kind !== 'proposal' || !payload.proposal || typeof payload.proposal !== 'object') return null
  const proposal = payload.proposal as PresenceReply
  return typeof proposal.id === 'string' && typeof proposal.text === 'string' ? proposal : null
}

/** «Para Ana · Mi mensajería» (propuesta), «A Ana · …» (enviada) o el título del aviso. */
export function replyTitle(reply: Pick<PresenceReply, 'who' | 'inbox_name' | 'status' | 'error'>, t: Translate, as: 'proposal' | 'sent' | 'notify'): string {
  const key = as === 'proposal' ? 'presence.replies.for'
    : as === 'sent' ? 'presence.replies.to'
      : reply.status === 'unconfirmed' ? 'presence.replies.notifyUnconfirmed'
        : cameBack(reply) ? 'presence.replies.notifyReturned' : 'presence.replies.notifyTitle'
  return t(key, { who: reply.who, inbox: reply.inbox_name || '—' })
}

/** Aprobada, pero la conversación ya no era la misma: volvió sin salir (`presence_reply_check_v1`). */
export const cameBack = (reply: Pick<PresenceReply, 'status' | 'error'>) => reply.status === 'pending' && Boolean(reply.error)

/**
 * «Enviar», o «Enviar a Luis» cuando volvió porque la conversación abierta es
 * con otra persona: aprobarla otra vez la manda a esa conversación (el Engine
 * acepta la que se le dijo al dueño), así que el botón dice a quién va.
 */
export function sendLabel(reply: Pick<PresenceReply, 'status' | 'error' | 'who' | 'seen_who'>, t: Translate): string {
  const other = cameBack(reply) && reply.seen_who && reply.seen_who !== reply.who ? reply.seen_who : null
  return other ? t('presence.replies.sendTo', { who: other }) : t('presence.replies.send')
}

/** Por qué no se sabe si salió, según el código del Engine; uno que no conocemos, sin motivo. */
const UNCONFIRMED: Record<string, I18nKey> = {
  not_recorded: 'presence.replies.unconfirmed.not_recorded',
  turn_failed: 'presence.replies.unconfirmed.turn_failed',
  turn_stopped: 'presence.replies.unconfirmed.turn_stopped',
  restarted: 'presence.replies.unconfirmed.restarted',
  moved: 'presence.replies.unconfirmed.moved',
  elsewhere: 'presence.replies.unconfirmed.elsewhere',
  after_return: 'presence.replies.unconfirmed.after_return',
}

/** Por qué volvió, o por qué no se sabe si salió; `null` si no hay nada que explicar. */
export function replyNote(reply: PresenceReply, t: Translate): string | null {
  if (reply.status === 'unconfirmed') {
    // Puede haberle llegado a otra persona: se dice a quién.
    if (reply.seen_who) return t('presence.replies.unconfirmedWho', { seen: reply.seen_who, who: reply.who })
    return t(UNCONFIRMED[reply.reason ?? ''] ?? 'presence.replies.unconfirmed')
  }
  if (!cameBack(reply)) return null
  // No cambió la conversación: ella no llegó a abrirla.
  if (reply.reason === 'not_reached') return t('presence.replies.notReached')
  return reply.seen_who
    ? t('presence.replies.returnedWho', { seen: reply.seen_who, who: reply.who })
    : t('presence.replies.returned')
}

/**
 * Las que esperan al dueño: propuestas pendientes, aprobadas que ella está
 * enviando, y las que no se sabe si salieron (ella no las reenvía sola).
 */
export const isOpenProposal = (reply: PresenceReply) =>
  reply.status === 'unconfirmed'
  || (reply.kind === 'proposal' && (reply.status === 'pending' || reply.status === 'approved' || reply.status === 'sending'))

/** Lo que salió (o no pudo salir): enviadas por ella, aprobadas ya enviadas y fallidas. */
export const isSentReply = (reply: PresenceReply) => reply.status === 'sent' || reply.status === 'failed'

export function replyMeta(reply: PresenceReply, t: Translate): string {
  if (reply.status === 'failed') return reply.error ? t('presence.replies.failed', { error: reply.error }) : t('presence.replies.failedPlain')
  return reply.how ? t(`presence.replies.how.${reply.how}` as I18nKey) : ''
}
