import { rememberReadMarks } from '../notifications/readMarks'
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from 'react'
import { useBranchNoticeStore } from '../../stores/branchNotice'
import { toast } from 'sonner'
import {
  commandMessage,
  engineApi,
  type SessionDeleteResult,
  type SessionSummary,
  type TrustState,
  type BranchChange,
} from '../../services/engine'
import { translate } from '../../i18n'
import type { Language } from '../../types'
import { warnUntrustedOnce } from '../projects/trustWarning'
import { useUIStore } from '../../stores/ui'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useActivityDisclosure } from '../../stores/activityDisclosure'
import { revealSessionProject } from '../projects/revealSessionProject'
import { useConversationDraftStore } from '../../stores/conversationDraft'
import { isAgencySession, useAgencyStore } from '../../stores/agency'
import { historyToMessages } from './history'
import type { TimelineAction } from '../activity/turnTimelineReducer'
import { isPresenceSession, isSessionHidden, partitionSessions } from './sessionVisibility'
import { usePresenceStore } from '../../stores/presence'
import { useTitleMotionStore } from '../../stores/titleMotion'
import { useEnvironments } from '../../stores/environments'
import { useProfileStore } from '../profiles/profileStore'
import { LOCAL_ENGINE, engineOfSession, homeOfSession } from '../../platform/environments'
import { knownCapabilities } from './capabilities'
import { findSession } from './findSession'

/** The title each conversation was last renamed to by the Engine (`session.renamed`). */
const renamedTitles = new Map<string, string>()
useTitleMotionStore.subscribe((state) => {
  for (const [id, entry] of Object.entries(state.renamed)) renamedTitles.set(id, entry.title)
})

/**
 * A row as fresh as the renames already heard: a listing or a create reply
 * taken before the automatic title still says «New conversation», and the bell
 * and the sidebar kept that name (owner's demo, 2026-11-02).
 */
export function withKnownTitle(row: SessionSummary): SessionSummary {
  const renamed = renamedTitles.get(row.id)
  if (!renamed || row.title === renamed) return row
  const untitled = !row.title || row.title === translate('es', 'sidebar.newChat') || row.title === translate('en', 'sidebar.newChat')
  return untitled ? { ...row, title: renamed } : row
}

/**
 * The Engine lists 50 sessions unless asked for more, and the sidebar only
 * showed those: older chats vanished from it. Its ceiling is 500.
 */

/** Mensajes por página de historial (#70). */
const HISTORY_PAGE = 100

/** Lo cargado de una conversación y desde dónde seguir hacia atrás. */
export interface HistoryInfo {
  total: number
  hasMore: boolean
  beforeSeq?: number | null
  beforeTurnIndex?: number | null
}

export const SESSION_LIST_LIMIT = 500


export type PrepareSessionResult =
  | { ok: true; session: SessionSummary }
  | { ok: false; reason: 'missing' | 'closed' | 'archived' | 'unavailable'; message: string }

export interface CreateSessionOptions {
  /** `false`: la sesión se crea sin convertirse en la sesión Normal activa (Boards). */
  activate?: boolean
  title?: string
  /** Modo y permisos elegidos en el borrador antes del primer envío. */
  mode?: string
  permissionProfile?: string
  /** Dónde se crea; sin él, en el entorno en uso. */
  engine?: string
}

export type HistoryPhase = 'unloaded' | 'loading' | 'loaded' | 'error'

const EMPTY_SEARCH = { root: '', files: [] as Array<{ path: string; relative_path: string; name: string }> }

/**
 * SessionController: índice de sesiones, sesión Normal activa, historial
 * persistente y mutaciones (modo, permiso, crear, seleccionar).
 *
 * Todas las mutaciones existen en versión con `sessionId` explícito (`*For`);
 * las versiones sin sufijo operan sobre la sesión Normal y son wrappers.
 * Reporta su error por separado para que el shell degrade sin atraparse en el
 * splash.
 */
/** El cambio de rama, medido desde el último trabajo en ese checkout, en el idioma de la app. */
export function branchChangeText(change: BranchChange, lang: Language): string {
  const since = change.since ? new Date(change.since) : null
  const when = since && !Number.isNaN(since.getTime())
    ? since.toLocaleString(lang === 'es' ? 'es' : 'en', { dateStyle: 'medium', timeStyle: 'short' })
    : '—'
  return translate(lang, change.reference === 'last_work' ? 'git.branchChanged.lastWork' : 'git.branchChanged.firstSeen', { from: change.from, to: change.to, when })
}

export function useSessionList(options: {
  dispatch: Dispatch<TimelineAction>
  engineReady: boolean
  /** Whether this computer's Rinari keeps the activity of each turn; a server says it for its own. */
  timelineEnabled: boolean
  /** Generación del Engine de este equipo: al cambiar se invalida lo cargado de él, no lo de un servidor. */
  engineGeneration?: number
}) {
  const { dispatch, engineReady, timelineEnabled, engineGeneration = 0 } = options
  /** Filas conocidas por id, en cualquier estado. Una consulta de recientes actualiza pero no borra. */
  const [sessionsById, setSessionsById] = useState<Record<string, SessionSummary>>({})
  const sessionsByIdRef = useRef(sessionsById)
  sessionsByIdRef.current = sessionsById
  /** Orden del último listado (visibles), tal como lo devolvió el Engine. */
  const [recentSessionIds, setRecentSessionIds] = useState<string[]>([])
  const [activeSession, setActiveSession] = useState<string>('')
  const activeSessionRef = useRef(activeSession)
  activeSessionRef.current = activeSession
  const [sessionsLoaded, setSessionsLoaded] = useState(false)
  const [sessionsError, setSessionsError] = useState<string | null>(null)
  /** Cerradas: ocultas del listado; abrir una la restaura. */
  const [closedSessions, setClosedSessions] = useState<SessionSummary[]>([])
  /** Archivadas: ciclo de vida explícito, separado de "cerrar". */
  const [archivedSessions, setArchivedSessions] = useState<SessionSummary[]>([])
  /** Total/has_more del historial cargado por sesión. */
  const [historyInfo, setHistoryInfo] = useState<Record<string, HistoryInfo>>({})
  const historyInfoRef = useRef(historyInfo)
  historyInfoRef.current = historyInfo
  const earlierInFlight = useRef(new Set<string>())
  /** Sesiones con historial ya cargado o hilo vivo (no recargar encima). */
  const historyLoaded = useRef(new Set<string>())
  /** Un refresco obsoleto que resuelve tarde no debe sobrescribir uno más nuevo. */
  const refreshSeq = useRef(0)
  /** Estado autoritativo de hidratación por sesión. Vacío no significa cargado. */
  const [historyPhases, setHistoryPhases] = useState<Record<string, HistoryPhase>>({})
  const historyPhasesRef = useRef(historyPhases)
  historyPhasesRef.current = historyPhases
  /** Cargas de historial en vuelo, compartidas entre callers. */
  const historyInFlight = useRef(new Map<string, Promise<void>>())
  const historyRequests = useRef(new Map<string, symbol>())
  /** Preparaciones en vuelo, compartidas entre la vista Normal y los paneles. */
  const prepareInFlight = useRef(new Map<string, Promise<PrepareSessionResult>>())
  /** Generación de selección Normal: una respuesta tardía no revierte una selección posterior. */
  const selectionGeneration = useRef(0)
  const generationRef = useRef(engineGeneration)
  /** What was being asked about `id` was asked to a Rinari of this computer that is no longer there. */
  const askedToAnother = useCallback(
    (id: string, generation: number) => generationRef.current !== generation && homeOfSession(id) === LOCAL_ENGINE,
    [],
  )
  /**
   * `last_active_at` de cada conversación cuando se leyó su historial: si la
   * lista trae otro al volver a abrirla, pasó algo mientras no se miraba
   * (otra ventana, un canal, un corte) y se relee (plan «Entornos», sección 9).
   */
  const historyMark = useRef(new Map<string, string>())

  /** Lo leído de las conversaciones de un entorno ya no cuenta. Devuelve cuáles eran. */
  const dropHistoryOf = useCallback((engine: string): string[] => {
    const dropped = [...historyLoaded.current].filter((id) => homeOfSession(id) === engine)
    for (const id of dropped) {
      historyLoaded.current.delete(id)
      historyInFlight.current.delete(id)
      historyRequests.current.delete(id)
      historyMark.current.delete(id)
    }
    // Una preparación que venía de antes del corte no responde por lo de ahora.
    for (const id of [...prepareInFlight.current.keys()]) if (homeOfSession(id) === engine) prepareInFlight.current.delete(id)
    return dropped
  }, [])

  useEffect(() => {
    if (generationRef.current === engineGeneration) return
    generationRef.current = engineGeneration
    dropHistoryOf(LOCAL_ENGINE)
    const elsewhere = <T>(known: Record<string, T>) =>
      Object.fromEntries(Object.entries(known).filter(([id]) => homeOfSession(id) !== LOCAL_ENGINE))
    setHistoryPhases(elsewhere)
    setHistoryInfo(elsewhere)
  }, [engineGeneration, dropHistoryOf])

  const clearHistoryPhase = useCallback((id: string) => {
    setHistoryPhases((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  /** Activa la sesión Normal marcando carga pendiente en el mismo tick cuando su
   * historial no está cargado: así el primer pintado ya muestra
   * esqueleto y nunca el home transitorio. Único cuello de botella
   * para cambios de sesión Normal (ver select/restore/fork/create). */
  // The session chosen last, and the listing in flight when it was: a listing
  // that started before cannot know it (an Agency child before session.open
  // answers), so it never moves you off it.
  const activatedAt = useRef<{ id: string; seq: number }>({ id: '', seq: 0 })
  // The session whose session.open is still pending: until it answers (with
  // its agent_id, for an Agency child) no listing moves you off it.
  const opening = useRef('')
  const activate = useCallback((id: string) => {
    activatedAt.current = { id, seq: refreshSeq.current }
    if (id !== '' && !historyLoaded.current.has(id)) {
      setHistoryPhases((prev) => ({ ...prev, [id]: 'loading' }))
    }
    setActiveSession(id)
  }, [])

  /**
   * Los entornos conectados (plan «Entornos», E2), como clave estable. Este
   * equipo cuenta siempre: su estado lo lleva `engineReady`.
   */
  const onlineKey = useEnvironments((state) =>
    state.environments
      .filter((item) => item.engine === LOCAL_ENGINE || item.state === 'ready')
      .map((item) => item.engine)
      .join('|'),
  )
  const onlineEngines = useMemo(() => onlineKey.split('|').filter(Boolean), [onlineKey])
  const onlineRef = useRef(onlineEngines)
  onlineRef.current = onlineEngines

  const sessions = useMemo(() => {
    const online = new Set(onlineEngines)
    return recentSessionIds
      .map((id) => sessionsById[id])
      .filter((row): row is SessionSummary => Boolean(row) && !isSessionHidden(row) && !isPresenceSession(row))
      // Un entorno sin conexión se ve atenuado y sin sus conversaciones; la
      // que está abierta se queda donde está.
      .filter((row) => online.has(row.engine ?? LOCAL_ENGINE) || row.id === activeSession)
  }, [recentSessionIds, sessionsById, onlineEngines, activeSession])

  // Sessions learnt while a listing was in flight (created, opened): that
  // listing may predate them, so it cannot prove they are gone.
  const learntDuring = useRef(new Map<string, number>())
  const rememberRows = useCallback((rows: SessionSummary[]) => {
    for (const row of rows) learntDuring.current.set(row.id, refreshSeq.current)
    if (rows.length === 0) return
    // Rinari Agency: una conversación de un agente (también un hijo o un fork)
    // se recuerda aparte: session.list no la trae, y no por eso se fue.
    const agents = rows.filter((row) => row.agent_id).map((row) => row.id)
    if (agents.length > 0) useAgencyStore.getState().markAgentRows(agents)
    // Las marcas de lectura de su Engine (E5), si las lleva.
    rememberReadMarks(rows)
    setSessionsById((current) => {
      let changed = false
      const next = { ...current }
      for (const raw of rows) {
        // A row that answers a call does not say where it lives: it stays where it was.
        const engine = raw.engine ?? engineOfSession(raw.id) ?? next[raw.id]?.engine
        const row = withKnownTitle(engine && engine !== raw.engine ? { ...raw, engine } : raw)
        if (next[row.id] !== row) {
          next[row.id] = row
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [])

  // The automatic title reaches the row as soon as the Engine announces it,
  // not only on the next listing.
  useEffect(() => useTitleMotionStore.subscribe((state, previous) => {
    const fresh = Object.entries(state.renamed).filter(([id, entry]) => previous.renamed[id] !== entry)
    if (fresh.length === 0) return
    setSessionsById((current) => {
      let changed = false
      const next = { ...current }
      for (const [id, entry] of fresh) {
        const row = next[id]
        if (row && row.title !== entry.title) {
          next[id] = { ...row, title: entry.title }
          changed = true
        }
      }
      return changed ? next : current
    })
  }), [])

  /** `complete`: los entornos cuya lista llegó entera; solo en ellos lo que falta ya no está. */
  const forgetMissing = useCallback((rows: SessionSummary[], seq: number, complete: readonly string[]) => {
    const present = new Set(rows.map((row) => row.id))
    const authoritative = new Set(complete)
    setSessionsById((current) => {
      const stale = Object.keys(current).filter(
        // Las de la Agency no están en session.list: su fila (modelo, título) se queda.
        // Presencia tampoco está en session.list.
        (id) =>
          !present.has(id) &&
          authoritative.has(current[id]?.engine ?? LOCAL_ENGINE) &&
          (learntDuring.current.get(id) ?? 0) < seq &&
          !isAgencySession(id) &&
          !isPresenceSession(current[id]),
      )
      if (stale.length === 0) return current
      const next = { ...current }
      for (const id of stale) delete next[id]
      return next
    })
  }, [])

  /** Una sesión que el Engine confirmó que no existe deja de estar en caché. */
  const forgetRow = useCallback((id: string) => {
    learntDuring.current.delete(id)
    useAgencyStore.getState().forgetAgentRow(id)
    setSessionsById((current) => {
      if (!(id in current)) return current
      const next = { ...current }
      delete next[id]
      return next
    })
  }, [])

  const refreshSessions = useCallback(async (): Promise<void> => {
    const seq = ++refreshSeq.current
    try {
      // Todos los entornos conectados a la vez (E2): una sola lista.
      const result = await engineApi.sessionsEverywhere(onlineRef.current, SESSION_LIST_LIMIT)
      if (refreshSeq.current !== seq) return
      // El de este equipo es el que manda: si falla, se dice como siempre. Uno
      // de un servidor que falla se queda atenuado en su sitio.
      const localFailure = result.failed.find((item) => item.engine === LOCAL_ENGINE)
      if (localFailure) throw localFailure.error
      // A complete list (under the limit) is authoritative: a session missing
      // from it was deleted —from here or with the Engine command— and its
      // cached row must go, or Boards kept its pane as if it still existed.
      forgetMissing(result.sessions, seq, result.complete)
      // El engine expone estados de runtime (active/interrupted/stopped): solo
      // closed/archived se ocultan. Filtrar por `active` hacía que una sesión
      // interrumpida (p. ej. timeout de provider) desapareciera del sidebar al
      // refrescar, como ocurre tras un cambio de modelo.
      const { visible, closed, archived } = partitionSessions(result.sessions)
      const normalized = visible
      rememberRows(result.sessions)
      setHistoryPhases((current) => {
        const next = { ...current }
        for (const row of result.sessions) {
          if (!(row.id in next) && !historyLoaded.current.has(row.id)) next[row.id] = 'unloaded'
        }
        return next
      })
      setRecentSessionIds(normalized.map((item) => item.id))
      setClosedSessions(closed)
      setArchivedSessions(archived)
      setSessionsError(null)
      setActiveSession((current) => {
        if (current !== '' && normalized.some((s) => s.id === current)) return current
        // Una conversación de un entorno que no respondió esta vez sigue abierta.
        if (current !== '' && result.failed.some((item) => item.engine === sessionsByIdRef.current[current]?.engine)) return current
        // Rinari Agency: sus chats y puestos no están en `session.list`; quien
        // escribe en el chat de un agente sigue en él.
        if (current !== '' && isAgencySession(current)) return current
        // Presencia: tampoco está en `session.list`, y quien habla con ella sigue ahí.
        if (current !== '' && current === usePresenceStore.getState().sessionId) return current
        if (current !== '' && activatedAt.current.id === current && activatedAt.current.seq >= seq) return current
        if (current !== '' && opening.current === current) return current
        // Una conversación nueva en borrador no es «ninguna sesión»: se queda.
        if (current === '' && useConversationDraftStore.getState().normal) return ''
        return normalized[0]?.id ?? ''
      })
    } catch (err) {
      if (refreshSeq.current !== seq) return
      setSessionsError(commandMessage(err))
      toast.error(commandMessage(err))
    } finally {
      if (refreshSeq.current === seq) setSessionsLoaded(true)
    }
  }, [forgetMissing, rememberRows])

  // Un entorno que conecta o se va (E2): la lista unida se vuelve a pedir.
  // El primer valor no: el arranque ya pide la lista (afterEngineReady).
  const onlineSeen = useRef(onlineKey)
  useEffect(() => {
    if (onlineSeen.current === onlineKey) return
    onlineSeen.current = onlineKey
    if (engineReady) void refreshSessions()
  }, [onlineKey, engineReady, refreshSessions])

  /**
   * Whether the Rinari of `id` keeps the activity of its turns. A server that
   * has not said is asked: one without it answers with an error, that counts as
   * having none.
   */
  const keepsTimeline = useCallback((id: string) => {
    const engine = homeOfSession(id)
    if (engine === LOCAL_ENGINE) return timelineEnabled
    return knownCapabilities(engine, { activity_timeline_v1: true }).activity_timeline_v1 === true
  }, [timelineEnabled])

  /**
   * Lee una página del historial. `quiet` relee una conversación que ya se ve
   * sin cambiarla por el esqueleto de carga, y si falla deja lo que había.
   */
  const loadSessionHistory = useCallback(
    (id: string, options: { quiet?: boolean } = {}): Promise<void> => {
      if (!id) return Promise.resolve()
      if (historyLoaded.current.has(id)) return historyInFlight.current.get(id) ?? Promise.resolve()
      historyLoaded.current.add(id)
      const generation = generationRef.current
      const request = Symbol(id)
      historyRequests.current.set(id, request)
      const isCurrent = () => !askedToAnother(id, generation) && historyRequests.current.get(id) === request
      const quiet = options.quiet === true
      if (!quiet) setHistoryPhases((prev) => ({ ...prev, [id]: 'loading' }))
      const job = (async () => {
        try {
          // Una página, no la conversación entera (#70): lo anterior se pide
          // con «Cargar anteriores».
          const [history, timeline] = await Promise.all([
            engineApi.sessionHistory(id, HISTORY_PAGE),
            keepsTimeline(id) ? engineApi.sessionTimeline(id).catch(() => null) : Promise.resolve(null),
          ])
          if (!isCurrent()) return
          setHistoryInfo((prev) => ({
            ...prev,
            [id]: {
              total: history.total,
              hasMore: history.has_more || Boolean(timeline?.has_more),
              beforeSeq: history.next_before_seq ?? null,
              beforeTurnIndex: timeline?.has_more ? timeline.next_before_turn_index : null,
            },
          }))
          const persisted = historyToMessages(history.messages)
          // Lo vivo siempre gana a un fetch de historial que llega tarde.
          dispatch({ type: 'history/loaded', sessionId: id, messages: persisted })
          if (timeline) dispatch({ type: 'timeline/loaded', sessionId: id, turns: timeline.turns })
          historyMark.current.set(id, sessionsByIdRef.current[id]?.last_active_at ?? '')
          setHistoryPhases((prev) => ({ ...prev, [id]: 'loaded' }))
        } catch (err) {
          if (!isCurrent()) return
          historyLoaded.current.delete(id)
          if (quiet) return
          setHistoryPhases((prev) => ({ ...prev, [id]: 'error' }))
          toast.error(commandMessage(err))
        }
      })()
      historyInFlight.current.set(id, job)
      void job.finally(() => {
        if (historyInFlight.current.get(id) === job) historyInFlight.current.delete(id)
      })
      return job
    },
    [askedToAnother, dispatch, keepsTimeline],
  )

  /** «Cargar anteriores» (#70): la página previa del historial y de los turnos. */
  const loadEarlierHistory = useCallback(async (id: string): Promise<void> => {
    const info = historyInfoRef.current[id]
    if (!info?.hasMore || earlierInFlight.current.has(id)) return
    earlierInFlight.current.add(id)
    try {
      const [history, timeline] = await Promise.all([
        info.beforeSeq ? engineApi.sessionHistory(id, HISTORY_PAGE, info.beforeSeq) : Promise.resolve(null),
        keepsTimeline(id) && info.beforeTurnIndex !== null && info.beforeTurnIndex !== undefined
          ? engineApi.sessionTimeline(id, info.beforeTurnIndex).catch(() => null)
          : Promise.resolve(null),
      ])
      if (history) dispatch({ type: 'history/prepended', sessionId: id, messages: historyToMessages(history.messages) })
      if (timeline) dispatch({ type: 'timeline/loaded', sessionId: id, turns: timeline.turns })
      const beforeSeq = history ? history.next_before_seq ?? null : null
      const beforeTurnIndex = timeline?.has_more ? timeline.next_before_turn_index : null
      setHistoryInfo((prev) => ({
        ...prev,
        [id]: { ...info, beforeSeq, beforeTurnIndex, hasMore: Boolean(beforeSeq) || beforeTurnIndex !== null },
      }))
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      earlierInFlight.current.delete(id)
    }
  }, [dispatch, keepsTimeline])

  const retrySessionHistory = useCallback((id: string): Promise<void> => {
    historyLoaded.current.delete(id)
    historyInFlight.current.delete(id)
    return loadSessionHistory(id)
  }, [loadSessionHistory])

  // A conversation is read from its own Rinari: a server's does not wait for
  // this computer's, nor is it asked while that server is away.
  const activeHome = activeSession === '' ? LOCAL_ENGINE : homeOfSession(activeSession)
  const activeReady = useEnvironments((state) => {
    const server = activeHome === LOCAL_ENGINE ? undefined : state.environments.find((item) => item.engine === activeHome)
    return server ? server.state === 'ready' : engineReady
  })

  // Al abrir una conversación ya leída: si cambió mientras no se miraba, se
  // relee sin esqueleto. Lo vivo sigue ganando a lo que llega tarde.
  useEffect(() => {
    if (!activeReady || activeSession === '') return
    if (!historyLoaded.current.has(activeSession) || historyInFlight.current.has(activeSession)) return
    const seen = historyMark.current.get(activeSession)
    const now = sessionsByIdRef.current[activeSession]?.last_active_at ?? ''
    if (seen === undefined || seen === now) return
    historyLoaded.current.delete(activeSession)
    void loadSessionHistory(activeSession, { quiet: true })
    // Solo al cambiar de conversación: un turno visto en vivo no la relee.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession])

  /**
   * Un entorno volvió a conectar (plan «Entornos», sección 9): lo leído de
   * sus conversaciones puede haberse perdido en el corte. Se olvida, y la
   * abierta se relee sin esqueleto.
   */
  const [historyEpoch, setHistoryEpoch] = useState(0)
  const forgetHistoryOf = useCallback((engine: string) => {
    const forgotten = dropHistoryOf(engine)
    // Las demás no están vacías: están por leer (los paneles de Boards las piden otra vez).
    setHistoryPhases((current) => {
      const next = { ...current }
      for (const id of forgotten) next[id] = 'unloaded'
      return next
    })
    setHistoryEpoch((value) => value + 1)
  }, [dropHistoryOf])

  useEffect(() => {
    if (!activeReady || activeSession === '') return
    void loadSessionHistory(activeSession, { quiet: historyEpoch > 0 && historyPhasesRef.current[activeSession] === 'loaded' })
  }, [activeReady, activeSession, engineGeneration, historyEpoch, loadSessionHistory])

  // Folders whose trust is being asked right now: the dialog explains it, and
  // the warning only makes sense if the answer is "later".
  const trustAsked = useRef(new Set<string>())
  const deferTrustWarning = useCallback((root: string) => {
    trustAsked.current.add(root)
    return () => { trustAsked.current.delete(root) }
  }, [])

  const reportWarnings = useCallback((id: string, opened: { session: SessionSummary; warnings?: string[]; trust_state?: TrustState | null; branch_change?: BranchChange | null }) => {
    for (const warning of new Set(opened.warnings ?? [])) {
      // Working-tree drift is normal project state and already appears in
      // the Git surface. Do not present it as an application error.
      if (warning.startsWith('[working-tree]')) continue
      if (warning.startsWith('[trust]')) {
        const root = opened.session.project_root
        if (root && trustAsked.current.has(root)) continue
        const project = opened.session.project_id ?? opened.session.project_root ?? id
        warnUntrustedOnce(project, root, opened.trust_state, `project-trust-${project}`, engineOfSession(id))
        continue
      }
      if (warning.startsWith('[git-branch]') && opened.branch_change) {
        toast.warning(branchChangeText(opened.branch_change, useUIStore.getState().lang), { id: `session-warning-${id}-${warning}` })
        useBranchNoticeStore.getState().set(id, opened.branch_change)
        continue
      }
      toast.warning(warning, { id: `session-warning-${id}-${warning}` })
    }
  }, [])

  /** `session.open` reanuda/restaura: la fila del engine es autoritativa (no
   * inventar `state: 'active'`) y no puede quedar duplicada en las bandejas. */
  const rememberOpened = useCallback(
    (opened: { session: SessionSummary }) => {
      rememberRows([opened.session])
      // Las conversaciones de la Agency no entran en los recientes de Rinari.
      if (!isSessionHidden(opened.session) && !opened.session.agent_id && !isPresenceSession(opened.session)) {
        setRecentSessionIds((current) =>
          current.includes(opened.session.id) ? current : [opened.session.id, ...current],
        )
      }
      setClosedSessions((current) => current.filter((item) => item.id !== opened.session.id))
      setArchivedSessions((current) => current.filter((item) => item.id !== opened.session.id))
    },
    [rememberRows],
  )

  /**
   * Resuelve una sesión de forma autoritativa (`session.get`), la reconcilia
   * (`session.open`) solo si está activa y carga su historial. No modifica la
   * sesión Normal activa, el foco del board ni el borrador. Las llamadas
   * concurrentes para el mismo id comparten la misma promesa.
   */
  const prepareSession = useCallback(
    (id: string): Promise<PrepareSessionResult> => {
      const pending = prepareInFlight.current.get(id)
      if (pending) return pending
      const generation = generationRef.current
      const stale = (): PrepareSessionResult => ({ ok: false, reason: 'unavailable', message: translate(useUIStore.getState().lang, 'engine.restarted') })
      const job = (async (): Promise<PrepareSessionResult> => {
        const found = await findSession(id, (key, vars) => translate(useUIStore.getState().lang, key, vars))
        if (askedToAnother(id, generation)) return stale()
        if (found.status === 'not_found') {
          // Se borró por fuera de esta lista (el CLI, otra ventana, el
          // bridge): dejarla como activa conservaba sus paneles de Boards
          // como «Session not found». Sin ella, Boards la reconcilia.
          forgetRow(id)
          return { ok: false, reason: 'missing', message: found.message }
        }
        if (found.status === 'unknown') return { ok: false, reason: 'unavailable', message: found.message }
        const row = found.session
        rememberRows([row])
        if (row.state === 'closed') return { ok: false, reason: 'closed', message: row.title ?? row.id }
        if (row.state === 'archived') return { ok: false, reason: 'archived', message: row.title ?? row.id }
        try {
          const opened = await engineApi.openSession(id)
          if (askedToAnother(id, generation)) return stale()
          rememberOpened(opened)
          reportWarnings(id, opened)
          await loadSessionHistory(id)
          if (askedToAnother(id, generation)) return stale()
          return { ok: true, session: opened.session }
        } catch (err) {
          return { ok: false, reason: 'unavailable', message: commandMessage(err) }
        }
      })()
      prepareInFlight.current.set(id, job)
      void job.finally(() => {
        if (prepareInFlight.current.get(id) === job) prepareInFlight.current.delete(id)
      })
      return job
    },
    [askedToAnother, forgetRow, loadSessionHistory, rememberOpened, rememberRows, reportWarnings],
  )

  /** Selecciona la sesión Normal: reconcile (open) + historial persistente una vez. */
  const selectSession = useCallback(
    async (id: string): Promise<void> => {
      const previous = activeSession
      const generation = ++selectionGeneration.current
      const engine = generationRef.current
      opening.current = id
      activate(id)
      try {
        const opened = await engineApi.openSession(id)
        if (opening.current === id) opening.current = ''
        if (askedToAnother(id, engine)) return
        rememberOpened(opened)
        reportWarnings(id, opened)
      } catch (err) {
        if (opening.current === id) opening.current = ''
        if (askedToAnother(id, engine)) return
        // A stale failure must not undo a newer selection.
        if (selectionGeneration.current === generation) {
          setActiveSession(previous)
          clearHistoryPhase(id)
        }
        toast.error(commandMessage(err))
        return
      }
      await loadSessionHistory(id)
    },
    [activate, activeSession, askedToAnother, clearHistoryPhase, loadSessionHistory, rememberOpened, reportWarnings],
  )

  const createSession = useCallback(async (projectId?: string, options: CreateSessionOptions = {}): Promise<string | null> => {
    const shouldActivate = options.activate ?? true
    try {
      const result = await engineApi.createSession({
        project_id: projectId,
        chat: !projectId,
        title: options.title ?? translate(useUIStore.getState().lang, 'sidebar.newChat'),
        mode: options.mode ?? 'build',
        permission_profile: options.permissionProfile,
        engine: options.engine,
        rinari_profile_id: useProfileStore.getState().activeId,
      })
      rememberRows([result.session])
      setRecentSessionIds((current) => [result.session.id, ...current.filter((item) => item !== result.session.id)])
      historyLoaded.current.add(result.session.id)
      setHistoryPhases((current) => ({ ...current, [result.session.id]: 'loaded' }))
      // Su historial vacío también cuenta como cargado para los avisos: sin él,
      // BoardActivityController no la seguía y sus resultados nunca quedaban
      // pendientes (plan 0.4.0, #103).
      setHistoryInfo((current) => ({ ...current, [result.session.id]: { total: 0, hasMore: false, beforeSeq: null, beforeTurnIndex: null } }))
      if (shouldActivate) activate(result.session.id)
      await revealSessionProject(result.session)
      void refreshSessions()
      return result.session.id
    } catch (err) {
      toast.error(commandMessage(err))
      return null
    }
  }, [activate, refreshSessions, rememberRows])

  /** Cierra: oculta del listado; volver a abrirla la restaura. Resultado explícito. */
  const closeSession = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await engineApi.closeSession(id)
        await refreshSessions()
        return true
      } catch (err) {
        toast.error(commandMessage(err))
        return false
      }
    },
    [refreshSessions],
  )

  const renameSession = useCallback(async (id: string, title: string): Promise<void> => {
    try {
      await engineApi.renameSession(id, title)
      await refreshSessions()
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }, [refreshSessions])

  const pinSession = useCallback(async (id: string, pinned: boolean): Promise<void> => {
    try {
      await engineApi.pinSession(id, pinned)
      await refreshSessions()
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }, [refreshSessions])

  const archiveSession = useCallback(async (id: string): Promise<boolean> => {
    try {
      await engineApi.archiveSession(id)
      useBoardAttentionStore.getState().forgetSession(id)
      await refreshSessions()
      return true
    } catch (err) {
      toast.error(commandMessage(err))
      return false
    }
  }, [refreshSessions])

  const restoreSession = useCallback(async (id: string): Promise<void> => {
    try {
      const result = await engineApi.restoreSession(id)
      await refreshSessions()
      activate(result.session.id)
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }, [activate, refreshSessions])

  const forkSession = useCallback(async (id: string, untilTurnId?: string): Promise<string | null> => {
    try {
      const result = await engineApi.forkSession(id, undefined, untilTurnId)
      await refreshSessions()
      activate(result.session.id)
      return result.session.id
    } catch (err) {
      toast.error(commandMessage(err))
      return null
    }
  }, [activate, refreshSessions])

  /** Eliminación permanente con cascada explícita del engine. */
  const deleteSession = useCallback(
    async (id: string, cascade: boolean, deleteFiles?: boolean): Promise<SessionDeleteResult | null> => {
      // La vista suelta la conversación antes de borrarla: si no, el anillo y
      // el composer la volvían a pedir y el Engine respondía NOT_FOUND (#91).
      const wasActive = activeSession === id
      if (wasActive) setActiveSession('')
      try {
        const result = await engineApi.deleteSession(id, cascade, deleteFiles)
        useActivityDisclosure.getState().forgetSession(id)
        // Sus recibos «sin leer» ya no se podrían limpiar (#84).
        useBoardAttentionStore.getState().forgetSession(id)
        forgetRow(id)
        await refreshSessions()
        return result
      } catch (err) {
        if (wasActive) setActiveSession(id)
        toast.error(commandMessage(err))
        return null
      }
    },
    [activeSession, forgetRow, refreshSessions],
  )

  /** Cambia PLAN/BUILD/REVIEW de una sesión concreta. Tareas y contexto intactos. */
  const setModeFor = useCallback(
    async (sessionId: string, mode: string): Promise<boolean> => {
      if (sessionId === '') return false
      try {
        const result = await engineApi.setSessionMode(sessionId, mode)
        if (result?.session) rememberRows([result.session])
        await refreshSessions()
        return true
      } catch (err) {
        toast.error(commandMessage(err))
        return false
      }
    },
    [refreshSessions, rememberRows],
  )

  const setPermissionFor = useCallback(
    async (sessionId: string, profile: string): Promise<boolean> => {
      if (sessionId === '') return false
      try {
        const result = await engineApi.setSessionPermission(sessionId, profile)
        if (result?.session) rememberRows([result.session])
        await refreshSessions()
        return true
      } catch (err) {
        toast.error(commandMessage(err))
        return false
      }
    },
    [refreshSessions, rememberRows],
  )

  const searchFilesFor = useCallback(
    (sessionId: string, query: string) =>
      sessionId ? engineApi.searchWorkspaceFiles(sessionId, query) : Promise.resolve(EMPTY_SEARCH),
    [],
  )

  const setMode = useCallback((mode: string) => setModeFor(activeSession, mode).then(() => undefined), [activeSession, setModeFor])
  const setPermission = useCallback((profile: string) => setPermissionFor(activeSession, profile).then(() => undefined), [activeSession, setPermissionFor])
  const searchFiles = useCallback((query: string) => searchFilesFor(activeSession, query), [activeSession, searchFilesFor])

  return {
    sessions,
    sessionsById,
    // A row the Engine answered with (a model change): an Agency chat is not in
    // session.list, so a refresh alone would leave its row as it was.
    rememberRows,
    activeSession,
    setActiveSession,
    sessionsLoaded,
    sessionsError,
    historyInfo,
    historyPhases,
    closedSessions,
    archivedSessions,
    refreshSessions,
    loadSessionHistory,
    retrySessionHistory,
    forgetHistoryOf,
    loadEarlierHistory,
    ensureHistoryLoaded: loadSessionHistory,
    deferTrustWarning,
    prepareSession,
    selectSession,
    createSession,
    closeSession,
    renameSession,
    pinSession,
    archiveSession,
    restoreSession,
    forkSession,
    deleteSession,
    setModeFor,
    setPermissionFor,
    searchFilesFor,
    setMode,
    setPermission,
    searchFiles,
  }
}

export type SessionList = ReturnType<typeof useSessionList>
