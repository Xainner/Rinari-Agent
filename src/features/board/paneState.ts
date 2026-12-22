import type { useI18n } from '../../i18n'
import type { I18nKey } from '../../i18n/es'
import type { SessionSummary } from '../../services/engine'
import { activityState, turnIsActive } from '../activity/activityPresentation'
import { isPaused, stopText } from '../activity/stopText'
import { failureText } from '../activity/turnFailure'
import type { TurnTimeline, VerificationTimelineItem } from '../activity/types'
import { verdictLabel } from '../activity/verdictText'
import type { PaneStatus, PaneStatusKind } from '../engine/sessionSelectors'
import type { RinariState } from '../rinari/RinariAvatar'
import { rinariStateForTurn } from '../rinari/turnState'
import type { PaneAvailability } from './panePreparation'

type Translate = ReturnType<typeof useI18n>['t']

/**
 * A pane's state in words and with a face, the same ones open, folded, in the
 * peek and in the bell. What the state is, `derivePaneStatus` says.
 */
const STATUS_FACE: Record<PaneStatusKind, RinariState> = {
  working: 'working',
  needs_you: 'waiting',
  done: 'done',
  failed: 'error',
  idle: 'idle',
  cancelling: 'thinking',
  cancelled: 'idle',
  stopped: 'idle',
  loading: 'thinking',
  unavailable: 'offline',
  offline: 'offline',
  unconfirmed: 'offline',
}

/**
 * Cara de Rinari en la cabecera del panel. Mientras trabaja sigue el turno en
 * curso (pensando, usando herramientas, escribiendo, esperando una decisión),
 * igual que la conversación normal; en Boards es el único lugar donde aparece.
 */
export function paneFace(kind: PaneStatusKind, timelines: Record<string, TurnTimeline>): RinariState {
  if (kind !== 'working') return STATUS_FACE[kind]
  let live: TurnTimeline | null = null
  for (const turn of Object.values(timelines)) {
    if (turnIsActive(turn.status) && (!live || turn.startedAt >= live.startedAt)) live = turn
  }
  if (!live) return STATUS_FACE.working
  const face = rinariStateForTurn(activityState(live).kind)
  return face === 'idle' ? STATUS_FACE.working : face
}

const STATUS_LABEL_KEY = {
  working: 'board.status.working',
  needs_you: 'board.status.needsYou',
  done: 'board.status.done',
  failed: 'board.status.failed',
  idle: 'board.status.idle',
  cancelling: 'board.status.cancelling',
  cancelled: 'board.status.cancelled',
  stopped: 'board.status.stopped',
  loading: 'board.status.loading',
  unavailable: 'board.status.unavailable',
  offline: 'environments.offline',
  unconfirmed: 'board.status.unconfirmed',
} satisfies Record<PaneStatusKind, I18nKey>

/** El estado de un panel en palabras; parado en un permiso que nadie contestó es «En pausa» (A7). */
export function paneStatusKey(status: Pick<PaneStatus, 'kind' | 'stopReason'>): I18nKey {
  return status.kind === 'stopped' && isPaused(status.stopReason) ? 'board.status.paused' : STATUS_LABEL_KEY[status.kind]
}

/** The last check of a turn, once it said something. A turn without one only finished: nobody verified it. */
export function verdictOf(turn: TurnTimeline | undefined): VerificationTimelineItem | null {
  for (let index = (turn?.items.length ?? 0) - 1; index >= 0; index -= 1) {
    const item = turn!.items[index]
    if (item.type === 'verification' && item.status !== 'running') return item
  }
  return null
}

/**
 * What there is to say of a state besides its name: why the turn failed or
 * stopped, what its checks said, who does not answer, what waits in the queue.
 */
export function paneStatusHint(
  { status, timelines, availability }: { status: PaneStatus; timelines: Record<string, TurnTimeline>; availability: PaneAvailability },
  t: Translate,
): string {
  const name = t(paneStatusKey(status))
  const turn = status.turnId ? timelines[status.turnId] : undefined
  const verdict = status.kind === 'done' ? verdictOf(turn) : null
  let said = name
  if (status.kind === 'failed' && turn) said = failureText(turn, t, true)
  else if (status.stopReason) said = stopText(status.stopReason, t)
  else if (status.kind === 'unconfirmed') said = t('board.status.unconfirmedHint')
  else if (status.kind === 'offline' || status.kind === 'unavailable') said = ('message' in availability && availability.message) || (status.kind === 'offline' ? name : t('history.loadFailed'))
  else if (verdict) said = `${name} · ${verdictLabel(verdict, t)}`
  if (!status.queued) return said
  return `${said} · ${status.queued === 1 ? t('board.status.queuedOne') : t('board.status.queued', { n: status.queued })}`
}

/** What waits for your answer and can be answered now, in this pane. */
export function interventionsOf(status: PaneStatus): number {
  return status.kind === 'needs_you' ? status.pendingApprovals + (status.pendingQuestions ?? 0) : 0
}

/** How much is unread. Its Rinari can say that something is without this window knowing how much. */
export function unreadLabel(status: PaneStatus, t: Translate): string {
  return status.unreadResultCount === null ? t('sidebar.sessionUnread') : t('board.status.unreadCount', { n: status.unreadResultCount })
}

/** A conversation nobody has read yet is not a new one. */
export function paneTitle(record: Pick<SessionSummary, 'title'> | null | undefined, t: Translate): string {
  return record ? record.title || t('sidebar.newChat') : t('board.pane.untitled')
}
