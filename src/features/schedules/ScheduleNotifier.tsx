import { useAgencyStore } from '../../stores/agency'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { commandMessage, engineApi, onEngineEvent, type ScheduledRun, type ScheduledRunStatus, type ScheduledTask, type ScheduledTaskInput } from '../../services/engine'
import { sendSystemNotification, type NativeNotification } from '../../services/notifications'
import { requestSound } from '../../services/notificationSounds'
import { plainExcerpt } from '../../services/notificationText'
import { useNotificationCenter, type CenterNotification } from '../../stores/notificationCenter'
import { notificationPrefs } from '../../stores/notificationPrefs'
import { useUIStore } from '../../stores/ui'
import { collectMissedRuns, runEntryId, taskRuns, wasMissed, type MissedRun } from './missedRuns'
import { reasonText, summaryText } from './runReason'
import { flushSeen, sayRunSeen } from './seenRuns'
import { RUN_STATUS_KEYS, SCHEDULES_CHANGED_EVENT, describeSchedule, formatWhen, runOutcome, useScheduleForm, type RunOutcome } from './scheduleModel'
import { scheduleProfileOf, type ScheduleOwnerHint } from './scheduleProfile'
import { LOCAL_ENGINE } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import { capabilitiesOf } from '../engine/capabilities'
import { quietReminder, runNotifies } from './NotifyField'

/** El nombre de un agente para un aviso: el que la app ya sabe, o el que diga el Engine. */
async function agentName(agentId: string, engine: string): Promise<string | null> {
  // By environment: two of them may have an agent with the same id.
  const known = useAgencyStore.getState().byEngine[engine]?.agentNames?.[agentId]
  if (known) return known
  return engineApi.agencyAgent(agentId, engine).then((result) => result.agent.name || null).catch(() => null)
}

const windowAway = () => typeof document !== 'undefined' && (document.hidden || !document.hasFocus())

const TONE: Partial<Record<RunOutcome, CenterNotification['tone']>> = {
  completed: 'success',
  undelivered: 'warning',
  failed: 'error',
  blocked: 'warning',
  unconfirmed: 'warning',
  delivering: 'info',
  cancelled: 'info',
}

const ACTIVE = new Set<ScheduledRunStatus>(['queued', 'running', 'needs_you'])

/** A reminder told more than five minutes late starts with the time it was for. */
const LATE_PREFIX = /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\]\s*/

function reminderSaid(summary: string, scheduledFor: number | null | undefined, t: Parameters<typeof reasonText>[1], locale: string): string {
  const said = plainExcerpt(summary.replace(LATE_PREFIX, ''), 600)
  return LATE_PREFIX.test(summary) && scheduledFor ? `${t('schedules.lateReminder', { when: formatWhen(scheduledFor, locale) })} ${said}` : plainExcerpt(summary, 600)
}

/**
 * Avisos de las tareas programadas, en toda la app, y cada uno también en
 * la campana (sección Tareas programadas):
 *
 * - una tarea que se pidió en un chat se crea al momento: «Ver» y
 *   «Deshacer»; la regla que crea un agente de la Agency (según su
 *   autonomía, sin capa de aprobación) dice quién la creó y «Ver» abre sus
 *   «Reglas». Un Engine anterior que solo la proponía deja la tarjeta para
 *   revisarla en el formulario;
 * - una ejecución que necesita al dueño avisa siempre, también por el sistema;
 * - un recordatorio es una notificación del sistema: es su razón de ser;
 * - el resultado de un turno programado avisa por el sistema si la ventana
 *   no está a la vista (la app puede estar en la bandeja);
 * - una vuelta cuya hora pasó con Rinari sin estar en marcha también es un
 *   problema: se cuenta con la hora que le tocaba. Las demás omitidas (nada
 *   nuevo, la anterior seguía en curso) quedan en el historial. Con
 *   `schedule_history_v1` lo dice `problem`, no el estado;
 * - al abrir y al reconectar, de cada entorno se cuenta una vez lo que nadie
 *   vio (`unseen`). Pedir un aviso del sistema no es verlo: solo abrir la
 *   tarea o su fila de la campana (`schedule.seen`);
 * - y otro, la que hizo su trabajo pero cuyo resultado no llegó a la oficina
 *   o al compañero a quien iba: ni «Completada» ni callada.
 *
 * Ajustes → Notificaciones manda sobre todo esto igual que sobre las
 * conversaciones: el interruptor de los avisos dentro de la app, el de los del
 * sistema y «Avisar cuando Rinari te necesita». La campana los guarda digan lo
 * que digan. Un aviso que responde a un clic, o que lleva «Deshacer», sale siempre.
 *
 * Lo que se le hace a una tarea desde su aviso («Silenciar», «Deshacer») va al
 * entorno que la tiene, no al que esté en uso.
 *
 * Pulsar una notificación del sistema (la abre `NoticeRouter`) lleva a la
 * conversación de esa ejecución o, sin ella, a su tarea; una de varias, a la
 * campana. Cada entrada de la campana lleva el perfil de su tarea (el de su
 * conversación, su agente o su proyecto): la campana es por perfil.
 */
/** Rinari Agency: abrir el chat de un agente con su vista «Reglas» (lo escucha App). */
export const AGENCY_REVIEW_RULES_EVENT = 'rinari:agency-review-rules'
export interface AgencyReviewRulesDetail { agentId: string; engine?: string }

export default function ScheduleNotifier({ onOpenSession }: { onOpenSession: (sessionId: string, engine: string) => void }) {
  const { t, lang } = useI18n()
  const openSchedule = useUIStore((state) => state.openSchedule)
  const openProposal = useScheduleForm((state) => state.openProposal)
  const latest = useRef({ t, lang, openSchedule, openProposal, onOpenSession })
  latest.current = { t, lang, openSchedule, openProposal, onOpenSession }

  useEffect(() => {
    let disposed = false
    const stops: Array<() => void> = []
    const keep = (stop: () => void) => (disposed ? stop() : stops.push(stop))
    // The profile of each entry is looked up (it may ask the Engine): in
    // order, so «needs you» → «completed» of the same run never swaps.
    let lane: Promise<void> = Promise.resolve()
    const record = (hint: ScheduleOwnerHint, item: Omit<CenterNotification, 'id' | 'at' | 'read' | 'module'> & { id?: string; module?: CenterNotification['module'] }) => {
      lane = lane
        .then(() => scheduleProfileOf(hint))
        .catch(() => null)
        .then((profileId) => useNotificationCenter.getState().push({ module: 'schedules', ...item, profileId }))
    }
    // «Te necesita» de cada permiso que espera, y cómo mostrarlo: una vuelta
    // puede pedir dos. Su aviso se va cuando ya no espera ninguno (se
    // responden, caducan, o la vuelta termina sin aviso propio). Por el mismo
    // carril, para no adelantarse a su propia entrada.
    const waiting = new Map<string, { entryId: string; show: () => void }>()
    /** El permiso cuyo pedido muestra cada aviso. */
    const shownFor = new Map<string, string>()
    const settle = (entryId: string) => {
      for (const [approvalId, item] of waiting) if (item.entryId === entryId) waiting.delete(approvalId)
      shownFor.delete(entryId)
      lane = lane.then(() => useNotificationCenter.getState().resolveNeedsYou(entryId))
    }
    const answered = (approvalId: string) => {
      const item = waiting.get(approvalId)
      if (!item) return
      waiting.delete(approvalId)
      const next = [...waiting].find(([, other]) => other.entryId === item.entryId)
      if (!next) return settle(item.entryId)
      // Otro permiso de la misma vuelta sigue esperando: el aviso se queda, con lo que pide ese.
      if (shownFor.get(item.entryId) === approvalId) {
        shownFor.set(item.entryId, next[0])
        next[1].show()
      }
    }
    const approvalsOf = (entryId: string) => [...waiting].filter(([, item]) => item.entryId === entryId).map(([approvalId]) => approvalId)

    /** `discreet`: the same without its text, for whoever hides the content. */
    const notify = (title: string, body: string, about: Pick<NativeNotification, 'discreet' | 'needsYou' | 'target'> = {}) => {
      void sendSystemNotification({ title, body, ...about })
    }

    const tellMissed = (runs: MissedRun[]) => {
      const { t: tr, lang: language, openSchedule: open } = latest.current
      const locale = language === 'es' ? 'es' : 'en'
      // A row that asked for a permission has not told how its run ended. Of
      // one nobody saw, only the row that can say it was seen has.
      const items = useNotificationCenter.getState().items
      const reported = new Set(items.filter((item) => item.scheduleRun).map((item) => item.id))
      const written = new Set(items.filter((item) => !item.needsYou && !item.asked).map((item) => item.id))
      const notices = runs.filter(({ run, engine }) => !(run.unseen ? reported : written).has(runEntryId(engine, run.id))).map(({ run, task, engine }) => {
        const taskTarget = { kind: 'schedules' as const, taskId: task.id, engine }
        const target = run.session_id && run.status !== 'skipped' ? { kind: 'session' as const, sessionId: run.session_id, engine, runId: run.id } : taskTarget
        const missed = run.status === 'skipped'
        // A reminder told late is still a reminder, not a failure.
        const reminder = !missed && task.kind === 'reminder' && !run.problem
        const outcome = runOutcome({ status: run.status ?? 'skipped', reason: run.reason, delivery: run.delivery })
        const title = reminder
          ? tr('schedules.reminderToast', { name: task.name })
          : tr('schedules.runFinished', { name: task.name, status: tr(RUN_STATUS_KEYS[outcome]) })
        const body = reminder
          ? reminderSaid(run.summary ?? '', run.scheduled_for, tr, locale)
          : missed && (wasMissed(run) || !run.reason)
            ? run.scheduled_for ? tr('schedules.missedAt', { when: formatWhen(run.scheduled_for, locale, task.schedule) }) : reasonText('missed', tr)
            : run.reason ? reasonText(run.reason, tr) : plainExcerpt(summaryText(run.summary ?? '', tr), 600)
        const tone = reminder ? 'info' as const : missed ? 'warning' as const : TONE[outcome] ?? 'info'
        record({ sessionId: run.session_id ?? task.session_id ?? undefined, taskId: task.id, task: task.schedule ? task : null, engine }, {
          id: runEntryId(engine, run.id), title, body, tone, target,
          ...(reminder ? { said: body } : {}),
          ...(run.unseen && task.id ? { scheduleRun: { engine, taskId: task.id, runId: run.id } } : {}),
        })
        return { title, body, task, target, reminder, missed, problem: !reminder }
      })
      const loud = notices.filter(({ task, problem }) => runNotifies(task.notify, problem))
      if (loud.length === 0) return
      const names = loud.slice(0, 3).map(({ task }) => task.name).join(', ') + (loud.length > 3 ? ` (+${loud.length - 3})` : '')
      const only = loud.length === 1 ? loud[0] : null
      const [title, body] = only ? [only.title, only.body] : [tr(loud.every((item) => item.missed) ? 'schedules.missedMany' : 'schedules.unseenMany', { n: loud.length }), names]
      const id = only?.task.id ? `schedule-run:${only.task.id}` : 'schedule-missed'
      const view = () => open(only?.task.id ?? null, loud[0].target.engine)
      const say = loud.some((item) => item.problem) ? toast.warning : toast
      if (notificationPrefs().toasts) say(title, { id, description: body, duration: 12_000, action: { label: tr('schedules.view'), onClick: view } })
      if (only?.reminder) requestSound('reminder')
      if (only?.reminder || windowAway()) notify(title, body, { discreet: title, target: only?.target })
    }
    /**
     * Rows that asked for a permission and are no longer followed (the window
     * was closed): once their run ended they stop saying they need the owner.
     */
    const settleAsked = async (engine: string) => {
      const open = () => useNotificationCenter.getState().items.filter((item) => item.asked?.engine === engine && !item.needsYou)
      for (const { id, asked } of open()) {
        const known = await engineApi.scheduleGet(asked!.taskId, engine).catch(() => null)
        const item = open().find((other) => other.id === id)
        if (disposed || !known || !item) continue
        const run = known.runs.find((other) => other.id === asked!.runId)
        if (known.task.active_run?.id === asked!.runId || (run && ACTIVE.has(run.status))) continue
        // One nobody saw is told with the rest, in this same row.
        if (run?.unseen) continue
        // An older Rinari says nothing of what was seen: the row says how it ended.
        if (run && run.unseen === undefined && run.status !== 'completed') {
          const tr = latest.current.t
          const outcome = runOutcome(run)
          useNotificationCenter.getState().push({
            ...item, asked: undefined,
            title: tr('schedules.runFinished', { name: known.task.name, status: tr(RUN_STATUS_KEYS[outcome]) }),
            body: run.reason ? reasonText(run.reason, tr) : '',
            tone: TONE[outcome] ?? 'info',
          })
        } else useNotificationCenter.getState().dismiss(id)
      }
    }
    const missed = collectMissedRuns(tellMissed)
    keep(missed.stop)
    /** At start and each time an environment comes back: what it recorded meanwhile. */
    const catchUp = async (engine: string) => {
      const can = await capabilitiesOf(engine).catch(() => null)
      if (disposed) return
      if (can?.schedule_history_v1) {
        await flushSeen(engine)
        await missed.readUnseen(engine)
      }
      else if (engine === LOCAL_ENGINE) await missed.read()
      await settleAsked(engine)
    }
    const readAll = (engine: string) => void catchUp(engine).catch(() => undefined)
    keep(useEnvironments.subscribe((state, before) => {
      for (const item of state.environments) {
        if (item.state === 'ready' && before.environments.find((other) => other.engine === item.engine)?.state !== 'ready') readAll(item.engine)
      }
    }))
    /** Runs shown elsewhere leave this window's bell too. */
    const dropSeen = async (engine: string, taskId: string) => {
      const mine = useNotificationCenter.getState().items.filter((item) => item.scheduleRun?.engine === engine && item.scheduleRun.taskId === taskId)
      if (mine.length === 0) return
      const known = await taskRuns(taskId, engine, (runs) => mine.every((item) => runs.some((run) => run.id === item.scheduleRun?.runId)))
      for (const item of mine) {
        if (known?.runs.some((run) => run.id === item.scheduleRun?.runId && run.unseen === false)) useNotificationCenter.getState().dismiss(item.id)
      }
    }

    void onEngineEvent((event) => {
      const { t: tr, lang: language, openSchedule: openTask, openProposal: propose, onOpenSession: open } = latest.current
      const locale = language === 'es' ? 'es' : 'en'
      const payload = event.payload
      const engine = event.engine ?? LOCAL_ENGINE
      const name = String(payload.name ?? '')
      const sessionId = typeof payload.session_id === 'string' && payload.session_id ? payload.session_id : undefined
      const openAction = sessionId ? { label: tr('schedules.openSession'), onClick: () => open(sessionId, engine) } : undefined
      const taskTarget = { kind: 'schedules' as const, taskId: typeof payload.task_id === 'string' ? payload.task_id : undefined, engine }
      const runTarget = sessionId ? { kind: 'session' as const, sessionId, engine } : taskTarget
      const runHint: ScheduleOwnerHint = { sessionId, taskId: taskTarget.taskId, engine }
      // Cuánto avisa esta tarea (`schedule_notify_v1`): lo que no salta queda en la campana.
      const notifyLevel = payload.notify === 'problems' || payload.notify === 'none' ? payload.notify : 'all'
      const prefs = notificationPrefs()
      const taskId = taskTarget.taskId ?? null
      // M-6: una tarea que corre cada pocos minutos apilaba un aviso por vuelta.
      // Con el id de la tarea, la vuelta nueva reemplaza a la anterior.
      const runToast = taskId ? `schedule-run:${taskId}` : undefined
      // «Silenciar»: desde el aviso mismo, esa tarea solo avisa si falla o te necesita.
      const silence = taskId ? {
        label: tr('schedules.notify.silence'),
        onClick: () => void engineApi.scheduleUpdate(taskId, { notify: 'problems' }, engine)
          .then(() => { window.dispatchEvent(new Event(SCHEDULES_CHANGED_EVENT)); toast(tr('schedules.notify.silenced', { name })) })
          .catch((err) => toast.error(commandMessage(err))),
      } : undefined

      if (event.event === 'schedule.proposed' && payload.proposal) {
        const proposal = payload.proposal as ScheduledTaskInput
        const task = payload.created && payload.task ? (payload.task as ScheduledTask) : null
        const undo = (created: ScheduledTask) => {
          void engineApi.scheduleDelete(created.id, engine)
            .then(() => {
              window.dispatchEvent(new Event(SCHEDULES_CHANGED_EVENT))
              useNotificationCenter.getState().dismiss(`created:${created.id}`)
              toast(tr('schedules.undone', { name: created.name }))
            })
            .catch((err) => toast.error(commandMessage(err)))
        }
        if (task?.agent_id) {
          // Rinari Agency: the agent created it as its autonomy allows (no
          // approval layer). Said once, with who did it, «Deshacer» and «Ver».
          const agentId = task.agent_id
          const when = `${describeSchedule(task.schedule, tr, locale)} · ${tr('schedules.next', { when: formatWhen(task.next_run_at, locale, task.schedule) })}`
          const view = () => window.dispatchEvent(new CustomEvent<AgencyReviewRulesDetail>(AGENCY_REVIEW_RULES_EVENT, { detail: { agentId, engine } }))
          void agentName(agentId, engine).then((agent) => {
            const title = agent
              ? tr('agency.rules.createdToast', { agent, name: task.name })
              : tr('agency.rules.createdToastAnon', { name: task.name })
            toast.success(title, {
              description: when,
              duration: 15_000,
              action: { label: tr('schedules.undo'), onClick: () => undo(task) },
              cancel: { label: tr('schedules.view'), onClick: view },
            })
            record({ task, engine }, { id: `created:${task.id}`, module: 'agency', title, body: when, tone: 'success', target: { kind: 'agency-rules', agentId, engine } })
          })
          window.dispatchEvent(new Event(SCHEDULES_CHANGED_EVENT))
          return
        }
        // An Engine before 34fb9b6 only proposed an agent's rule: there is no
        // card for it any more, the agent creates its rules itself.
        if (proposal.agent_id) return
        if (task) {
          const quiet = quietReminder(task)
          const when = `${describeSchedule(task.schedule, tr, locale)} · ${tr('schedules.next', { when: formatWhen(task.next_run_at, locale, task.schedule) })}${quiet ? `. ${tr(quiet)}` : ''}`
          toast.success(tr('schedules.createdToast', { name: task.name }), {
            description: when,
            duration: 12_000,
            action: { label: tr('schedules.undo'), onClick: () => undo(task) },
            cancel: { label: tr('schedules.view'), onClick: () => openTask(task.id, engine) },
          })
          record({ task, sessionId, engine }, { id: `created:${task.id}`, title: tr('schedules.createdToast', { name: task.name }), body: when, tone: 'success', target: { kind: 'schedules', taskId: task.id, engine } })
          window.dispatchEvent(new Event(SCHEDULES_CHANGED_EVENT))
          return
        }
        toast(tr('schedules.proposedToast', { name: proposal.name }), {
          description: tr('schedules.proposedHint'),
          duration: 20_000,
          action: { label: tr('schedules.review'), onClick: () => { openTask(null, engine); propose(proposal, engine) } },
        })
        record({ sessionId, task: proposal, engine }, { title: tr('schedules.proposedToast', { name: proposal.name }), body: tr('schedules.proposedHint'), tone: 'info', target: { kind: 'schedules', engine } })
        return
      }
      if (event.event === 'schedule.changed') {
        if (payload.change === 'seen' && taskId) lane = lane.then(() => dropSeen(engine, taskId))
        return
      }
      if (event.event === 'schedule.delivery.updated') {
        const entryId = runEntryId(engine, payload.run_id)
        const delivery = payload.delivery as ScheduledRun['delivery']
        const outcome = runOutcome({ status: String(payload.status ?? '') as ScheduledRunStatus, reason: String(payload.reason ?? ''), delivery })
        lane = lane.then(() => {
          // Only what the bell already says is corrected.
          const entry = useNotificationCenter.getState().items.find((item) => item.id === entryId)
          if (!entry || !RUN_STATUS_KEYS[outcome]) return
          const problem = typeof payload.problem === 'boolean' ? payload.problem : outcome !== 'completed'
          const why = payload.reason ? reasonText(String(payload.reason), tr) : ''
          // A reminder stays one: its words, and before them what did not arrive.
          const said = entry.said
          useNotificationCenter.getState().push({
            ...entry,
            title: said ? tr('schedules.reminderToast', { name }) : tr('schedules.runFinished', { name, status: tr(RUN_STATUS_KEYS[outcome]) }),
            body: said ? (problem && why ? `${why} «${said}»` : said) : why,
            tone: said && !problem ? 'info' : TONE[outcome] ?? 'info',
            // Good news is nothing new to look at. A problem is unseen again for
            // its Engine, and its row has to be able to say it was.
            read: problem ? false : entry.read,
            ...(payload.problem === true && typeof payload.task_id === 'string' ? { scheduleRun: { engine, taskId: payload.task_id, runId: String(payload.run_id) } } : {}),
          })
        })
        return
      }
      if (event.event === 'approval.resolved' || event.event === 'approval.expired') {
        if (typeof payload.approval_id === 'string') answered(payload.approval_id)
        return
      }
      if (event.event === 'schedule.run.needs_you') {
        const wanted = String(payload.reason ?? payload.capability ?? '')
        const title = tr('schedules.needsYouToast', { name })
        if (runNotifies(notifyLevel, true)) {
          if (prefs.toasts && prefs.needsYou) toast.warning(title, { id: runToast, description: wanted, duration: 30_000, action: openAction })
          requestSound('attention')
          notify(title, wanted, { discreet: title, target: runTarget, needsYou: true })
        }
        const entryId = runEntryId(engine, payload.run_id)
        const approvalId = typeof payload.approval_id === 'string' && payload.approval_id ? payload.approval_id : null
        const show = () => {
          const approvals = approvalsOf(entryId)
          record(runHint, {
            id: entryId, title, body: wanted, tone: 'warning', target: runTarget, needsYou: true,
            ...(approvals.length > 0 ? { waitingFor: { engine, approvals } } : {}),
            ...(taskId ? { asked: { engine, taskId, runId: String(payload.run_id) } } : {}),
          })
        }
        if (approvalId) {
          waiting.set(approvalId, { entryId, show })
          shownFor.set(entryId, approvalId)
        }
        show()
        return
      }
      if (event.event !== 'schedule.run.completed') return
      const runEntry = runEntryId(engine, payload.run_id)
      const status = String(payload.status ?? '') as ScheduledRunStatus
      const reason = typeof payload.reason === 'string' ? payload.reason : ''
      const outcome = runOutcome({ status, reason, delivery: payload.delivery as ScheduledRun['delivery'] })
      // A Rinari with `schedule_history_v1` says what is a problem; an older one, only the status.
      const said = typeof payload.problem === 'boolean' ? payload.problem : undefined
      const scheduledFor = typeof payload.scheduled_for === 'number' ? payload.scheduled_for : null
      /** What its bell row needs to say that it was seen, when the Engine waits to hear it. */
      const unseen = (is: boolean) => (is && taskId ? { scheduleRun: { engine, taskId, runId: String(payload.run_id) } } : {})
      const undelivered = outcome === 'undelivered'
      // Un comando que salió bien y solo avisa si falla: queda en el historial (#50).
      // Si esa vuelta pidió algo antes, su «te necesita» ya no espera.
      if (payload.quiet === true && !undelivered && said !== true) return settle(runEntry)
      if (status === 'skipped') {
        settle(runEntry)
        if (said ?? wasMissed({ status, reason })) {
          void missed.heard(String(payload.run_id), { id: taskId ?? undefined, name, notify: notifyLevel }, engine,
            { status, reason, scheduled_for: scheduledFor, problem: said, unseen: said })
        }
        return
      }
      if (said === true || (payload.kind === 'reminder' && LATE_PREFIX.test(String(payload.summary ?? '')))) missed.mark(engine, payload.run_id)
      if (payload.kind === 'reminder') {
        const summary = String(payload.summary ?? '')
        const late = said !== undefined && LATE_PREFIX.test(summary)
        const spoken = said === undefined ? plainExcerpt(summary, 600) : reminderSaid(summary, scheduledFor, tr, locale)
        // The one of an agent is also posted where it says. If it was not, that goes first: a row shows one line.
        const text = undelivered ? `${reasonText(reason, tr)} «${spoken}»` : spoken
        const title = tr('schedules.reminderToast', { name })
        if (runNotifies(notifyLevel, undelivered)) {
          if (prefs.toasts) (undelivered ? toast.warning : toast)(title, { id: runToast, description: text, duration: 30_000 })
          // Recordar es su razón de ser: suena aunque la app esté a la vista.
          requestSound('reminder')
          notify(name, text, { discreet: title, target: taskTarget })
        }
        record(runHint, { id: runEntry, title, body: text, said: spoken, tone: undelivered ? 'warning' : 'info', target: taskTarget, ...unseen(late || said === true) })
        return
      }
      const detail = reason ? reasonText(reason, tr) : plainExcerpt(summaryText(String(payload.summary ?? ''), tr), 600)
      const title = tr('schedules.runFinished', { name, status: RUN_STATUS_KEYS[outcome] ? tr(RUN_STATUS_KEYS[outcome]) : status })
      const problem = said ?? outcome !== 'completed'
      if (runNotifies(notifyLevel, problem)) {
        const runId = typeof payload.run_id === 'string' ? payload.run_id : undefined
        // Opening it from the toast is being shown that run, as from its system notice.
        const view = openAction && runId ? { ...openAction, onClick: () => { void sayRunSeen(engine, runId); openAction.onClick() } } : openAction
        // Una vuelta que salió bien ofrece «Silenciar» si la tarea avisa de todo.
        if (prefs.toasts) {
          if (!problem) toast.success(title, { id: runToast, description: detail, action: view, cancel: notifyLevel === 'all' ? silence : undefined })
          else toast.error(title, { id: runToast, description: detail, action: view })
        }
        if (windowAway()) notify(title, detail, { discreet: title, target: runTarget.kind === 'session' && runId ? { ...runTarget, runId } : runTarget })
      } else if (!problem) {
        // Callada y bien: solo su historial, sin entrada en la campana.
        return settle(runEntry)
      }
      // Mismo id que su «te necesita»: el aviso se actualiza, no se duplica.
      for (const [approvalId, item] of waiting) if (item.entryId === runEntry) waiting.delete(approvalId)
      shownFor.delete(runEntry)
      record(runHint, { id: runEntry, title, body: detail, tone: TONE[outcome] ?? 'info', target: runTarget, ...unseen(said === true) })
    }).then(keep)
    readAll(LOCAL_ENGINE)
    for (const item of useEnvironments.getState().environments) {
      if (item.engine !== LOCAL_ENGINE && item.state === 'ready') readAll(item.engine)
    }

    return () => {
      disposed = true
      for (const stop of stops.splice(0)) stop()
    }
  }, [])

  return null
}
