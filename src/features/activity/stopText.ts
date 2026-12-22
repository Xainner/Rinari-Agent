import type { I18nKey } from '../../i18n'
import type { TurnStopReason } from '../../types'
import { approvalCopy, approvalStep } from './approvalCopy'
import type { TurnTimeline } from './types'

/** El turno paró en un permiso que nadie contestó en una hora: sigue cuando vuelves. */
export const APPROVAL_PAUSE = 'approval_expired'

/** En pausa, esperándote, en vez de detenido (`approval_pause_v1`). */
export const isPaused = (reason: Pick<TurnStopReason, 'code'> | null | undefined): boolean => reason?.code === APPROVAL_PAUSE

const BUDGET_KINDS = ['model-calls', 'tool-calls', 'wall-time']
const LOOP_KINDS = ['same-tool-args', 'two-action-oscillation', 'repeated-rewrites', 'same-error', 'repeated-denied-approval', 'duplicated-subagent-work', 'stagnation']

/** Un corte por bucle se dice en el idioma de la app; el texto técnico del Engine queda en el título. */
export function stopText(reason: TurnStopReason, t: (key: I18nKey, vars?: Record<string, string | number>) => string): string {
  // Dos respuestas vacías seguidas (#66a): el texto del Engine es técnico y en inglés.
  if (reason.code === 'empty_response') return t('turn.emptyResponse')
  // Nadie contestó un permiso (A7): el turno espera ahí, y su tarjeta dice cuál.
  if (isPaused(reason)) return t('turn.approvalPaused')
  if (reason.loop) return t(`turn.loop.${LOOP_KINDS.includes(reason.loop) ? reason.loop : 'other'}` as I18nKey)
  if (reason.budget) {
    const key = BUDGET_KINDS.includes(reason.budget) && reason.limit !== undefined ? reason.budget : 'other'
    const n = reason.budget === 'wall-time' && reason.limit !== undefined ? Math.round(reason.limit / 60) : reason.limit
    return t(`turn.budget.${key}` as I18nKey, { n: n ?? 0 })
  }
  return reason.message || t('turn.stoppedFallback')
}

const MAX_STEP = 140

/**
 * El permiso en el que un turno quedó en pausa, con el nombre de su tarjeta: la
 * actividad de un turno terminado va plegada, y sin esto no se veía qué pedía.
 */
export function pausedStep(timeline: TurnTimeline, t: (key: I18nKey, vars?: Record<string, string | number>) => string): { step: string; short: string } | null {
  if (!isPaused(timeline.stopReason)) return null
  const asked = [...timeline.items].reverse().find((item) => item.type === 'approval' && item.paused)
  if (asked?.type !== 'approval') return null
  const step = approvalStep(approvalCopy(asked, t))
  return { step, short: step.length > MAX_STEP ? `${step.slice(0, MAX_STEP - 1).trimEnd()}…` : step }
}
