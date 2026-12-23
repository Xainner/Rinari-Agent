import { useStore } from 'zustand'
import type { ChatMessage, PendingApproval, TurnStopReason } from '../../types'
import type { ModelSummary, SessionSummary } from '../../services/engine'
import { unreadResults, type SessionAttention } from '../../stores/boardAttention'
import type { ReadMarks } from '../../stores/sessionReads'
import type { TurnTimeline, TurnTimelineState } from '../activity/types'
import type { PaneAvailability } from '../board/panePreparation'
import type { SessionConnection } from './findSession'
import type { RuntimeStore } from './runtimeStore'
import type { HistoryPhase } from './useSessionList'

/**
 * Selectores por sesión sobre la proyección del runtime.
 *
 * Cada selector devuelve la **misma referencia** mientras los datos de esa
 * sesión no cambien, aunque el reducer haya producido un objeto de estado nuevo
 * por un delta de otra sesión. Así un panel del board o la vista Normal no se
 * repinta por tokens ajenos.
 */

export const EMPTY_MESSAGES: readonly ChatMessage[] = Object.freeze([]) as readonly ChatMessage[]
export const EMPTY_TIMELINES: Readonly<Record<string, TurnTimeline>> = Object.freeze({})
export const EMPTY_APPROVALS: readonly PendingApproval[] = Object.freeze([]) as readonly PendingApproval[]

type TimelineSource = Pick<TurnTimelineState, 'timelines'>
type Turns = Record<string, TurnTimeline>

const grouped = new WeakMap<Turns, ReadonlyMap<string, Turns>>()
let newest = { source: {} as Turns, size: 0, groups: new Map<string, Turns>() }

/**
 * The turns of the runtime by conversation. They are grouped once per change,
 * and only the conversations that changed get a new group: the others keep
 * theirs, so a word of one of them gives the rest nothing to work out.
 */
export function turnsBySession(source: Turns): ReadonlyMap<string, Turns> {
  const known = grouped.get(source)
  if (known) return known
  const before = newest
  const groups = new Map(before.groups)
  const changed = new Set<string>()
  const own = (sessionId: string): Turns => {
    if (!changed.has(sessionId)) {
      changed.add(sessionId)
      groups.set(sessionId, { ...groups.get(sessionId) })
    }
    return groups.get(sessionId) as Turns
  }
  const drop = ({ sessionId, turnId }: TurnTimeline) => { delete own(sessionId)[turnId] }
  let size = 0
  let kept = 0
  for (const turnId in source) {
    const turn = source[turnId]
    const previous = before.source[turnId]
    size += 1
    if (previous) kept += 1
    if (turn === previous) continue
    if (previous && previous.sessionId !== turn.sessionId) drop(previous)
    own(turn.sessionId)[turnId] = turn
  }
  if (kept < before.size) for (const turnId in before.source) if (!(turnId in source)) drop(before.source[turnId])
  for (const sessionId of changed) if (Object.keys(groups.get(sessionId) as Turns).length === 0) groups.delete(sessionId)
  grouped.set(source, groups)
  newest = { source, size, groups }
  return groups
}

/** Timelines de una sesión, como mapa por `turnId`; referencia estable entre deltas ajenos. */
export function selectSessionTimelines(state: TimelineSource, sessionId: string): Turns {
  return turnsBySession(state.timelines).get(sessionId) ?? (EMPTY_TIMELINES as Turns)
}

export function selectThread(state: Pick<TurnTimelineState, 'threads'>, sessionId: string): ChatMessage[] {
  if (!sessionId) return EMPTY_MESSAGES as ChatMessage[]
  return state.threads[sessionId] ?? (EMPTY_MESSAGES as ChatMessage[])
}

export function selectBusy(state: Pick<TurnTimelineState, 'busySessions'>, sessionId: string): boolean {
  return sessionId !== '' && state.busySessions.has(sessionId)
}

const approvalCache = new Map<string, { source: PendingApproval[]; result: PendingApproval[] }>()

export function selectSessionApprovals(
  state: Pick<TurnTimelineState, 'approvals'>,
  sessionId: string,
): PendingApproval[] {
  if (!sessionId) return EMPTY_APPROVALS as PendingApproval[]
  const cached = approvalCache.get(sessionId)
  if (cached && cached.source === state.approvals) return cached.result
  const filtered = state.approvals.filter((item) => item.session_id === sessionId)
  const result =
    cached && cached.result.length === filtered.length && cached.result.every((item, index) => item === filtered[index])
      ? cached.result
      : filtered.length === 0
        ? (EMPTY_APPROVALS as PendingApproval[])
        : filtered
  approvalCache.set(sessionId, { source: state.approvals, result })
  return result
}

/** ¿La sesión tiene algo que mostrar (mensajes o turnos)? Booleano estable. */
export function selectHasContent(state: TurnTimelineState, sessionId: string): boolean {
  if (!sessionId) return false
  return (state.threads[sessionId]?.length ?? 0) > 0 || turnsBySession(state.timelines).has(sessionId)
}

/**
 * El último de estos turnos, entre los que `accept` admite. Prefiere
 * `turnIndex` autoritativo; sin él usa `startedAt` con desempate estable por id.
 * Los ids opacos no se comparan como cronología.
 */
export function newestTurn(turns: Readonly<Turns>, accept: (turn: TurnTimeline) => boolean = () => true): TurnTimeline | null {
  let latest: TurnTimeline | null = null
  for (const turnId in turns) {
    const turn = turns[turnId]
    if (accept(turn) && (latest === null || compareTurns(turn, latest) > 0)) latest = turn
  }
  return latest
}

/** Último turno de una sesión. */
export function selectLatestTurn(state: TimelineSource, sessionId: string): TurnTimeline | null {
  return newestTurn(selectSessionTimelines(state, sessionId))
}

function compareTurns(a: TurnTimeline, b: TurnTimeline): number {
  if (typeof a.turnIndex === 'number' && typeof b.turnIndex === 'number' && a.turnIndex !== b.turnIndex) {
    return a.turnIndex - b.turnIndex
  }
  if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt
  return a.turnId < b.turnId ? -1 : a.turnId > b.turnId ? 1 : 0
}

/**
 * Modelo efectivo de una sesión: el fijado en su registro. Sin coincidencia en
 * el catálogo devuelve `null`; nunca el default global, que es otra decisión.
 */
export function selectSessionModel(
  models: readonly ModelSummary[],
  record: SessionSummary | null | undefined,
): ModelSummary | null {
  if (!record?.model_id) return null
  return models.find((model) => model.id === record.model_id) ?? null
}

// -- hooks --------------------------------------------------------------------

export function useSessionThread(store: RuntimeStore, sessionId: string): ChatMessage[] {
  return useStore(store, (state) => selectThread(state, sessionId))
}

export function useSessionTimelines(store: RuntimeStore, sessionId: string): Record<string, TurnTimeline> {
  return useStore(store, (state) => selectSessionTimelines(state, sessionId))
}

export function useSessionBusy(store: RuntimeStore, sessionId: string): boolean {
  return useStore(store, (state) => selectBusy(state, sessionId))
}

export function useSessionApprovals(store: RuntimeStore, sessionId: string): PendingApproval[] {
  return useStore(store, (state) => selectSessionApprovals(state, sessionId))
}

export function useSessionHasContent(store: RuntimeStore, sessionId: string): boolean {
  return useStore(store, (state) => selectHasContent(state, sessionId))
}

export function useBusySessions(store: RuntimeStore): Set<string> {
  return useStore(store, (state) => state.busySessions)
}

export function useAllApprovals(store: RuntimeStore): PendingApproval[] {
  return useStore(store, (state) => state.approvals)
}

// -- estado derivado por sesión/panel (§8.5) ------------------------------------

export type TerminalOutcome = 'completed' | 'failed' | 'cancelled' | 'stopped'
export type PaneStatusKind =
  | 'loading' | 'unavailable' | 'offline' | 'unconfirmed' | 'needs_you' | 'working' | 'cancelling'
  | 'done' | 'failed' | 'cancelled' | 'stopped' | 'idle'
/** Whether what is known of a conversation is all there is to know now. */
export type PaneAvailabilityState = 'loading' | 'ready' | 'disconnected' | 'error'

/**
 * Proyección compacta de una sesión para header, tira, toolbar, sidebar y
 * avisos. Separa actividad actual, último resultado, lectura y disponibilidad:
 * un panel puede trabajar en T2 y conservar T1 sin leer. No incluye texto del
 * modelo: una palabra nueva no repinta badges ni dispara persistencia.
 */
export interface PaneStatus {
  kind: PaneStatusKind
  sessionId: string
  /** Turno que determina la actividad actual (activo o último terminal). */
  turnId: string | null
  latestTerminalTurnId: string | null
  latestOutcome: TerminalOutcome | null
  unread: boolean
  /** `null`: something is unread and this window does not know how much. */
  unreadResultCount: number | null
  /** The ones waiting for an answer: one being answered no longer does. */
  pendingApprovals: number
  /** `null`: nobody has said yet (never «none»). */
  pendingQuestions: number | null
  /** Messages waiting for its turn to end; `null`, not known. */
  queued: number | null
  startedAt?: number
  completedAt?: number
  error?: string
  stopReason?: TurnStopReason
  availability: PaneAvailabilityState
}

const ACTIVE_STATUSES = new Set(['running', 'approval', 'cancelling'])
const TERMINAL_OUTCOMES: Record<string, TerminalOutcome> = {
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
  stopped: 'stopped',
}

export function terminalOutcomeOf(turn: Pick<TurnTimeline, 'status'>): TerminalOutcome | null {
  return TERMINAL_OUTCOMES[turn.status] ?? null
}

const isTerminal = (turn: TurnTimeline) => terminalOutcomeOf(turn) !== null
/** Confirmed to be going on: running, waiting for a permission or being cancelled. */
const isLive = (turn: TurnTimeline) => ACTIVE_STATUSES.has(turn.status)

const withLiveTurn = new WeakMap<Turns, boolean>()

/** The conversations with a turn going on, always in the same order. */
export function selectLiveSessions(state: TimelineSource): string[] {
  const live: string[] = []
  for (const [sessionId, turns] of turnsBySession(state.timelines)) {
    let going = withLiveTurn.get(turns)
    if (going === undefined) withLiveTurn.set(turns, going = Object.values(turns).some(isLive))
    if (going) live.push(sessionId)
  }
  return live.sort()
}

/** Texto final del modelo para un turno: el item `final`, o nada. */
export function selectTurnFinalText(timeline: TurnTimeline | null | undefined): string | null {
  if (!timeline) return null
  for (let index = timeline.items.length - 1; index >= 0; index -= 1) {
    const item = timeline.items[index]
    if (item.type === 'model' && item.outputKind === 'final' && item.content) return item.content
  }
  return null
}

/**
 * What is known of a conversation. Whoever shows or counts it (its pane, open
 * or folded, the bar, the bell, the shortcuts) says the same because it is read
 * from here: the open pane with its own subscriptions, the rest in
 * `BoardActivityController`.
 */
export interface PaneFacts {
  sessionId: string
  /** Its row in the lists: what its Engine said the last time it was asked. */
  row: SessionSummary | undefined
  /** Only its own turns. */
  timelines: Record<string, TurnTimeline>
  approvals: readonly PendingApproval[]
  /** `null`: nobody has answered yet. */
  questions: readonly unknown[] | null
  receipts: SessionAttention | undefined
  marks: ReadMarks | undefined
  queued: number | null
  connection: SessionConnection
  prepared: PaneAvailability | undefined
  /** Without one it has not been read, as the conversation itself shows it. */
  historyPhase: HistoryPhase | undefined
}

/** Preparing it failed: it is closed, archived, deleted or did not open. */
const notPrepared = ({ prepared }: PaneFacts) => prepared !== undefined && prepared.state !== 'ready' && prepared.state !== 'loading'

function availabilityOf(facts: PaneFacts): PaneAvailabilityState {
  if (facts.connection !== 'online') return 'disconnected'
  if (notPrepared(facts) || facts.historyPhase === 'error') return 'error'
  return facts.prepared?.state === 'ready' && facts.historyPhase === 'loaded' ? 'ready' : 'loading'
}

/**
 * Deriva el estado con la precedencia de §8.5. Función pura; la estabilidad
 * de referencia la aporta quien la guarda (`samePaneStatus`).
 *
 * What is known of its turns is said even while the rest is being read; what is
 * not known is never said to be «no activity». Without its Engine a live turn
 * is not confirmed: it neither works nor failed.
 */
export function derivePaneStatus(facts: PaneFacts): PaneStatus {
  const active = newestTurn(facts.timelines, isLive)
  const terminal = newestTurn(facts.timelines, isTerminal)
  const latestOutcome = terminal ? terminalOutcomeOf(terminal) : null
  const { unread, count } = unreadResults(facts.receipts, facts.marks)
  const pendingApprovals = facts.approvals.filter((item) => item.status !== 'resolving').length
  const pendingQuestions = facts.questions?.length ?? facts.row?.waiting?.questions ?? null
  const availability = availabilityOf(facts)
  const base = {
    sessionId: facts.sessionId,
    latestTerminalTurnId: terminal?.turnId ?? null,
    latestOutcome,
    unread,
    unreadResultCount: count,
    pendingApprovals,
    pendingQuestions,
    queued: facts.queued,
    availability,
  }
  if (availability === 'disconnected') {
    return { ...base, kind: active ? 'unconfirmed' : facts.connection === 'offline' ? 'offline' : 'loading', turnId: active?.turnId ?? terminal?.turnId ?? null }
  }
  if (active?.status === 'cancelling') {
    return { ...base, kind: 'cancelling', turnId: active.turnId, startedAt: active.startedAt }
  }
  // A turn stopped at a request nobody here knows still waits; one whose only
  // request is being answered goes on.
  if (pendingApprovals + (pendingQuestions ?? 0) > 0 || (active?.status === 'approval' && facts.approvals.length === 0)) {
    return { ...base, kind: 'needs_you', turnId: active?.turnId ?? null, startedAt: active?.startedAt }
  }
  if (active) {
    return { ...base, kind: 'working', turnId: active.turnId, startedAt: active.startedAt }
  }
  if (notPrepared(facts)) {
    return { ...base, kind: 'unavailable', turnId: terminal?.turnId ?? null }
  }
  if (terminal && latestOutcome) {
    const kind: PaneStatusKind = latestOutcome === 'completed' ? 'done' : latestOutcome
    return {
      ...base,
      kind,
      turnId: terminal.turnId,
      startedAt: terminal.startedAt || undefined,
      completedAt: terminal.completedAt,
      error: latestOutcome === 'failed' ? terminal.error : undefined,
      stopReason: latestOutcome === 'stopped' ? terminal.stopReason : undefined,
    }
  }
  return { ...base, kind: availability === 'ready' ? 'idle' : availability === 'error' ? 'unavailable' : 'loading', turnId: null }
}

/** The same facts say the same, without working it out again. */
export function samePaneFacts(a: PaneFacts | undefined, b: PaneFacts): boolean {
  return a !== undefined && (Object.keys(b) as Array<keyof PaneFacts>).every((key) => Object.is(a[key], b[key]))
}

export function samePaneStatus(a: PaneStatus | null, b: PaneStatus): boolean {
  if (a === null) return false
  return (
    a.kind === b.kind && a.sessionId === b.sessionId && a.turnId === b.turnId &&
    a.latestTerminalTurnId === b.latestTerminalTurnId && a.latestOutcome === b.latestOutcome &&
    a.unread === b.unread && a.unreadResultCount === b.unreadResultCount &&
    a.pendingApprovals === b.pendingApprovals && a.pendingQuestions === b.pendingQuestions && a.queued === b.queued &&
    a.startedAt === b.startedAt && a.completedAt === b.completedAt &&
    a.error === b.error && a.availability === b.availability &&
    a.stopReason?.code === b.stopReason?.code && a.stopReason?.message === b.stopReason?.message
  )
}
