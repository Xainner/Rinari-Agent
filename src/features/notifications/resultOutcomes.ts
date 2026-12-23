import { create } from 'zustand'
import { engineApi, isCommandError } from '../../services/engine'
import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'
import { environmentOf } from '../../stores/environments'
import type { TerminalOutcome } from '../../stores/boardAttention'

/**
 * How a result this window did not see end (in another environment, or with
 * the app closed) ended. Its Engine says it is unread and up to which `seq`,
 * not whether it failed: it is asked for that one event, once per result.
 * Until it answers, the result is only «unread», neither finished nor failed.
 */
export interface ResultOutcome {
  /** The result it speaks of: a newer one is another question. */
  seq: number
  outcome: TerminalOutcome
}

const OUTCOME_OF: Record<string, TerminalOutcome> = {
  'turn.completed': 'completed',
  'turn.failed': 'failed',
  'turn.cancelled': 'cancelled',
  'turn.stopped': 'stopped',
}

/** A question that failed is asked again no more often than this. */
export const OUTCOME_RETRY_MS = 60_000
/** Answers that arrive together are published together: one render for all. */
export const OUTCOME_PUBLISH_MS = 100

export const useResultOutcomes = create<{ bySession: Record<string, ResultOutcome> }>(() => ({ bySession: {} }))

const asked = new Map<string, { seq: number; retryAt: number }>()
/** One question at a time per environment: a long list does not delay what the owner does. */
const lines = new Map<string, Promise<void>>()
let arrived: Record<string, ResultOutcome> = {}
let publishing: ReturnType<typeof setTimeout> | null = null

function publish(sessionId: string, known: ResultOutcome): void {
  arrived[sessionId] = known
  publishing ??= setTimeout(() => {
    const next = arrived
    arrived = {}
    publishing = null
    useResultOutcomes.setState((state) => ({ bySession: { ...state.bySession, ...next } }))
  }, OUTCOME_PUBLISH_MS)
}

async function ask(sessionId: string, seq: number): Promise<void> {
  try {
    const { events } = await engineApi.sessionEvents(sessionId, seq - 1, 1)
    const event = events[0]
    const outcome = event?.seq === seq ? OUTCOME_OF[event.type] : undefined
    if (outcome) publish(sessionId, { seq, outcome })
  } catch (error) {
    // A conversation that is gone has no answer; anything else may have one later.
    if (isCommandError(error) && (error.code === 'NOT_FOUND' || error.code === 'SESSION_NOT_FOUND')) return
    asked.set(sessionId, { seq, retryAt: Date.now() + OUTCOME_RETRY_MS })
  }
}

/** Asks how the result at `seq` ended, if it was not asked yet and its environment is online. */
export function askResultOutcome(sessionId: string, seq: number): void {
  const before = asked.get(sessionId)
  if (before && before.seq === seq && Date.now() < before.retryAt) return
  const engine = engineOfSession(sessionId) ?? LOCAL_ENGINE
  const state = environmentOf(engine)?.state
  if (state !== 'ready' && state !== 'degraded') return
  asked.set(sessionId, { seq, retryAt: Number.POSITIVE_INFINITY })
  lines.set(engine, (lines.get(engine) ?? Promise.resolve()).then(() => ask(sessionId, seq)))
}

/** Solo pruebas. */
export function resetResultOutcomesForTests(): void {
  asked.clear()
  lines.clear()
  arrived = {}
  if (publishing !== null) clearTimeout(publishing)
  publishing = null
  useResultOutcomes.setState({ bySession: {} })
}
