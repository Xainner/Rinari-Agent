import { LOCAL_ENGINE } from '../../platform/environments'
import { engineApi, type ScheduledRun, type ScheduledTask } from '../../services/engine'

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
        const known = await engineApi.scheduleGet(task.id, engine).catch(() => null)
        for (const run of known?.runs ?? [task.last_run, task.last_result_run]) {
          if (run?.unseen) add({ run, task, engine })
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
