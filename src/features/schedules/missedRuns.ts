import { LOCAL_ENGINE } from '../../platform/environments'
import { engineApi, type ScheduledRun, type ScheduledTask } from '../../services/engine'
import { isSeenOwed } from './seenRuns'

/** A run nobody was told of as it ended, with what is known of its task. */
export interface MissedRun {
  run: Pick<ScheduledRun, 'id'> & Partial<ScheduledRun>
  task: Pick<ScheduledTask, 'name'> & Partial<ScheduledTask>
  /** The environment that has it. */
  engine: string
}

/** Skipped for being late, not because there was nothing to do. The Engine may add a note after the code. */
export function wasMissed(run: { status?: string; reason?: string | null } | null | undefined): boolean {
  return run?.status === 'skipped' && /^missed\b/.test(run.reason ?? '')
}

/** Two environments may use the same run id. This computer keeps the plain one. */
export function runEntryId(engine: string, runId: unknown): string {
  return engine === LOCAL_ENGINE ? `run:${runId}` : `run:${engine}:${runId}`
}

/** They come one after another as Rinari opens: told together, once. */
export const MISSED_TOGETHER_MS = 500
/** What was recorded before this window opened was the business of the one before it. */
const openedAt = () => performance.timeOrigin - 60_000

const told = new Set<string>()

/** Pages of 200 looked through for an old run: a task keeps about that many, and what nobody saw. */
const OLDER_PAGES = 5

/**
 * A task and its runs, going further back until `enough` of them are there:
 * `schedule.get` only answers the last 20, and what nobody saw may be older.
 * Null when the task could not be read.
 */
export async function taskRuns(taskId: string, engine: string, enough: (runs: ScheduledRun[]) => boolean) {
  const known = await engineApi.scheduleGet(taskId, engine).catch(() => null)
  if (!known) return null
  const runs = [...known.runs]
  const ids = new Set(runs.map((run) => run.id))
  let cursor: string | undefined
  for (let page = 0; page < OLDER_PAGES && !enough(runs); page += 1) {
    const older = await engineApi.scheduleRuns(taskId, 200, engine, cursor).catch(() => null)
    if (!older) break
    for (const run of older.runs) if (!ids.has(run.id)) { ids.add(run.id); runs.push(run) }
    if (!older.next_cursor) break
    cursor = older.next_cursor
  }
  return { task: known.task, runs }
}

/**
 * Collects the runs to tell of late. The Engine records them before this window
 * listens to it (at start, or while a server was away): besides the event, what
 * it kept is read.
 */
export function collectMissedRuns(tell: (missed: MissedRun[]) => void) {
  const waiting = new Map<string, MissedRun>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const add = (missed: MissedRun) => {
    const key = `${missed.engine}:${missed.run.id}`
    if (told.has(key) || waiting.has(key)) return
    waiting.set(key, missed)
    timer ??= setTimeout(() => {
      const all = [...waiting.values()]
      for (const each of waiting.keys()) told.add(each)
      waiting.clear()
      timer = null
      tell(all)
    }, MISSED_TOGETHER_MS)
  }
  return {
    /** One told as it happened: reading what is unseen does not tell it again. */
    mark(engine: string, runId: unknown): void {
      told.add(`${engine}:${runId}`)
    },
    /** An event that names it: the time it was for is in its run. */
    async heard(runId: string, task: MissedRun['task'], engine: string, said: Partial<ScheduledRun> = {}): Promise<void> {
      const known = task.id ? await engineApi.scheduleGet(task.id, engine).catch(() => null) : null
      const run = known?.runs.find((item) => item.id === runId)
      add({ run: run ?? { ...said, id: runId }, task: known?.task ?? task, engine })
    },
    /** A Rinari without `schedule_history_v1`: the last run of each task of this computer. */
    async read(): Promise<void> {
      const { tasks } = await engineApi.scheduleList(LOCAL_ENGINE)
      for (const task of tasks) {
        const run = task.last_run
        if (run && wasMissed(run) && (run.finished_at ?? 0) * 1000 >= openedAt()) add({ run, task, engine: LOCAL_ENGINE })
      }
    },
    /** What an environment says nobody was shown yet. */
    async readUnseen(engine: string): Promise<void> {
      const { tasks } = await engineApi.scheduleList(engine)
      for (const task of tasks) {
        if (!task.unseen_problems && !task.last_run?.unseen && !task.last_result_run?.unseen) continue
        const problems = task.unseen_problems ?? 0
        const known = await taskRuns(task.id, engine, (runs) => runs.filter((run) => run.unseen && run.problem).length >= problems)
        for (const run of known?.runs ?? [task.last_run, task.last_result_run]) {
          if (run?.unseen && !isSeenOwed(engine, run.id)) add({ run, task, engine })
        }
      }
    },
    stop(): void {
      if (timer) clearTimeout(timer)
    },
  }
}

/** Tests only. */
export function resetMissedRunsForTests(): void {
  told.clear()
}
