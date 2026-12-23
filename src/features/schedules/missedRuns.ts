import { LOCAL_ENGINE } from '../../platform/environments'
import { engineApi, type ScheduledRun, type ScheduledTask } from '../../services/engine'

/** A run whose time went by while Rinari was not running, with what is known of its task. */
export interface MissedRun {
  run: Pick<ScheduledRun, 'id'> & Partial<ScheduledRun>
  task: Pick<ScheduledTask, 'name'> & Partial<ScheduledTask>
  /** The environment that missed it. */
  engine: string
}

/** Skipped for being late, not because there was nothing to do. The Engine may add a note after the code. */
export function wasMissed(run: { status: string; reason?: string | null } | null | undefined): boolean {
  return run?.status === 'skipped' && /^missed\b/.test(run.reason ?? '')
}

/** They come one after another as Rinari opens: told together, once. */
export const MISSED_TOGETHER_MS = 500
/** What was recorded before this window opened was the business of the one before it. */
const openedAt = () => performance.timeOrigin - 60_000

const told = new Set<string>()

/**
 * Collects the runs that were missed. The Engine records them as it starts,
 * before this window listens to it: besides the event, what each task says of
 * its last run is read once.
 */
export function collectMissedRuns(tell: (missed: MissedRun[]) => void) {
  const waiting = new Map<string, MissedRun>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const add = (missed: MissedRun) => {
    if (told.has(missed.run.id) || waiting.has(missed.run.id)) return
    waiting.set(missed.run.id, missed)
    timer ??= setTimeout(() => {
      const all = [...waiting.values()]
      for (const { run } of all) told.add(run.id)
      waiting.clear()
      timer = null
      tell(all)
    }, MISSED_TOGETHER_MS)
  }
  return {
    /** An event that names it: the time it was for is in its run. */
    async heard(runId: string, task: MissedRun['task'], engine: string): Promise<void> {
      const known = task.id ? await engineApi.scheduleGet(task.id, engine).catch(() => null) : null
      const run = known?.runs.find((item) => item.id === runId)
      add({ run: run ?? { id: runId }, task: known?.task ?? task, engine })
    },
    /** The ones this Engine recorded before anybody listened. */
    async read(): Promise<void> {
      const { tasks } = await engineApi.scheduleList(LOCAL_ENGINE)
      for (const task of tasks) {
        const run = task.last_run
        if (run && wasMissed(run) && (run.finished_at ?? 0) * 1000 >= openedAt()) add({ run, task, engine: LOCAL_ENGINE })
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
