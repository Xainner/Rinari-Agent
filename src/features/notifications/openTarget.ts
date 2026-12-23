import { toast } from 'sonner'
import { translate, type I18nKey } from '../../i18n'
import { contextEngine, engineOfSession, homeOfSession, rememberSessionEngine } from '../../platform/environments'
import { commandMessage, engineApi, isCommandError, type SessionSummary } from '../../services/engine'
import { sayRunSeen } from '../schedules/seenRuns'
import { useAgencyStore } from '../../stores/agency'
import { environmentOf, useEnvironments } from '../../stores/environments'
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
  /** Puts an environment in use, with no conversation open: what names none goes there. */
  use: (engine: string) => void
}

const say = (key: I18nKey) => toast.info(translate(useUIStore.getState().lang, key))

/**
 * De otro perfil: primero ese perfil (#34). One that is not listed (a task's
 * run, an old one) is asked for: without an answer nobody knows, and it is
 * opened as it is. `false`: it is gone.
 */
async function reach(sessionId: string, listed: Conversations['listed'], late: () => boolean): Promise<boolean> {
  const row = listed[sessionId]
  const known = row ? entryOf(row) : await lookupSession(sessionId)
  if (late()) return true
  if (known && !known.exists) return false
  if (known) await switchToProfileOf(known.profileId, useUIStore.getState().view !== 'board', row?.engine ?? homeOfSession(sessionId))
  return true
}

/** Si ese equipo ya no existe. Sin respuesta nadie lo sabe: se abre como está. */
async function teamIsGone(teamId: string, engine: string | undefined): Promise<boolean> {
  try {
    await engineApi.agencyTeam(teamId, engine)
    return false
  } catch (error) {
    return isCommandError(error) && error.code === 'NOT_FOUND'
  }
}

/** The environment of the work behind: Settings edits another one only while it is on screen. */
function workEngine(active: string | null, listed: Conversations['listed']): string {
  const { settingsEngine, draftEngine, defaultEngine } = useEnvironments.getState()
  if (!settingsEngine) return contextEngine()
  return active ? (listed[active]?.engine ?? homeOfSession(active)) : (draftEngine ?? defaultEngine)
}

/** The last thing clicked: what an older click was still waiting for is dropped. */
let clicks = 0

/**
 * Abre lo que señala un aviso (del sistema, la campana, «Mientras no
 * estabas», «Su día»), en su entorno. What is gone is said, with the place
 * closest to it open; a task and a connector say it on their own screens.
 */
export function openTarget(target: NotificationTarget, { active, listed, select, choose, use }: Conversations): void {
  const ui = useUIStore.getState()
  const click = ++clicks
  const late = () => click !== clicks
  const engine = 'engine' in target ? target.engine : undefined
  if (engine && !environmentOf(engine)) {
    // It lives in a server this computer is no longer paired with. A PC behind
    // a server that is not connected is not known either: that says nothing.
    const unseen = useEnvironments.getState().environments.some((item) => item.kind === 'remote' && !item.via && item.state !== 'ready')
    say(unseen ? 'notifications.environmentUnknown' : 'error.REMOTE_UNPAIRED')
    if (target.kind === 'session' || target.kind === 'agency-rules' || target.kind === 'agency-office') ui.goBackToWork()
    else if (target.kind === 'schedules') ui.goSchedules()
    else ui.goSettings(target.kind === 'connector' ? 'mcp' : 'skills')
    return
  }
  if (target.kind === 'session') {
    const { sessionId, turnId, requestId } = target
    if (engine && engineOfSession(sessionId) === null) rememberSessionEngine(sessionId, engine)
    void reach(sessionId, listed, late).then((there) => {
      if (late()) return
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
      // The run's result is now on screen: seen, like opening its row in the bell.
      if (target.runId) void sayRunSeen(engine ?? homeOfSession(sessionId), target.runId)
    }).catch((error) => toast.error(commandMessage(error)))
  }
  else if (target.kind === 'agency-rules') {
    window.dispatchEvent(new CustomEvent(AGENCY_REVIEW_RULES_EVENT, { detail: { agentId: target.agentId, engine } }))
  }
  else if (target.kind === 'agency-office') {
    const { teamId } = target
    void teamIsGone(teamId, engine).then((gone) => {
      if (late()) return
      if (gone) {
        say('error.NOT_FOUND')
        ui.goBackToWork()
        return
      }
      const agency = useAgencyStore.getState()
      if (agency.space !== 'agency') agency.rememberRinari(active)
      // An office names no conversation: what it asks goes to the environment in use.
      if (engine && engine !== workEngine(active, listed)) {
        const was = useEnvironments.getState().draftEngine
        use(engine)
        useAgencyStore.getState().borrowEnvironment(was, engine)
      }
      agency.openOffice(teamId)
      ui.goChat()
    })
  }
  else if (target.kind === 'schedules') ui.openSchedule(target.taskId ?? null, engine)
  else if (target.kind === 'providers') ui.goSettings('providers')
  else if (target.kind === 'update') ui.goSettings('about')
  else if (target.kind === 'connector') ui.openConnector(target.name, engine)
  else if (target.skill) ui.openSkill(target.skill, engine)
  else ui.goSettings('skills', engine)
}
