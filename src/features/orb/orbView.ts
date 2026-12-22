import type { OrbApproval, OrbPick, OrbState, OrbView } from '../../../electron/shared/orb'
import type { I18nKey } from '../../i18n'
import type { QuestionRequest } from '../../services/desktop'
import type { ChatMessage, Language, PendingApproval } from '../../types'
import { isOther } from '../questions/questionDrafts'
import { activityState } from '../activity/activityPresentation'
import { approvalCopy } from '../activity/approvalCopy'
import { formatTool } from '../activity/formatActivity'
import type { ApprovalTimelineItem, TurnTimeline } from '../activity/types'
import type { TerminalOutcome } from '../../stores/boardAttention'
import { HANDS_TOOLS, pausedByOwner } from '../hands/handsView'

type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** Lo que cabe en la burbuja; el resto se lee en la app. */
const MAX_EXCHANGE = 900
const MAX_PILL = 90
/** Las opciones que caben como botones en la burbuja. */
const MAX_PICK = 6

export interface OrbViewInput {
  presence: { enabled: boolean; sessionId: string | null }
  /** Las del runtime: todas las sesiones, por turno. */
  timelines: Record<string, TurnTimeline>
  threads: Record<string, ChatMessage[]>
  busySessions: ReadonlySet<string>
  approvals: readonly PendingApproval[]
  /** Cómo terminó el último turno de Presencia que el dueño todavía no vio. */
  unread: TerminalOutcome | null
  lang: Language
  calm: boolean
  dictation: boolean
  /** Aviso pasajero: el último envío desde la burbuja falló. */
  notice?: string | null
  /**
   * La conversación por voz (idea-conversacion.md): si se puede llamar y, con
   * una llamada a Presencia, si su voz suena y el último subtítulo.
   */
  voice?: OrbVoice
  /** «Oye Rinari» está escuchando. */
  wake?: boolean
  /** El último envío de la burbuja que no salió: lo escrito vuelve a su caja. */
  returned?: string | null
  /**
   * Lo que espera al dueño en otros chats (plan 0.4.6 §11.1): sus preguntas
   * pendientes. Las de Presencia van en su timeline.
   */
  questions?: readonly QuestionRequest[]
  /** El título de un chat, para decir de cuál es lo que espera. */
  titleOf?: (sessionId: string) => string
  t: Translate
}

export interface OrbVoice {
  available: boolean
  /** La llamada en curso es con esta sesión. */
  sessionId: string | null
  live: boolean
  speaking: boolean
  caption: string | null
}

const clip = (text: string, max: number): string => {
  const flat = text.trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

const firstLine = (text: string): string => text.trim().split(/\n+/)[0] ?? ''

/** El último turno de esa sesión (el más reciente en empezar). */
export function latestTimeline(timelines: Record<string, TurnTimeline>, sessionId: string): TurnTimeline | null {
  let latest: TurnTimeline | null = null
  for (const timeline of Object.values(timelines)) {
    if (timeline.sessionId !== sessionId) continue
    if (!latest || timeline.startedAt >= latest.startedAt) latest = timeline
  }
  return latest
}

/** La última pregunta del dueño y la respuesta que le siguió (si ya llegó). */
export function lastExchange(thread: readonly ChatMessage[] | undefined): { ask: string | null; reply: string | null } {
  if (!thread || thread.length === 0) return { ask: null, reply: null }
  let askAt = -1
  for (let index = thread.length - 1; index >= 0; index -= 1) {
    if (thread[index].role === 'user' && thread[index].content.trim()) {
      askAt = index
      break
    }
  }
  let reply: string | null = null
  for (let index = thread.length - 1; index > askAt; index -= 1) {
    const message = thread[index]
    if (message.role === 'assistant' && !message.pending && message.content.trim()) {
      reply = message.content
      break
    }
  }
  return {
    ask: askAt >= 0 ? clip(thread[askAt].content, MAX_EXCHANGE) : null,
    reply: reply ? clip(reply, MAX_EXCHANGE) : null,
  }
}

/**
 * La respuesta final de ese turno, tal como llegó en vivo. La conversación
 * guardada (`threads`) solo trae la respuesta cuando se recarga el historial:
 * sin esto, una respuesta a lo que se dijo en la burbuja no se veía hasta
 * abrir el chat.
 */
export function timelineReply(timeline: TurnTimeline | null): string | null {
  if (!timeline) return null
  for (let index = timeline.items.length - 1; index >= 0; index -= 1) {
    const item = timeline.items[index]
    if (item.type === 'model' && item.outputKind === 'final' && item.content.trim()) return item.content
  }
  return null
}

/**
 * La aprobación que espera: la de Presencia primero; si ella no espera nada,
 * la de un chat (la más antigua), con su título para decir de cuál es.
 */
function approvalOf(input: OrbViewInput, sessionId: string, timeline: TurnTimeline | null): OrbApproval | null {
  const own = input.approvals.find((item) => item.session_id === sessionId && item.status !== 'expired')
  const pending = own ?? input.approvals.find(
    (item) => item.session_id && item.session_id !== sessionId && (item.status ?? 'pending') === 'pending',
  )
  if (!pending) return null
  const where = own ? timeline : latestTimeline(input.timelines, pending.session_id!)
  const card = where?.items.find(
    (item): item is ApprovalTimelineItem => item.type === 'approval' && item.approvalId === pending.approval_id,
  )
  const copy = card ? approvalCopy(card, input.t) : null
  const title = copy ? copy.title : pending.description || pending.capability
  const target = copy ? copy.target : pending.target
  const chat = own ? null : input.titleOf?.(pending.session_id!) ?? null
  return {
    id: pending.approval_id,
    title: clip(title, 300),
    target: target ? clip(target, 300) : null,
    risk: pending.risk,
    chat: chat ? clip(chat, 120) : null,
    session_id: own ? null : pending.session_id,
  }
}

/** Una pregunta como la burbuja la ofrece: con opciones si es de un toque. */
export function pickFrom(request: QuestionRequest, chat: string | null): OrbPick | null {
  const [first] = request.questions
  if (!first || typeof first.title !== 'string' || !first.title.trim()) return null
  const single = request.questions.length === 1 && first.multi_select !== true
  const labels = single
    ? (first.options ?? []).map((option) => option.label).filter((label) => typeof label === 'string' && label.trim() && !isOther(label))
    : []
  return {
    id: request.request_id,
    session_id: request.session_id,
    title: clip(first.title, 300),
    chat: chat ? clip(chat, 120) : null,
    options: labels.length <= MAX_PICK ? labels.map((label) => clip(label, 200)) : [],
  }
}

function pickOf(input: OrbViewInput, sessionId: string, timeline: TurnTimeline | null, busy: boolean): OrbPick | null {
  const own = busy ? timeline?.items.find((entry) => entry.type === 'question' && entry.request.status === 'pending') : undefined
  if (own?.type === 'question' && !own.request.offer) return pickFrom(own.request, null)
  const other = (input.questions ?? []).find(
    (request) => request.session_id !== sessionId && request.status === 'pending' && !request.offer,
  )
  return other ? pickFrom(other, input.titleOf?.(other.session_id) ?? null) : null
}

function questionOf(timeline: TurnTimeline | null): string | null {
  const item = timeline?.items.find((entry) => entry.type === 'question' && entry.request.status === 'pending')
  if (!item || item.type !== 'question') return null
  const title = item.request.questions?.[0]?.title
  return typeof title === 'string' && title.trim() ? clip(title, 300) : null
}

/**
 * Lo que muestra el orbe, sacado del estado real de Presencia. Nunca dice
 * más de lo que el Engine informó: trabajando es un turno en curso, «tengo
 * algo que decirte» es un resultado sin leer y error es un turno que falló.
 * «Manos» es una acción en las apps del dueño (fase 3) y «En pausa», que se
 * detuvo porque él tocó el mouse; escuchando y hablando llegan con la voz.
 */
export function buildOrbView(input: OrbViewInput): OrbView {
  const { presence, t } = input
  const base = {
    lang: input.lang,
    calm: input.calm,
    dictation: input.dictation,
    notice: input.notice ?? null,
    wake: input.wake === true,
    ...(input.returned ? { returned: input.returned } : {}),
  }
  if (!presence.enabled || !presence.sessionId) {
    return { ...base, presence: false, state: 'idle', pill: null, ask: null, reply: null, busy: false, approval: null, question: null, pick: null, call: 'off' }
  }
  const sessionId = presence.sessionId
  const timeline = latestTimeline(input.timelines, sessionId)
  const busy = input.busySessions.has(sessionId)
  const exchange = lastExchange(input.threads[sessionId])
  // El turno más reciente es el de la última pregunta: su respuesta en vivo
  // manda; si aún no llegó, no se muestra la anterior.
  const live = timeline ? timelineReply(timeline) : null
  const ask = exchange.ask ?? (timeline?.userMessage ? clip(timeline.userMessage, MAX_EXCHANGE) : null)
  const reply = live ? clip(live, MAX_EXCHANGE) : timeline && timeline.status === 'running' ? null : exchange.reply
  const approval = approvalOf(input, sessionId, timeline)
  const question = busy ? questionOf(timeline) : null
  const pick = pickOf(input, sessionId, timeline, busy)

  let state: OrbState = 'idle'
  let pill: string | null = null
  if (approval) {
    state = 'approval'
    pill = approval.title
  } else if (question || pick) {
    state = 'approval'
    pill = pick?.chat ? t('orb.pill.questionIn', { chat: pick.chat }) : t('orb.pill.question')
  } else if (busy) {
    const activity = timeline ? activityState(timeline) : null
    const lastHands = timeline ? [...timeline.items].reverse().find((item) => item.type === 'tool' && HANDS_TOOLS.has(item.tool)) : undefined
    if (lastHands?.type === 'tool' && pausedByOwner(lastHands)) {
      state = 'paused'
      pill = formatTool(lastHands, input.lang)
    } else if (activity?.kind === 'action' && activity.item.type === 'tool') {
      state = HANDS_TOOLS.has(activity.item.tool) ? 'hands' : 'working'
      pill = formatTool(activity.item, input.lang)
    } else if (activity?.kind === 'action' && activity.item.type === 'context') {
      state = 'working'
      pill = t('orb.pill.compacting')
    } else if (activity?.kind === 'action') {
      state = 'working'
    } else if (activity?.kind === 'responding') {
      state = 'working'
      pill = t('orb.pill.writing')
    } else if (activity?.kind === 'cancelling') {
      state = 'working'
      pill = t('orb.pill.stopping')
    } else {
      state = 'thinking'
    }
  } else if (input.unread === 'failed') {
    state = 'error'
    pill = timeline?.error ? firstLine(timeline.error) : t('orb.pill.failed')
  } else if (input.unread === 'completed' && reply) {
    state = 'message'
    pill = firstLine(reply)
  }

  // Hablando con ella: su voz suena, o escucha mientras no trabaja. Una
  // aprobación o una pregunta siguen mandando; el trabajo se ve mientras calla.
  const voice = input.voice
  const talking = voice?.live === true && voice.sessionId === sessionId
  if (talking && state !== 'approval') {
    if (voice.speaking) {
      state = 'speaking'
      pill = voice.caption ?? t('orb.pill.speaking')
    } else if (!busy) {
      state = 'listening'
      pill = voice.caption ?? t('orb.pill.listening')
    }
  }
  const call = talking ? 'live' : voice?.available ? 'ready' : 'off'

  // Un turno que falló sin respuesta: la burbuja lo dice aunque ya se haya visto.
  const failure = !busy && timeline?.status === 'failed' && !reply
    ? (timeline.error ? `${t('orb.pill.failed')}: ${firstLine(timeline.error)}` : t('orb.pill.failed'))
    : null

  return {
    ...base,
    notice: base.notice ?? (failure ? clip(failure, 300) : null),
    presence: true,
    state,
    pill: pill ? clip(pill, MAX_PILL) : null,
    ask,
    reply,
    busy,
    approval,
    question,
    pick,
    call,
  }
}
