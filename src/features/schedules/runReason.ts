import type { I18nKey } from '../../i18n'

/**
 * Lo que una ejecución dejó dicho, en el idioma del dueño. El Engine manda un
 * código (`loop`), una frase suya en inglés con un dato dentro (`timed out
 * after 600s`) o el error que tuvo, y puede añadir una nota entre paréntesis
 * (`loop (the folder has more than 5000 files: …)`). Un error se dice como llegó.
 */

type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** Una frase del Engine: sus grupos con nombre son los datos del texto. */
export type EnginePhrase = readonly [pattern: RegExp, key: I18nKey]

/** Esa frase en el idioma del dueño; `null` si no es ninguna de la lista. */
export function phraseText(phrases: readonly EnginePhrase[], text: string, t: Translate): string | null {
  for (const [pattern, key] of phrases) {
    const match = pattern.exec(text)
    if (match) return t(key, match.groups)
  }
  return null
}

const CODES: Record<string, I18nKey> = {
  missed: 'schedules.reason.missed',
  previous_run_active: 'schedules.reason.previous_run_active',
  engine_restarted: 'schedules.reason.engine_restarted',
  conversation_deleted: 'schedules.reason.conversation_deleted',
  cancelled_by_owner: 'schedules.reason.cancelled_by_owner',
  task_deleted: 'schedules.reason.task_deleted',
  // Engine `presence_off_v1`: a run in Presencia's conversation while she is off.
  presence_off: 'schedules.reason.presence_off',
  // Su turno se detuvo solo (`turn.stopped`): nadie la canceló.
  loop: 'schedules.reason.loop',
  stagnation: 'schedules.reason.stagnation',
  emergency_limit: 'schedules.reason.emergency_limit',
  empty_response: 'schedules.reason.empty_response',
  // Una regla o una carpeta vigilada que esta vez no tenía nada que hacer.
  'nothing new': 'schedules.reason.nothing_new',
  'condition not met': 'schedules.reason.condition_not_met',
  'daily limit reached': 'schedules.reason.daily_limit',
  'watching the folder from now': 'schedules.reason.watching',
  'no changes in the folder': 'schedules.reason.no_changes',
}

/** Lo que hace un comando que Rinari no ejecuta en ningún modo, como lo dice el Engine. */
const NEVER_RUNS = /^Not run: on the catastrophic list: the command (.+); Rinari never runs it$/
const NEVER: Record<string, I18nKey> = {
  'deletes the system root, a whole drive or the home folder': 'schedules.reason.never.wipes',
  'formats a disk': 'schedules.reason.never.formats',
  'formats a drive': 'schedules.reason.never.formats',
  'repartitions disks': 'schedules.reason.never.repartitions',
  'writes straight to a physical disk': 'schedules.reason.never.raw_disk',
  'is a fork bomb': 'schedules.reason.never.fork_bomb',
}

const PHRASES: readonly EnginePhrase[] = [
  // Pidió un permiso que nadie respondió: siguió sin ese paso y quedó bloqueada.
  [/^nobody answered in time: (?<value>.+)$/s, 'schedules.reason.unanswered'],
  [/^exit code (?<value>-?\d+)$/, 'schedules.reason.exit_code'],
  [/^timed out after (?<value>\d+(?:\.\d+)?)s$/, 'schedules.reason.timed_out'],
  [/^Not run: command targets private restoration data$/, 'schedules.reason.undo_data'],
  [/^Not run: (?<value>.+)$/s, 'schedules.reason.not_run'],
  // Su conversación no la deja correr.
  [/^Session .+ is closed; resume it before starting turns\.$/, 'schedules.reason.conversation_closed'],
  // Una regla o una rutina de la Agency que no pudo empezar, ella o su flujo.
  [/^Its agent was archived\.$/, 'schedules.reason.agent_archived'],
  [/^This agent was archived; its conversation is read-only\.$/, 'schedules.reason.agent_archived'],
  [/^An archived team runs no flows\.$/, 'schedules.reason.team_archived'],
  [/^No flow named .+ in the team «(?<team>.+)»\.$/s, 'schedules.reason.flow_gone'],
  [/^The flow «(?<name>.+)» waits for what (?<agents>.+) still need \(the team's «To get started» list\)\.$/s, 'schedules.reason.flow_waits_setup'],
  [/^The Agency is not running\.$/, 'schedules.reason.agency_off'],
  [/^The connector (?<server>.+) is not available to this rule\.$/, 'schedules.reason.connector_unavailable'],
  [/^(?<server>.+) · (?<tool>.+) is blocked in its permissions\.$/, 'schedules.reason.tool_blocked'],
  [/^(?<server>.+) · (?<tool>.+) may change or send something, so it is not called to rehearse\.$/, 'schedules.reason.tool_acts'],
  [/^(?<name>.+) used today's budget; raise it or wait until tomorrow\.$/, 'schedules.reason.over_budget'],
  [/^The team (?<name>.+) used today's budget\.$/, 'schedules.reason.team_over_budget'],
  [/^The Agency used today's budget\.$/, 'schedules.reason.agency_over_budget'],
]

/** Terminó bien, pero su resultado no llegó a donde debía, o no despertó a quien mencionaba. */
const NOT_WOKEN = /^not delivered: posted, but not woken: (.+)$/s
const UNDELIVERED = /^not delivered: (.+)$/s
const UNDELIVERED_WHY: readonly EnginePhrase[] = [
  [/^the Agency is not running$/, 'schedules.reason.undelivered.agency_off'],
  [/^its agent was archived$/, 'schedules.reason.undelivered.agent_archived'],
  [/^its team no longer exists$/, 'schedules.reason.undelivered.team_gone'],
  [/^that teammate is no longer in the team$/, 'schedules.reason.undelivered.mate_left'],
  [/^(?<name>.+) is no longer in (?<team>.+)$/, 'schedules.reason.undelivered.agent_left'],
]

/**
 * Whether a result did not reach the office or the teammate it was for. One
 * that was posted did, even if it woke nobody: its text may hold words with
 * «@» that name no one.
 */
export function wasUndelivered(reason: string | null | undefined): boolean {
  const why = reason ?? ''
  return UNDELIVERED.test(why) && !NOT_WOKEN.test(why)
}

/** Lo que el Engine añade detrás del motivo, entre paréntesis (o solo, si no hay otro). */
const NOTES: readonly EnginePhrase[] = [
  [/^failed (?<value>\d+) times on this change of the folder: it waits for the next one$/, 'schedules.reason.gave_up'],
  [/^the folder has more than (?<value>\d+) files: only the first \d+ are watched$/, 'schedules.reason.truncated'],
]
const WITH_NOTE = /^(.+) \(([^()]+)\)$/s

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`

/** Por qué una ejecución terminó así. */
export function reasonText(reason: string, t: Translate): string {
  if (CODES[reason]) return t(CODES[reason])
  const noted = WITH_NOTE.exec(reason)
  const note = noted && phraseText(NOTES, noted[2], t)
  if (noted && note) {
    const main = reasonText(noted[1], t)
    return main.endsWith('.') ? `${main.slice(0, -1)} (${note}).` : `${main} (${note})`
  }
  const alone = phraseText(NOTES, reason, t)
  if (alone) return sentence(alone)
  const never = NEVER[NEVER_RUNS.exec(reason)?.[1] ?? '']
  if (never) return t('schedules.reason.never', { value: t(never) })
  const said = phraseText(PHRASES, reason, t)
  if (said) return said
  const unwoken = NOT_WOKEN.exec(reason)?.[1]
  // Cada nombre trae detrás su código («Beto (ventas) (unknown_name)»): basta con el nombre, con sus propios paréntesis.
  if (unwoken) return t('schedules.reason.not_woken', { names: unwoken.replace(/ \([a-z]+(?:_[a-z]+)+\)(?=, |$)/g, '') })
  const why = UNDELIVERED.exec(reason)?.[1]
  return why ? t('schedules.reason.not_delivered', { value: phraseText(UNDELIVERED_WHY, why, t) ?? why }) : reason
}

/** Lo que cuenta la fila de una ejecución en un historial: por qué terminó así o, si salió bien, qué hizo. */
export function runText(run: { reason: string | null; summary: string | null }, t: Translate): string {
  return run.reason ? reasonText(run.reason, t) : summaryText(run.summary ?? '', t)
}

/** Lo que hizo una ejecución que salió bien: lo que dijo el modelo o el programa, o una frase del Engine. */
export function summaryText(summary: string, t: Translate): string {
  return phraseText([[/^Started the flow «(?<name>.+)» \(run [^()]+\)\.$/, 'schedules.summary.flow_started']], summary, t) ?? summary
}
