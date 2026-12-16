import type { SessionAttention } from '../../stores/boardAttention'
import { visibleIn, type CenterNotification, type NotificationTarget } from '../../stores/notificationCenter'
import type { TurnTimeline } from '../activity/types'
import type { SessionPending } from '../notifications/attentionIndicators'
import type { PresenceAction, PresenceInboxItem } from '../../services/engine'
import { CHAT_CATEGORIES, isoMs } from './autonomy'

/**
 * «Mientras no estabas» y «Su día» (idea-presencia.md §3.5): lo que pasó en
 * tus chats y en la app, contado por Presencia. Solo lo que la app ya sabe
 * (resultados sin leer, chats que te esperan, avisos de la campana y su
 * propia conversación); nada se inventa ni se le pregunta al modelo. Con
 * autonomía, también lo que hizo sola y lo que te guardó el Engine.
 */

export type BriefItem =
  | { kind: 'waiting'; id: string; sessionId: string; title: string; at: null }
  | { kind: 'done' | 'failed'; id: string; sessionId: string; turnId: string; title: string; at: number }
  | { kind: 'notice'; id: string; title: string; tone: CenterNotification['tone']; at: number; target?: NotificationTarget }
  /** Lo que hizo sola (en su conversación): su resumen. */
  | { kind: 'action'; id: string; sessionId: string; turnId: string | null; title: string; at: number }
  /** Lo que te guardó para luego: un evento que la app no cuenta por su lado. */
  | { kind: 'kept'; id: string; sessionId: string | null; title: string; at: number }

interface Common {
  presenceId: string | null
  attention: Record<string, SessionAttention>
  notifications: readonly CenterNotification[]
  /** El perfil de Rinari activo: los avisos de otro no se cuentan aquí. */
  profileId: string | null
  titleOf: (sessionId: string) => string
  noticeTitle: (item: CenterNotification) => string
}

export interface BriefInput extends Common {
  /** Desde cuándo no estabas (ms epoch). */
  since: number
  pending: Record<string, SessionPending>
  /** «Hice sola» (`presence_autonomy_v1`), lo más nuevo primero. */
  actions?: readonly PresenceAction[]
  /** Lo que te guardó y no viste. */
  kept?: readonly PresenceInboxItem[]
  keptTitle?: (item: PresenceInboxItem) => string
  /** El texto de una acción sin resumen. */
  actionTitle?: (action: PresenceAction) => string
}

const noticeKey = (target: NotificationTarget | undefined) =>
  target?.kind === 'session' ? `${target.sessionId}:${target.turnId ?? ''}` : null

/**
 * Lo que pasó desde `since`: primero lo que te espera ahora, después lo más
 * reciente. Cada chat cuenta una vez (su último resultado sin leer), y un
 * aviso de la campana que habla de ese mismo turno no se repite.
 */
export function buildBriefing(input: BriefInput): BriefItem[] {
  const waiting: BriefItem[] = []
  const recent: BriefItem[] = []
  const told = new Set<string>()
  for (const [sessionId, pending] of Object.entries(input.pending)) {
    if (sessionId === input.presenceId || !pending.needsYou) continue
    if (input.profileId && pending.profileId && pending.profileId !== input.profileId) continue
    waiting.push({ kind: 'waiting', id: `waiting:${sessionId}`, sessionId, title: input.titleOf(sessionId), at: null })
    told.add(`${sessionId}:`)
  }
  for (const [sessionId, attention] of Object.entries(input.attention)) {
    if (sessionId === input.presenceId) continue
    let latest: { turnId: string; at: number; failed: boolean } | null = null
    for (const receipt of Object.values(attention.turns)) {
      if (receipt.state !== 'unread' || (receipt.outcome !== 'completed' && receipt.outcome !== 'failed')) continue
      const at = receipt.completedAt ?? 0
      if (at <= input.since) continue
      if (!latest || at >= latest.at) latest = { turnId: receipt.turnId, at, failed: receipt.outcome === 'failed' }
    }
    if (!latest) continue
    recent.push({ kind: latest.failed ? 'failed' : 'done', id: `turn:${sessionId}:${latest.turnId}`, sessionId, turnId: latest.turnId, title: input.titleOf(sessionId), at: latest.at })
    told.add(`${sessionId}:${latest.turnId}`)
    told.add(`${sessionId}:`)
  }
  for (const item of input.notifications) {
    if (item.read || item.at <= input.since || !visibleIn(item, input.profileId)) continue
    if (item.target?.kind === 'session' && item.target.sessionId === input.presenceId) continue
    const key = noticeKey(item.target)
    if (key && (told.has(key) || told.has(`${key.split(':')[0]}:`))) continue
    recent.push({ kind: 'notice', id: `notice:${item.id}`, title: input.noticeTitle(item), tone: item.tone, at: item.at, target: item.target })
  }
  for (const action of input.actions ?? []) {
    const at = isoMs(action.ended_at)
    if (action.status === 'running' || action.attention === 'log' || at <= input.since || !input.presenceId) continue
    const title = action.summary || input.actionTitle?.(action) || ''
    if (!title) continue
    recent.push({ kind: 'action', id: `action:${action.id}`, sessionId: input.presenceId, turnId: action.turn_id, title, at })
  }
  // Lo de los chats ya lo cuenta la app; lo que no podía esperar ya está en la campana.
  for (const item of input.kept ?? []) {
    const at = isoMs(item.updated_at)
    if (CHAT_CATEGORIES.has(item.category) || item.attention !== 'later' || at <= input.since) continue
    recent.push({ kind: 'kept', id: `kept:${item.id}`, sessionId: item.session_id, title: input.keptTitle?.(item) ?? item.title, at })
  }
  recent.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  return [...waiting, ...recent]
}

export type DayEntry =
  | { kind: 'you' | 'her'; id: string; at: number; text: string }
  | { kind: 'done' | 'failed'; id: string; at: number; text: string; sessionId: string; turnId: string }
  | { kind: 'notice'; id: string; at: number; text: string; tone: CenterNotification['tone']; target?: NotificationTarget }

export interface DayInput extends Common {
  now: number
  /** Los turnos de Presencia: lo que le dijiste y lo que te contestó. */
  presenceTurns: readonly TurnTimeline[]
  /** Las últimas N cosas del día. */
  limit?: number
}

const firstLine = (text: string, max: number) => {
  const line = text.trim().split(/\n+/)[0] ?? ''
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

export function startOfDay(now: number): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

/**
 * El día de hoy en orden: lo que le dijiste y lo que te contestó en
 * Presencia, los chats que terminaron y los avisos de la app. Sin repetir
 * el mismo turno dos veces.
 */
export function buildDay(input: DayInput): DayEntry[] {
  const from = startOfDay(input.now)
  const entries: DayEntry[] = []
  for (const turn of input.presenceTurns) {
    if (turn.startedAt >= from && turn.userMessage.trim()) {
      entries.push({ kind: 'you', id: `you:${turn.turnId}`, at: turn.startedAt, text: firstLine(turn.userMessage, 70) })
    }
    const final = [...turn.items].reverse().find((item) => item.type === 'model' && item.outputKind === 'final' && item.content.trim())
    const at = turn.completedAt ?? turn.startedAt
    if (final?.type === 'model' && at >= from) entries.push({ kind: 'her', id: `her:${turn.turnId}`, at, text: firstLine(final.content, 80) })
  }
  const told = new Set<string>()
  for (const [sessionId, attention] of Object.entries(input.attention)) {
    if (sessionId === input.presenceId) continue
    for (const receipt of Object.values(attention.turns)) {
      if (receipt.state === 'baseline' || (receipt.outcome !== 'completed' && receipt.outcome !== 'failed')) continue
      const at = receipt.completedAt ?? 0
      if (at < from) continue
      entries.push({ kind: receipt.outcome === 'failed' ? 'failed' : 'done', id: `turn:${sessionId}:${receipt.turnId}`, at, text: input.titleOf(sessionId), sessionId, turnId: receipt.turnId })
      told.add(`${sessionId}:${receipt.turnId}`)
    }
  }
  for (const item of input.notifications) {
    if (item.at < from || !visibleIn(item, input.profileId)) continue
    if (item.target?.kind === 'session' && item.target.sessionId === input.presenceId) continue
    const key = noticeKey(item.target)
    if (key && told.has(key)) continue
    entries.push({ kind: 'notice', id: `notice:${item.id}`, at: item.at, text: input.noticeTitle(item), tone: item.tone, target: item.target })
  }
  entries.sort((a, b) => a.at - b.at)
  return entries.slice(-(input.limit ?? 12))
}

/** Hora corta de un instante de hoy: «08:40». */
export function clockLabel(at: number, lang: string): string {
  return new Date(at).toLocaleTimeString(lang === 'es' ? 'es' : 'en', { hour: '2-digit', minute: '2-digit' })
}
