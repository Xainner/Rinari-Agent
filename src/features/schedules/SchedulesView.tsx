import { Bell, Bot, CalendarClock, ExternalLink, Pencil, Play, Plug, Plus, SquareTerminal, Trash2, Workflow, type LucideIcon } from 'lucide-react'
import { NotifyMark } from './NotifyField'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import { Switch } from '../../components/ui/switch'
import { useI18n, type I18nKey } from '../../i18n'
import { cn } from '../../lib/utils'
import { commandMessage, engineApi, onEngineEvent, type ScheduledRun, type ScheduledTask } from '../../services/engine'
import { useEnvironments, useShownEngine } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import { useEngineData } from '../engine/EngineContext'
import { EnvironmentBadge } from '../environments/EnvironmentBadge'
import {
  RUN_STATUS_KEYS,
  SCHEDULES_CHANGED_EVENT,
  describeSchedule,
  formatTime,
  formatWhen,
  localOffset,
  offText,
  runOutcome,
  runTone,
  runsHere,
  useScheduleForm,
} from './scheduleModel'
import { reasonText, runText } from './runReason'
import RunDetails from './RunDetails'
import { useCapabilities } from '../engine/capabilities'
import { LOCAL_ENGINE } from '../../platform/environments'
import type { ScheduleStats, ScheduleTimeZone } from '../../types/protocol.generated'

const TONE_CLASS: Record<ReturnType<typeof runTone>, string> = {
  ok: 'border-emerald-500/40 text-[var(--success)]',
  warn: 'border-amber-500/40 text-[var(--warning)]',
  bad: 'border-[var(--danger)]/50 text-[var(--danger)]',
  live: 'border-[var(--accent)]/50 text-[var(--accent)]',
  muted: 'border-[var(--border)] text-[var(--text-subtle)]',
}

interface KindFace {
  label: I18nKey
  icon: LucideIcon
}
const KINDS: Record<ScheduledTask['kind'], KindFace> = {
  agent: { label: 'schedules.kind.agent', icon: Bot },
  reminder: { label: 'schedules.kind.reminder', icon: Bell },
  command: { label: 'schedules.kind.command', icon: SquareTerminal },
  tool: { label: 'schedules.kind.tool', icon: Plug },
  flow: { label: 'schedules.kind.flow', icon: Workflow },
}
/** A kind this version does not know yet: a task all the same, never a reminder. */
const OTHER_KIND: KindFace = { label: 'schedules.kind.other', icon: CalendarClock }
const kindOf = (task: ScheduledTask): KindFace => KINDS[task.kind] ?? OTHER_KIND

function KindIcon({ task }: { task: ScheduledTask }) {
  const Icon = kindOf(task).icon
  return <Icon size={13} aria-hidden="true" />
}

/** What was read of a task's history. `runs` is null until it answers; `failed`, the last try. */
interface History {
  taskId: string
  runs: ScheduledRun[] | null
  failed: boolean
  stats?: ScheduleStats
  timezone?: ScheduleTimeZone
  /** Where the older runs go on: undefined until asked, null when there are no more. */
  cursor?: string | null
}

/** `schedule.get` answers this many; fewer means there are no older ones. */
const PAGE = 20

/** The newer read first, then what was already on screen and it no longer names. */
function withOlder(first: ScheduledRun[], shown: ScheduledRun[]): ScheduledRun[] {
  const ids = new Set(first.map((run) => run.id))
  return [...first, ...shown.filter((run) => !ids.has(run.id))]
}

const STATS = [['completed', 'completedOne', 'completed'], ['failed', 'failedOne', 'failed'], ['blocked', 'blockedOne', 'blocked'], ['cancelled', 'cancelledOne', 'cancelled'], ['missed', 'missedOne', 'missed']] as const

function StatusBadge({ run }: { run: ScheduledRun }) {
  const { t } = useI18n()
  const outcome = runOutcome(run)
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium', TONE_CLASS[runTone(outcome)])}>
      {t(RUN_STATUS_KEYS[outcome])}
    </span>
  )
}

interface SchedulesProps {
  /** A run's conversation, in the environment of its task. */
  onOpenSession: (sessionId: string, engine: string) => void
}

/**
 * Tareas programadas: la lista, la ficha de la elegida y su historial. Las
 * corre el Engine mientras Rinari está abierta o en la bandeja; aquí solo se
 * crean, se revisan y se prueban. Son las del entorno en uso, o las del que
 * nombra el aviso que la abrió; un distintivo dice cuál si no es este equipo.
 */
export default function SchedulesView(props: SchedulesProps) {
  const engine = useShownEngine()
  // Nothing of one environment is left on screen for another.
  return <Schedules key={engine} engine={engine} {...props} />
}

function Schedules({ engine, onOpenSession }: SchedulesProps & { engine: string }) {
  const { t, lang } = useI18n()
  const locale = lang === 'es' ? 'es' : 'en'
  const data = useEngineData()
  const openNew = useScheduleForm((state) => state.openNew)
  const openEdit = useScheduleForm((state) => state.openEdit)
  const [tasks, setTasks] = useState<ScheduledTask[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [read, setRead] = useState<History | null>(null)
  const can = useCapabilities(engine)
  const [zone, setZone] = useState<ScheduleTimeZone>()
  const foreign = Boolean(zone && zone.utc_offset !== localOffset())
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<ScheduledTask | null>(null)
  const selected = tasks.find((task) => task.id === selectedId) ?? tasks[0] ?? null
  // Another task's history is never shown under this one's name.
  const history = read && read.taskId === selected?.id ? read : null

  const reload = useCallback(async () => {
    try {
      const result = await engineApi.scheduleList(engine)
      setTasks(result.tasks)
      setZone(result.timezone)
      setError('')
    } catch (err) {
      setError(commandMessage(err))
    } finally {
      setLoaded(true)
    }
  }, [engine])

  // Only the last question counts: a slow answer to an earlier one is dropped.
  const asked = useRef(0)
  const loadRuns = useCallback(async (taskId: string) => {
    const question = (asked.current += 1)
    const result = await engineApi.scheduleGet(taskId, engine).catch(() => null)
    if (asked.current !== question) return
    // What was already read stays while it cannot be read again.
    setRead((last) => {
      const same = last?.taskId === taskId ? last : null
      if (!result) return { ...same, taskId, runs: same?.runs ?? null, failed: true }
      // Older parts already on screen are not thrown away by a new read.
      const runs = same?.cursor !== undefined && same.runs ? withOlder(result.runs, same.runs) : result.runs
      return { taskId, runs, failed: false, stats: result.stats, timezone: result.timezone, cursor: same?.cursor }
    })
  }, [engine])

  const older = async (taskId: string, from: string | null | undefined) => {
    try {
      const page = await engineApi.scheduleRuns(taskId, PAGE, engine, from ?? undefined)
      const next = page.next_cursor ?? null
      const known = new Set(history?.runs?.map((run) => run.id))
      const added = page.runs.filter((run) => !known.has(run.id))
      // The first part is what is already on screen: go on to the next.
      if (added.length === 0 && next && from === undefined) return await older(taskId, next)
      setRead((last) => (last?.taskId === taskId ? { ...last, runs: [...(last.runs ?? []), ...added], cursor: next } : last))
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }

  const replaceRun = useCallback((runId: string, patch: Partial<ScheduledRun>) => {
    setRead((last) => (last?.runs ? { ...last, runs: last.runs.map((run) => (run.id === runId ? { ...run, ...patch } : run)) } : last))
  }, [])

  // Being on screen is being shown: only then is the Engine told (`schedule.seen`).
  const told = useRef(new Set<string>())
  useEffect(() => {
    if (!can.schedule_history_v1 || !history?.runs) return
    const tell = () => {
      if (document.hidden) return
      for (const run of history.runs ?? []) {
        if (!run.unseen || told.current.has(run.id)) continue
        told.current.add(run.id)
        void engineApi.scheduleSeen(run.id, engine).catch(() => told.current.delete(run.id))
      }
    }
    tell()
    document.addEventListener('visibilitychange', tell)
    return () => document.removeEventListener('visibilitychange', tell)
  }, [history, engine, can.schedule_history_v1])

  // The task a notice was about. Gone, the list is what is left of it.
  const focus = useUIStore((state) => state.scheduleFocus)
  const lookedAgain = useRef<string | null>(null)
  useEffect(() => {
    if (!focus) return
    if (tasks.some((task) => task.id === focus)) setSelectedId(focus)
    // Not read (yet): nobody knows whether it is still there.
    else if (!loaded || error) return
    else if (lookedAgain.current !== focus) {
      // This list may be from before the task was made.
      lookedAgain.current = focus
      void reload()
      return
    } else toast.info(t('schedules.reason.task_deleted'))
    useUIStore.getState().clearScheduleFocus()
  }, [focus, tasks, loaded, error, reload, t])

  // Its server may answer later than the notice that opened this: read again then.
  const connected = useEnvironments((state) => state.environments.find((item) => item.engine === engine)?.state === 'ready')
  useEffect(() => {
    void reload()
    const refresh = () => void reload()
    window.addEventListener(SCHEDULES_CHANGED_EVENT, refresh)
    let stop: (() => void) | undefined
    let disposed = false
    void onEngineEvent((event) => {
      if (event.event === 'schedule.delivery.updated' && (event.engine ?? LOCAL_ENGINE) === engine) {
        const { run_id: runId, status, reason, problem, delivery, deliveries } = event.payload as Partial<ScheduledRun> & { run_id?: string }
        if (runId) replaceRun(runId, { status, reason: reason ?? null, problem, delivery, deliveries })
      }
      if (event.event.startsWith('schedule.') && event.event !== 'schedule.proposed') refresh()
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    })
    return () => {
      disposed = true
      stop?.()
      window.removeEventListener(SCHEDULES_CHANGED_EVENT, refresh)
    }
  }, [reload, connected, engine, replaceRun])

  const selectedKey = selected ? `${selected.id}:${selected.last_run?.id ?? ''}:${selected.last_run?.status ?? ''}` : ''
  useEffect(() => {
    if (selected) void loadRuns(selected.id)
    // La clave cambia con la última ejecución: el historial se refresca solo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, loadRuns])

  const act = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await work()
      if (done) toast.success(done)
      await reload()
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const projectName = (id: string | null) => (id ? data.projects.find((project) => project.id === id)?.name ?? id : null)

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-testid="schedules-view">
      <header className="flex shrink-0 items-start gap-4 border-b border-[var(--border)] px-6 py-5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="font-display text-xl font-bold text-[var(--text)]">{t('schedules.title')}</h1>
            <EnvironmentBadge engine={engine} />
          </div>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t('schedules.subtitle')}</p>
        </div>
        <button type="button" onClick={() => openNew(engine)} className="btn btn-primary inline-flex items-center gap-1.5">
          <Plus size={15} aria-hidden="true" />
          {t('schedules.new')}
        </button>
      </header>

      {error && <p role="alert" className="px-6 pt-4 text-sm text-[var(--danger)]">{error}</p>}

      {loaded && tasks.length === 0 && !error ? (
        <div className="grid flex-1 place-items-center p-8 text-center">
          <div className="max-w-sm space-y-3">
            <CalendarClock size={28} className="mx-auto text-[var(--text-subtle)]" aria-hidden="true" />
            <p className="text-sm text-[var(--text-muted)]">{t('schedules.empty')}</p>
            <button type="button" onClick={() => openNew(engine)} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--text)] hover:bg-[var(--bg-hover)]">{t('schedules.new')}</button>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(260px,360px)_1fr]">
          <ul className="min-h-0 overflow-y-auto border-r border-[var(--border)] p-3" aria-label={t('schedules.title')}>
            {tasks.map((task) => (
              <li key={task.id}>
                <div
                  className={cn(
                    'flex items-start gap-3 rounded-xl px-3 py-2.5',
                    task.id === selected?.id ? 'bg-[var(--bg-active)]' : 'hover:bg-[var(--bg-hover)]',
                  )}
                >
                  <button type="button" onClick={() => setSelectedId(task.id)} className="min-w-0 flex-1 text-left">
                    <span className="flex items-center gap-1.5 text-sm font-medium text-[var(--text)]">
                      <KindIcon task={task} />
                      <span className="truncate">{task.name}</span>
                      <NotifyMark notify={task.notify} />
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-[var(--text-subtle)]">{describeSchedule(task.schedule, t, locale)}</span>
                    <span className="mt-1 flex items-center gap-2 text-[11px] text-[var(--text-subtle)]">
                      {task.enabled && task.next_run_at
                        ? t('schedules.next', { when: foreign && task.next_runs?.[0] ? formatTime(task.next_runs[0], locale, true, task.schedule) : formatWhen(task.next_run_at, locale, task.schedule) })
                        : offText(task, t)}
                      {/* One that waits for a permission is what matters, however many were skipped since. */}
                      {(task.active_run ?? task.last_run) && <StatusBadge run={(task.active_run ?? task.last_run)!} />}
                    </span>
                  </button>
                  <Switch
                    checked={task.enabled}
                    disabled={busy}
                    aria-label={t('schedules.enabled', { name: task.name })}
                    onCheckedChange={(enabled) => void act(() => engineApi.scheduleUpdate(task.id, { enabled }, engine))}
                  />
                </div>
              </li>
            ))}
          </ul>

          {selected && (
            <section className="min-h-0 overflow-y-auto p-6" aria-label={selected.name}>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="min-w-0 flex-1 truncate text-lg font-semibold text-[var(--text)]">{selected.name}</h2>
                <button type="button" disabled={busy} onClick={() => void act(() => engineApi.scheduleRunNow(selected.id, engine), t('schedules.started'))} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                  <Play size={14} aria-hidden="true" /> {t('schedules.runNow')}
                </button>
                <button type="button" onClick={() => openEdit(selected, engine)} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--text)] hover:bg-[var(--bg-hover)]">
                  <Pencil size={14} aria-hidden="true" /> {t('schedules.edit')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t('schedules.delete', { name: selected.name })}
                  title={t('schedules.delete', { name: selected.name })}
                  onClick={() => setDeleting(selected)}
                  className="rounded-lg border border-[var(--border)] p-2 text-[var(--text-muted)] hover:text-[var(--danger)] disabled:opacity-50"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-[var(--text-subtle)]">{t('schedules.form.when')}</dt>
                <dd className="text-[var(--text)]">{describeSchedule(selected.schedule, t, locale)}</dd>
                <dt className="text-[var(--text-subtle)]">{t('schedules.nextLabel')}</dt>
                <dd className="text-[var(--text)]" data-testid="schedule-next">
                  {!selected.enabled
                    ? offText(selected, t)
                    : selected.next_runs?.length
                      ? selected.next_runs.map((time) => <span key={time.at} className="block">{formatTime(time, locale, foreign, selected.schedule)}</span>)
                      : formatWhen(selected.next_run_at, locale, selected.schedule)}
                  {foreign && selected.enabled && selected.next_runs?.length ? <span className="block text-xs text-[var(--text-subtle)]">{t('schedules.clock', { offset: zone!.utc_offset })}</span> : null}
                </dd>
                {selected.active_run && (
                  <>
                    <dt className="text-[var(--text-subtle)]">{t('schedules.now')}</dt>
                    <dd className="text-[var(--text)]" data-testid="schedule-now">
                      {t(RUN_STATUS_KEYS[selected.active_run.status])}
                      {selected.active_run.started_at ? ` · ${formatWhen(selected.active_run.started_at, locale)}` : ''}
                    </dd>
                  </>
                )}
                {history?.stats && STATS.some(([field]) => history.stats![field] > 0) && (
                  <>
                    <dt className="text-[var(--text-subtle)]">{t('schedules.stats')}</dt>
                    <dd className="text-[var(--text)]" data-testid="schedule-stats">
                      {STATS.filter(([field]) => history.stats![field] > 0)
                        .map(([field, one, many]) => t(`schedules.stats.${history.stats![field] === 1 ? one : many}`, { n: history.stats![field] }))
                        .join(' · ')}
                    </dd>
                  </>
                )}
                <dt className="text-[var(--text-subtle)]">{t('schedules.form.kind')}</dt>
                <dd className="text-[var(--text)]">{t(kindOf(selected).label)}</dd>
                {selected.kind === 'command' && selected.command && (
                  <>
                    <dt className="text-[var(--text-subtle)]">{t('schedules.form.cwd')}</dt>
                    <dd className="break-all font-mono text-xs text-[var(--text-muted)]">{selected.command.cwd || t('schedules.form.cwdPlaceholder')}</dd>
                    <dt className="text-[var(--text-subtle)]">{t('schedules.form.onResult')}</dt>
                    <dd className="text-[var(--text)]">{t(`schedules.onResult.${selected.command.on_result ?? 'notify_failure'}`)}</dd>
                  </>
                )}
                {selected.kind === 'agent' && runsHere(selected) && (
                  <>
                    <dt className="text-[var(--text-subtle)]">{t('schedules.form.where')}</dt>
                    <dd className="text-[var(--text)]" data-testid="schedule-runs-here">
                      {t('schedules.target.this_conversation')}
                      {' · '}
                      <button type="button" onClick={() => onOpenSession(selected.session_id!, engine)} className="text-[var(--accent)] hover:underline">
                        {t('schedules.openSession')}
                      </button>
                    </dd>
                  </>
                )}
                {selected.kind === 'agent' && !runsHere(selected) && (
                  <>
                    <dt className="text-[var(--text-subtle)]">{t('schedules.form.project')}</dt>
                    <dd className="text-[var(--text)]">{projectName(selected.project_id) ?? t('schedules.form.noProject')}</dd>
                    <dt className="text-[var(--text-subtle)]">{t('schedules.form.mode')}</dt>
                    <dd className="text-[var(--text)]">{selected.mode.toUpperCase()}{selected.model ? ` · ${selected.model}` : ''}</dd>
                    <dt className="text-[var(--text-subtle)]">{t('schedules.grants.title')}</dt>
                    <dd className="font-mono text-xs text-[var(--text-muted)]">
                      {selected.grants.length ? selected.grants.map((grant) => (grant.target ? `${grant.capability}: ${grant.target}` : grant.capability)).join(' · ') : t('schedules.grants.none')}
                    </dd>
                  </>
                )}
              </dl>
              {selected.kind === 'command' && selected.command && (
                <pre className="mt-4 overflow-x-auto whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3 font-mono text-xs text-[var(--text)]">{selected.command.command}</pre>
              )}
              {selected.prompt && (
                <p className="mt-4 whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3 text-sm text-[var(--text)]">{selected.prompt}</p>
              )}

              <h3 className="mt-6 text-sm font-semibold text-[var(--text)]">{t('schedules.history')}</h3>
              {history?.failed && (
                <p className="mt-2 text-sm text-[var(--text-muted)]" role="alert">
                  {t('schedules.runsFailed')}{' '}
                  <button type="button" className="btn btn-quiet btn-xs" onClick={() => void loadRuns(selected.id)}>{t('schedules.runsRetry')}</button>
                </p>
              )}
              {!history?.runs ? (
                !history?.failed && <p className="mt-2 text-sm text-[var(--text-subtle)]" aria-busy="true">{t('schedules.runsLoading')}</p>
              ) : history.runs.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--text-subtle)]">{t('schedules.noRuns')}</p>
              ) : (
                <ul className="mt-2 divide-y divide-[var(--border)]">
                  {history.runs.map((run) => (
                    <li key={run.id} className="flex items-start gap-3 py-2.5 text-sm">
                      <span className="w-40 shrink-0 text-xs text-[var(--text-subtle)]">
                        {formatWhen(run.started_at ?? run.scheduled_for, locale, selected.schedule)}
                        {run.trigger === 'manual' && <span className="block">{t('schedules.manual')}</span>}
                      </span>
                      <StatusBadge run={run} />
                      <span className="min-w-0 flex-1 text-[var(--text-muted)]">
                        {selected.kind === 'command' && run.summary ? (
                          <details className="schedule-output">
                            <summary>
                              {run.reason ? reasonText(run.reason, t) : t('schedules.output')}
                            </summary>
                            <pre>{run.summary}</pre>
                          </details>
                        ) : (
                          // Dos líneas pueden dejar fuera lo que pedía el permiso: entero al pasar el ratón.
                          <span className="line-clamp-2" title={runText(run, t)}>{runText(run, t)}</span>
                        )}
                        <RunDetails run={run} engine={engine} canDeliver={can.schedule_delivery_v1 === true} onRun={(next) => replaceRun(next.id, next)} />
                      </span>
                      {run.session_id && (
                        <button type="button" onClick={() => onOpenSession(run.session_id as string, engine)} className="inline-flex shrink-0 items-center gap-1 text-xs text-[var(--accent)] hover:underline">
                          {t('schedules.openSession')} <ExternalLink size={11} aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {can.schedule_history_v1 && history?.runs && history.runs.length >= PAGE && history.cursor !== null && (
                <button type="button" className="btn btn-quiet btn-xs mt-2" onClick={() => void older(selected.id, history.cursor)}>{t('schedules.more')}</button>
              )}
            </section>
          )}
        </div>
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('schedules.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('schedules.deleteConfirm', { name: deleting?.name ?? '' })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = deleting
                setDeleting(null)
                if (target) void act(() => engineApi.scheduleDelete(target.id, engine), t('schedules.deleted'))
              }}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              {t('schedules.deleteAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
