import { applyReadMarks } from '../notifications/readMarks'
import { useCallback, useEffect, useRef } from 'react'
import { useStore } from 'zustand'
import { toast } from 'sonner'
import { commandMessage, engineApi, isCommandError, onEngineEvent, type EngineEventMsg, type TurnContext } from '../../services/engine'
import { LOCAL_ENGINE, contextEngine, engineOfSession } from '../../platform/environments'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { turnIsActive } from '../activity/activityPresentation'
import { TRIGGERS_SESSION_REFRESH, engineEventAction, type TimelineAction } from '../activity/turnTimelineReducer'
import { useComposerStore } from '../../stores/composer'
import { translate } from '../../i18n'
import { useUIStore } from '../../stores/ui'
import { holdWhileAway } from '../../stores/presenceOutbox'
import { createRuntimeStore, type RuntimeStore } from './runtimeStore'
import { newestTurn, selectSessionTimelines } from './sessionSelectors'
import { useActivityDisclosure } from '../../stores/activityDisclosure'
import { applyChecklistEvent } from '../checklist/checklistStore'
import { applyGoalEvent } from '../goal/goalStore'
import { syncReasoningFromTurn } from '../../stores/sessionUi'
import { applyResumeEvent } from '../resume/resumeStore'
import { applyExternalBrowserEvent } from '../browser/externalBrowserStore'
import { applyTrustChangedEvent } from '../projects/trustWarning'
import { markRenamedFromEvent } from '../../stores/titleMotion'
import { onDirectoryEvent } from '../notifications/sessionDirectory'
import { onProfileEvent } from '../profiles/profileStore'
import { applyFollowupEvent } from '../followups/followupStore'
import { applyChildEvent } from '../children/childrenStore'
import type { AttachmentRef } from '../../types'

/**
 * Events that arrive many times a second while a turn streams. They are
 * applied in one batch per frame: one store update and one render for
 * everything that arrived since the last frame. Any other event (a turn that
 * ends, an approval, a question…) first applies what is queued and then
 * itself, so the order never changes.
 */
const BATCHED_EVENTS = new Set(['model.content.delta', 'model.tool_input', 'model.reasoning', 'tool.output.delta', 'usage.updated', 'agent.activity'])
/** A hidden window gets no frames: the batch is applied after this at most. */
const BATCH_MAX_WAIT_MS = 100

/** Trailing debounce for the secondary session-list fetch (§4.4). */
export const SESSION_REFRESH_DEBOUNCE_MS = 150
/** Upper bound: with several panes streaming a refresh still lands within this window. */
export const SESSION_REFRESH_MAX_WAIT_MS = 1000

/**
 * Engine-owned timeline state: live events, historical replay and snapshot
 * reconciliation. One listener, one store, one reducer. Consumers subscribe
 * to their own session through `sessionSelectors`; the legacy fields returned
 * here keep `EngineConsole`/tests working and re-render only their owner.
 */
export function useTurnRuntime(options: { onSessionsChanged: () => void }) {
  const storeRef = useRef<RuntimeStore | null>(null)
  if (storeRef.current === null) storeRef.current = createRuntimeStore()
  const store = storeRef.current

  const changedRef = useRef(options.onSessionsChanged)
  useEffect(() => {
    changedRef.current = options.onSessionsChanged
  })

  // Deltas de contenido, aprobaciones y preguntas entran de inmediato al
  // reducer; solo el fetch secundario de la lista de sesiones se agrupa.
  const refreshTimer = useRef<number | null>(null)
  const refreshDeadline = useRef<number | null>(null)
  const scheduleSessionsChanged = useCallback(() => {
    const now = Date.now()
    if (refreshDeadline.current === null) refreshDeadline.current = now + SESSION_REFRESH_MAX_WAIT_MS
    const delay = Math.max(0, Math.min(SESSION_REFRESH_DEBOUNCE_MS, refreshDeadline.current - now))
    if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current)
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = null
      refreshDeadline.current = null
      changedRef.current()
    }, delay)
  }, [])

  const queued = useRef<TimelineAction[]>([])
  const flushHandles = useRef<{ frame: number; timer: number } | null>(null)
  const flush = useCallback(() => {
    if (flushHandles.current) {
      cancelAnimationFrame(flushHandles.current.frame)
      window.clearTimeout(flushHandles.current.timer)
      flushHandles.current = null
    }
    if (!queued.current.length) return
    const actions = queued.current
    queued.current = []
    store.getState().dispatchMany(actions)
  }, [store])

  useEffect(() => {
    let unlisten: (() => void) | undefined
    let disposed = false
    void onEngineEvent((event: EngineEventMsg) => {
      const action = engineEventAction(event)
      if (action && BATCHED_EVENTS.has(event.event)) {
        queued.current.push(action)
        if (!flushHandles.current) flushHandles.current = { frame: requestAnimationFrame(flush), timer: window.setTimeout(flush, BATCH_MAX_WAIT_MS) }
      } else if (action) {
        queued.current.push(action)
        flush()
      }
      if (event.event === 'steer.returned') returnUnread(event.payload)
      onProfileEvent(event.event)
      onDirectoryEvent(event.event, event.payload)
      if (event.event === 'checklist.updated') applyChecklistEvent(event.payload)
      if (event.event === 'goal.updated') applyGoalEvent(event.payload)
      if (event.event === 'turn.started') syncReasoningFromTurn(event.payload)
      // El aviso de «Rinari retomó…» lo da el notificador, con las reglas de los demás (#24).
      if (event.event === 'session.resume.updated') applyResumeEvent(event.payload)
      if (event.event === 'browser.external.changed') applyExternalBrowserEvent(event.payload)
      if (event.event === 'project.trust.changed') applyTrustChangedEvent(event.payload, event.engine)
      applyFollowupEvent(event.event, event.payload)
      applyChildEvent(event.event, event.payload)
      if (event.event === 'session.renamed') markRenamedFromEvent(event.payload)
      // «No leído» del Engine, para todas las ventanas (E5).
      if (event.event === 'session.unread.changed') applyReadMarks(event.payload.items)
      if (TRIGGERS_SESSION_REFRESH.has(event.event)) scheduleSessionsChanged()
    }).then((stop) => {
      if (disposed) stop()
      else unlisten = stop
    })
    return () => {
      disposed = true
      unlisten?.()
      flush()
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current)
      refreshTimer.current = null
      refreshDeadline.current = null
    }
  }, [store, scheduleSessionsChanged, flush])

  // Own actions go after the events already received.
  const dispatch = useCallback((action: TimelineAction) => {
    flush()
    store.getState().dispatch(action)
  }, [store, flush])

  /**
   * El estado vivo de un entorno: sus turnos en curso y las aprobaciones que
   * ya esperaban al dueño (plan «Entornos», sección 9: cuentan como «te
   * espera» aunque se pidieran antes de conectar).
   */
  const restoreSnapshot = useCallback(async (engine?: string): Promise<void> => {
    try {
      const result = await engineApi.snapshot(engine)
      flush()
      store.getState().dispatch({ type: 'snapshot/restored', snapshot: result.snapshot, now: Date.now() })
    } catch {
      // Recovery metadata is best-effort; authoritative live events continue.
    }
    try {
      const asked = Date.now()
      // El entorno al que se le pregunta, antes de esperar: el de contexto puede cambiar mientras tanto.
      const target = engine ?? contextEngine()
      const known = store.getState().approvals.filter((item) => item.session_id && (engineOfSession(item.session_id) ?? LOCAL_ENGINE) === target)
      const result = await engineApi.approvalList(engine)
      const approvals = Array.isArray(result.approvals) ? result.approvals : []
      flush()
      store.getState().dispatch({ type: 'approvals/restored', approvals })
      // Un «te necesita» de la campana cuyo permiso ya no espera (el Engine se
      // reinició mientras tanto) deja de contar.
      const pending = approvals.map((item) => item.approval_id).filter((id): id is string => typeof id === 'string')
      useNotificationCenter.getState().settleWaiting(target, pending, asked)
      // Nor does one of a conversation: it was answered in another window, or
      // whoever asked ended. Its history says which, and goes first.
      const gone = Array.isArray(result.approvals) ? known.filter((item) => !pending.includes(item.approval_id)) : []
      for (const sessionId of new Set(gone.map((item) => item.session_id as string))) {
        const { turns } = await engineApi.sessionTimeline(sessionId)
        flush()
        store.getState().dispatch({ type: 'timeline/loaded', sessionId, turns })
        store.getState().dispatch({ type: 'approvals/gone', approvalIds: gone.filter((item) => item.session_id === sessionId).map((item) => item.approval_id) })
      }
    } catch {
      // An Engine without approval.list still shows them when the turn is opened.
    }
  }, [store])

  /**
   * Un entorno con un proceso o una conexión nueva: lo que se sabía de sus
   * conversaciones ya no describe nada vivo. Las de los demás entornos siguen.
   */
  const resetForEngine = useCallback((engine: string) => {
    const owned = (sessionId: string) => (engineOfSession(sessionId) ?? LOCAL_ENGINE) === engine
    if (engine === LOCAL_ENGINE) useActivityDisclosure.getState().reset()
    // What the old process sent and is still queued describes nothing alive.
    queued.current = queued.current.filter((action) => action.type !== 'engine/event' || (action.event.engine ?? LOCAL_ENGINE) !== engine)
    store.getState().resetSessions(owned)
  }, [store])

  /** Nuevo proceso del Engine de este equipo. */
  const resetForNewEngine = useCallback(() => resetForEngine(LOCAL_ENGINE), [resetForEngine])

  const cancelTurn = useCallback(async (sessionId: string): Promise<void> => {
    if (!sessionId) return
    // The one going on now. If it ends before the request gets there, the next
    // one of the queue is not the one that was stopped.
    flush()
    const turnId = newestTurn(selectSessionTimelines(store.getState(), sessionId), (turn) => turnIsActive(turn.status))?.turnId
    if (turnId) dispatch({ type: 'turn/cancelling', turnId })
    const engine = engineOfSession(sessionId) ?? undefined
    window.setTimeout(() => void restoreSnapshot(engine), 2000)
    window.setTimeout(() => {
      const state = store.getState()
      if (turnId ? turnIsActive(state.timelines[turnId]?.status) : state.busySessions.has(sessionId)) {
        toast.warning(translate(useUIStore.getState().lang, 'engine.cancelUnconfirmed'))
        void restoreSnapshot(engine)
      }
    }, 5000)
    try {
      await engineApi.cancelTurn(sessionId, turnId)
    } catch (error) {
      if (isCommandError(error) && error.code === 'NO_ACTIVE_TURN') {
        try {
          const result = await engineApi.sessionTimeline(sessionId)
          dispatch({ type: 'timeline/loaded', sessionId, turns: result.turns })
          await restoreSnapshot(engine)
          return
        } catch (recoveryError) {
          toast.error(commandMessage(recoveryError))
          return
        }
      }
      toast.error(commandMessage(error))
      if (turnId) dispatch({ type: 'turn/uncancelled', turnId })
      void restoreSnapshot(engine)
    }
  }, [restoreSnapshot, store, dispatch, flush])

  /**
   * Mensaje para el turno en curso. El Engine lo lee tras el paso actual;
   * si el turno ya terminó, lo trata como mensaje normal.
   */
  const steerTurn = useCallback(async (sessionId: string, message: string, attachments: AttachmentRef[] = [], now = false, context?: TurnContext): Promise<boolean> => {
    const held = holdWhileAway(sessionId, message, attachments.length)
    if (held) return held === 'held'
    try {
      const result = now
        ? await engineApi.turnSteerNow(sessionId, message, attachments, context)
        : await engineApi.turnSteer(sessionId, message, attachments, context)
      if (result.delivery === 'steer') {
        dispatch({
          type: 'steer/sent',
          sessionId,
          turnId: result.turn_id,
          steerId: result.steer_id,
          content: message,
          now: Date.now(),
          ...(now ? { interrupted: true } : {}),
        })
      }
      return true
    } catch (error) {
      toast.error(commandMessage(error))
      return false
    }
  }, [dispatch])

  /** Tab mientras trabaja: espera a que termine el turno (cola del Engine). */
  const queueMessage = useCallback(async (sessionId: string, message: string, attachments: AttachmentRef[] = []): Promise<boolean> => {
    const held = holdWhileAway(sessionId, message, attachments.length)
    if (held) return held === 'held'
    try {
      await engineApi.queueAdd(sessionId, message, attachments)
      toast(translate(useUIStore.getState().lang, 'steer.queued'))
      return true
    } catch (error) {
      toast.error(commandMessage(error))
      return false
    }
  }, [])

  const resolveApproval = useCallback(async (approvalId: string, decision: string): Promise<void> => {
    dispatch({ type: 'approval/resolving', approvalId })
    const sessionId = store.getState().approvals.find((item) => item.approval_id === approvalId)?.session_id
    try {
      const result = await engineApi.resolveApproval(approvalId, decision)
      if (result.status === 'resolved') return
      await restoreSnapshot((sessionId && engineOfSession(sessionId)) || undefined)
    } catch (error) {
      toast.error(commandMessage(error))
      // Nobody waits for it there any more: what became of it is read first,
      // so it does not go back to asking for an answer nobody will take.
      if (isCommandError(error) && error.code === 'APPROVAL_NOT_FOUND') await restoreSnapshot((sessionId && engineOfSession(sessionId)) || undefined)
    }
    dispatch({ type: 'approval/pending', approvalId })
  }, [restoreSnapshot, store, dispatch])

  // Legacy projection for consumers that still read the whole state (tests,
  // EngineConsole). New code subscribes per session via sessionSelectors.
  const busySessions = useStore(store, (state) => state.busySessions)
  const approvals = useStore(store, (state) => state.approvals)

  return {
    store,
    busySessions,
    approvals,
    dispatch,
    restoreSnapshot,
    resetForNewEngine,
    resetForEngine,
    cancelTurn,
    resolveApproval,
    steerTurn,
    queueMessage,
  }
}

/**
 * Lo que un turno detenido o fallido no llegó a leer vuelve al borrador de su
 * sesión, delante de lo que haya escrito, para que no se pierda ni arranque
 * trabajo que acabas de detener.
 */
function returnUnread(payload: Record<string, unknown>): void {
  const sessionId = typeof payload.session_id === 'string' ? payload.session_id : ''
  const messages = Array.isArray(payload.messages) ? payload.messages.filter((item): item is string => typeof item === 'string') : []
  if (!sessionId || messages.length === 0) return
  const composer = useComposerStore.getState()
  const current = composer.getDraft(sessionId).text
  composer.setTextFor(sessionId, [...messages, current].filter((part) => part.trim()).join('\n\n'))
  toast(translate(useUIStore.getState().lang, 'steer.returned'))
}

export type TurnRuntime = ReturnType<typeof useTurnRuntime>
