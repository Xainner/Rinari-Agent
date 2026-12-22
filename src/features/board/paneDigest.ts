import type { useI18n } from '../../i18n'
import { activityState, turnDuration, turnIsActive } from '../activity/activityPresentation'
import { liveActionLabel } from '../activity/ActivityHeader'
import { stopText } from '../activity/stopText'
import { failureText } from '../activity/turnFailure'
import type { TurnTimeline } from '../activity/types'
import { selectTurnFinalText, type PaneStatus } from '../engine/sessionSelectors'
import type { Checklist } from '../../types/protocol.generated'
import type { ChildSession } from '../../services/engine'
import { plainExcerpt } from '../../services/notificationText'

type Translate = ReturnType<typeof useI18n>['t']

/**
 * Lo que un panel plegado cuenta de su sesión sin montar el chat (plan-boards
 * B.2): la lista de pasos con el paso en curso, la acción del momento, en qué
 * quedó el turno y sus hijas. All of it is of the turn its state speaks of
 * (`status.turnId`): an earlier answer is told apart, never passed off as this
 * turn's. Funciones puras sobre los mismos datos que lee la cabecera del turno.
 */
export interface PaneDigest {
  /** That turn runs now, as far as anybody can tell. */
  live: boolean
  /** Lista de pasos de la sesión: hechos / total, y el paso en curso. */
  steps: { done: number; total: number; current: string | null; index: number } | null
  /** Qué hace ahora, en una línea; `null` si no trabaja. */
  action: string | null
  /** Why it failed or where it stopped. */
  cause: string | null
  /** Its final answer. */
  answer: string | null
  /** The last answer of another turn, when this one has none. */
  previous: string | null
  /** Tokens del turno y su duración. */
  tokens: number | null
  elapsedMs: number | null
  /** Sus hijas mientras a alguna le falta terminar: terminadas / total. */
  children: { done: number; total: number } | null
}

/** The final answer of the most recent turn that has one, leaving `turnId` out. */
function previousAnswer(timelines: Record<string, TurnTimeline>, sessionId: string, turnId: string | null): string | null {
  const turns = Object.values(timelines).filter((turn) => turn.sessionId === sessionId && turn.turnId !== turnId).sort((a, b) => b.startedAt - a.startedAt)
  for (const turn of turns) {
    const answer = selectTurnFinalText(turn)
    if (answer) return answer
  }
  return null
}

/**
 * The list the pane shows. While a turn runs, only its own, as in the chat
 * (`turnStep`); afterwards, that turn's, or one left half done. One an earlier
 * turn completed is not what this one is at.
 */
function shownList(checklist: Checklist | null, turnId: string | null, live: boolean): Checklist | null {
  if (!checklist || checklist.items.length === 0) return null
  const own = !checklist.turn_id || checklist.turn_id === turnId
  return own || (!live && checklist.state !== 'completed') ? checklist : null
}

const CHILD_ENDED = new Set(['completed', 'failed', 'cancelled'])

export function paneDigest(input: {
  status: PaneStatus
  timelines: Record<string, TurnTimeline>
  checklist: Checklist | null
  children: ChildSession[]
  now: number
  t: Translate
}): PaneDigest {
  const { status, timelines, t } = input
  const turn = status.turnId ? timelines[status.turnId] ?? null : null
  const running = turn !== null && turnIsActive(turn.status)
  const live = running && status.availability !== 'disconnected'
  const list = shownList(input.checklist, status.turnId, running)
  const index = list ? list.items.findIndex((item) => item.status === 'in_progress') : -1
  const steps = list
    ? {
        done: list.items.filter((item) => item.status === 'completed').length,
        total: list.items.length,
        current: index >= 0 ? (list.items[index].active_form || list.items[index].content) : null,
        index,
      }
    : null
  const action = live && !['approval', 'question'].includes(activityState(turn).kind) ? liveActionLabel(turn, t) : null
  const ended = turn !== null && (status.kind === 'done' || status.kind === 'failed' || status.kind === 'stopped' || status.kind === 'cancelled')
  const answer = ended ? selectTurnFinalText(turn) : null
  const unfinished = input.children.filter((child) => child.busy || !CHILD_ENDED.has(child.state)).length
  return {
    live,
    steps,
    action,
    cause: status.kind === 'failed' && turn ? failureText(turn, t, true) : status.stopReason ? stopText(status.stopReason, t) : null,
    answer,
    previous: answer ? null : previousAnswer(timelines, status.sessionId, running || ended ? status.turnId : null),
    // What the turn produced, like the composer's status and the turn's footer.
    tokens: turn?.usage && turn.usage.output_tokens > 0 ? turn.usage.output_tokens : null,
    // Without its Rinari nobody knows if the clock of a turn still runs.
    elapsedMs: turn && (live || !running) ? turnDuration(turn, input.now) : null,
    children: unfinished > 0 ? { done: input.children.length - unfinished, total: input.children.length } : null,
  }
}

/** La primera línea con texto, en texto llano: sin marcas de markdown. */
export function firstLine(text: string | null): string | null {
  if (!text) return null
  const line = text.split('\n').map((value) => plainExcerpt(value, Infinity)).find(Boolean)
  return line ?? null
}

/** «1 pendiente de ti» / «N pendientes de ti» (F14, plan 0.4.0 v2). */
export function pendingLabel(t: ReturnType<typeof useI18n>['t'], n: number): string {
  return n === 1 ? t('board.pane.pendingOne') : t('board.pane.pending', { n })
}
