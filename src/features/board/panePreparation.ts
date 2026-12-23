import { create } from 'zustand'
import { LOCAL_ENGINE, homeOfSession } from '../../platform/environments'
import { commandMessage } from '../../services/engine'
import { useBoardStatusStore } from '../../stores/boardStatus'
import type { PrepareSessionResult } from '../engine/useSessionList'
import { focusedPane, visiblePanes } from './profilePanes'

/** Whether a conversation can be shown: its row, its session open and its history read. */
export type PaneAvailability =
  | { state: 'loading' }
  | { state: 'ready' }
  /** `offline`: the environment it lives in does not answer now; it is prepared when it comes back. */
  | { state: 'closed' | 'archived' | 'missing' | 'unavailable' | 'offline'; message: string }

type Prepare = (sessionId: string) => Promise<PrepareSessionResult>

/** What became of preparing each conversation, for its pane and for whoever counts the board. */
export const usePanePreparation = create<{ bySession: Record<string, PaneAvailability> }>(() => ({ bySession: {} }))

/** How many are prepared at once in each environment: none waits for another environment's. */
const AT_ONCE = 2
/** One that takes longer keeps loading, but gives its place to the next. */
export const SLOW_PREPARATION_MS = 4_000

const LOADING: PaneAvailability = { state: 'loading' }
const READY: PaneAvailability = { state: 'ready' }

/** Who shows each conversation now. One nobody shows any more is not prepared. */
const wanted = new Map<string, { by: number; prepare: Prepare }>()
const waiting = new Set<string>()
/** The run that answers for each one; one asked again answers with its new run. */
const running = new Map<string, { engine: string; holds: boolean }>()
/** Of this computer's Rinari: another one knows nothing of what the last had open. */
let generation = 0
let scheduled = false

function publish(sessionId: string, next: PaneAvailability | null): void {
  usePanePreparation.setState((state) => {
    if (state.bySession[sessionId] === (next ?? undefined)) return state
    const bySession = { ...state.bySession }
    if (next) bySession[sessionId] = next
    else delete bySession[sessionId]
    return { bySession }
  })
}

/**
 * Whose turn is first: the focused pane, then the ones waiting for you, the open
 * ones and the folded ones. One that is not on the board was opened beside a
 * chat: it is what is being looked at.
 */
function inOrder(sessionIds: Iterable<string>): string[] {
  const panes = visiblePanes()
  const focusedId = focusedPane()?.paneId
  const { byPane } = useBoardStatusStore.getState()
  const place = (sessionId: string): number => {
    const index = panes.findIndex((pane) => pane.sessionId === sessionId)
    const pane = panes[index]
    if (!pane || pane.paneId === focusedId) return -1
    const rank = byPane[pane.paneId]?.kind === 'needs_you' ? 0 : pane.collapsed ? 2 : 1
    return rank * panes.length + index
  }
  return [...sessionIds].map((id) => [place(id), id] as const).sort((a, b) => a[0] - b[0]).map(([, id]) => id)
}

/** After everything that asks at the same time has asked, so the order is by need and not by who mounted first. */
function schedule(): void {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    startNext()
  })
}

function startNext(): void {
  if (waiting.size === 0) return
  for (const sessionId of inOrder(waiting)) {
    const engine = homeOfSession(sessionId)
    const held = [...running.values()].filter((run) => run.holds && run.engine === engine).length
    if (held < AT_ONCE) start(sessionId, engine)
  }
}

function start(sessionId: string, engine: string): void {
  const want = wanted.get(sessionId)
  waiting.delete(sessionId)
  if (!want) return
  const run = { engine, holds: true }
  running.set(sessionId, run)
  const slow = setTimeout(() => {
    run.holds = false
    schedule()
  }, SLOW_PREPARATION_MS)
  void want.prepare(sessionId)
    .catch((error): PrepareSessionResult => ({ ok: false, reason: 'unavailable', message: commandMessage(error) }))
    .then((result) => {
      clearTimeout(slow)
      if (running.get(sessionId) !== run) return
      running.delete(sessionId)
      publish(sessionId, result.ok ? READY : { state: result.reason, message: result.message })
      schedule()
    })
}

/**
 * A conversation is on screen and has to be ready. What was already ready stays
 * so while it is checked again (coming back from Settings does not blank it).
 * `engineGeneration`, for one that lives here: which start of this computer's
 * Rinari it is. Another one starts over what lives here, and only that.
 * Returns how to stop: a removed pane does not start what it was waiting for.
 */
export function wantPrepared(sessionId: string, prepare: Prepare, engineGeneration?: number): () => void {
  if (engineGeneration !== undefined && engineGeneration !== generation) {
    generation = engineGeneration
    for (const [id, run] of [...running]) if (run.engine === LOCAL_ENGINE) running.delete(id)
    usePanePreparation.setState(({ bySession }) => ({
      bySession: Object.fromEntries(Object.entries(bySession).filter(([id]) => homeOfSession(id) !== LOCAL_ENGINE)),
    }))
  }
  wanted.set(sessionId, { by: (wanted.get(sessionId)?.by ?? 0) + 1, prepare })
  if (usePanePreparation.getState().bySession[sessionId]?.state !== 'ready') publish(sessionId, LOADING)
  if (!running.has(sessionId)) waiting.add(sessionId)
  schedule()
  return () => {
    const want = wanted.get(sessionId)
    if (want && want.by > 1) {
      wanted.set(sessionId, { ...want, by: want.by - 1 })
      return
    }
    wanted.delete(sessionId)
    waiting.delete(sessionId)
    running.delete(sessionId)
    if (usePanePreparation.getState().bySession[sessionId]?.state !== 'ready') publish(sessionId, null)
    schedule()
  }
}

/** «Reintentar», or what was read of it was lost: it starts over. */
export function prepareAgain(sessionId: string): void {
  if (!wanted.has(sessionId)) return
  running.delete(sessionId)
  publish(sessionId, LOADING)
  waiting.add(sessionId)
  schedule()
}

/** Only for tests. */
export function resetPanePreparationForTests(): void {
  wanted.clear()
  waiting.clear()
  running.clear()
  generation = 0
  usePanePreparation.setState({ bySession: {} })
}
