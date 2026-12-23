import { engineApi } from '../../services/engine'

/**
 * Runs the owner was shown (`schedule.seen`). What an Engine could not hear (its
 * server was away) is kept and said again, so it is not told a second time.
 */
const KEY = 'rinari.schedules.seenOwed.v1'
const LIMIT = 200
const NOTHING_TO_HEAR = new Set(['NOT_FOUND', 'UNKNOWN_METHOD', 'UNKNOWN_COMMAND'])

type Owed = Array<[engine: string, runId: string]>

function owed(): Owed {
  try {
    const value = JSON.parse(window.localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

function keep(items: Owed): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(items.slice(-LIMIT)))
  } catch {
    // Storage disabled: what cannot be heard now is told again next time.
  }
}

const without = (engine: string, runId: string) => owed().filter(([from, run]) => from !== engine || run !== runId)

export function isSeenOwed(engine: string, runId: string): boolean {
  return owed().some(([from, run]) => from === engine && run === runId)
}

/** Whether its Engine heard it. */
export async function sayRunSeen(engine: string, runId: string): Promise<boolean> {
  keep([...without(engine, runId), [engine, runId]])
  try {
    await engineApi.scheduleSeen(runId, engine)
  } catch (error) {
    // One that is gone, or a Rinari that does not know of this, has nothing left to hear.
    if (!NOTHING_TO_HEAR.has((error as { code?: string } | null)?.code ?? '')) return false
  }
  keep(without(engine, runId))
  return true
}

/** What an environment is still owed, before asking it what nobody saw. */
export async function flushSeen(engine: string): Promise<void> {
  for (const [from, runId] of owed()) if (from === engine) await sayRunSeen(engine, runId)
}
