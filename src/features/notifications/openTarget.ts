import { toast } from 'sonner'
import { translate, type I18nKey } from '../../i18n'
import { engineOfSession, rememberSessionEngine } from '../../platform/environments'
import { commandMessage, type SessionSummary } from '../../services/engine'
import { useAgencyStore } from '../../stores/agency'
import { environmentOf } from '../../stores/environments'
import type { NotificationTarget } from '../../stores/notificationCenter'
import { useUIStore } from '../../stores/ui'
import { enterAgencySession } from '../agency/openAgencySession'
import { requestTurnReveal } from '../board/boardCommands'
import { switchToProfileOf } from '../profiles/useProfileWorkspace'
import { AGENCY_REVIEW_RULES_EVENT } from '../schedules/ScheduleNotifier'
import { entryOf, lookupSession } from './sessionDirectory'

export interface Conversations {
  /** La que está abierta: a la que se vuelve al salir de la Agency. */
  active: string | null
  listed: Record<string, SessionSummary>
  select: (sessionId: string) => void
  /** Where the owner is working: the chat, or a panel of Boards. */
  choose: (sessionId: string) => void
}

const say = (key: I18nKey) => toast.info(translate(useUIStore.getState().lang, key))

/**
 * De otro perfil: primero ese perfil (#34). One that is not listed (a task's
 * run, an old one) is asked for: without an answer nobody knows, and it is
 * opened as it is. `false`: it is gone.
 */
async function reach(sessionId: string, listed: Conversations['listed']): Promise<boolean> {
  const row = listed[sessionId]
  const known = row ? entryOf(row) : await lookupSession(sessionId)
  if (known && !known.exists) return false
  if (known) await switchToProfileOf(known.profileId)
  return true
}

/**
 * Abre lo que señala un aviso (del sistema, la campana, «Mientras no
 * estabas», «Su día»), en su entorno. What is gone is said, with the place
 * closest to it open; a task and a connector say it on their own screens.
 */
export function openTarget(target: NotificationTarget, { active, listed, select, choose }: Conversations): void {
  const ui = useUIStore.getState()
  const engine = 'engine' in target ? target.engine : undefined
  if (engine && !environmentOf(engine)) {
    // It lives in a server this computer is no longer paired with.
    say('error.REMOTE_UNPAIRED')
    if (target.kind === 'session') ui.goBackToWork()
    else if (target.kind === 'schedules') ui.goSchedules()
    else ui.goSettings(target.kind === 'connector' ? 'mcp' : 'skills')
    return
  }
  if (target.kind === 'session') {
    const { sessionId, turnId, requestId } = target
    if (engine && engineOfSession(sessionId) === null) rememberSessionEngine(sessionId, engine)
    void reach(sessionId, listed).then((there) => {
      if (!there) {
        say('error.NOT_FOUND')
        ui.goBackToWork()
        return
      }
      // Una conversación de la Agency se abre dentro de la Agency.
      if (enterAgencySession(sessionId, active)) {
        select(sessionId)
        ui.goChat()
      } else choose(sessionId)
      if (turnId || requestId) requestTurnReveal({ sessionId, turnId, requestId })
    }).catch((error) => toast.error(commandMessage(error)))
  }
  else if (target.kind === 'agency-rules') {
    window.dispatchEvent(new CustomEvent(AGENCY_REVIEW_RULES_EVENT, { detail: { agentId: target.agentId } }))
  }
  else if (target.kind === 'agency-office') {
    const agency = useAgencyStore.getState()
    if (agency.space !== 'agency') agency.rememberRinari(active)
    agency.openOffice(target.teamId)
    ui.goChat()
  }
  else if (target.kind === 'schedules') ui.openSchedule(target.taskId ?? null, engine)
  else if (target.kind === 'providers') ui.goSettings('providers')
  else if (target.kind === 'update') ui.goSettings('about')
  else if (target.kind === 'connector') ui.openConnector(target.name, engine)
  else if (target.skill) ui.openSkill(target.skill, engine)
  else ui.goSettings('skills', engine)
}
