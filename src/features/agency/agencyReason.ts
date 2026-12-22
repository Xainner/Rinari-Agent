import type { I18nKey } from '../../i18n'
import { phraseText, type EnginePhrase } from '../schedules/runReason'

type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** Motivos que el Engine da como código: se dicen en el idioma del dueño. */
const REASON_CODES = new Set([
  'stopped_by_owner', 'too_many_returns', 'team archived', 'its agent left',
  // Cómo terminó su turno: alguien lo detuvo, falló sin decir por qué, o se detuvo solo (`turn.stopped`).
  'turn.cancelled', 'turn.failed', 'loop', 'stagnation', 'emergency_limit', 'empty_response',
  'wait_cancelled', 'over_budget',
])

/** Lo que el Engine escribe cuando el puesto no puede empezar. */
const REASON_PHRASES: readonly EnginePhrase[] = [
  [/^(?<name>.+) used today's budget; raise it or wait until tomorrow\.$/, 'agency.errand.reason.agent_over_budget'],
  [/^The team (?<name>.+) used today's budget\.$/, 'agency.errand.reason.team_over_budget'],
  [/^The Agency used today's budget\.$/, 'agency.errand.reason.agency_over_budget'],
  [/^This agent was archived; its conversation is read-only\.$/, 'agency.errand.reason.agent_archived'],
  [/^Session .+ is closed; resume it before starting turns\.$/, 'agency.errand.reason.conversation_closed'],
]

/**
 * Por qué un recado volvió o se trabó, o un agente no pudo empezar. Lo que
 * escribió una persona, o un error, se dice como llegó.
 */
export function agencyReason(reason: string, t: Translate): string {
  if (REASON_CODES.has(reason)) return t(`agency.errand.reason.${reason.replace(/ /g, '_')}` as I18nKey)
  return phraseText(REASON_PHRASES, reason, t) ?? reason
}
