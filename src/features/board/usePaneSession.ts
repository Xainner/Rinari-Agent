import type { SendOptions } from '../engine/useEngineSession'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { AttachmentRef, ChatMessage, PendingApproval } from '../../types'
import type { ModelSummary, ProjectSummary, ProjectStatus, SessionSummary } from '../../services/engine'
import type { ReasoningEffort } from '../../lib/reasoning'
import type { TurnTimeline } from '../activity/types'
import { useEngineCommands, useEngineData, useRuntimeStore } from '../engine/EngineContext'
import {
  derivePaneStatus,
  samePaneStatus,
  selectSessionModel,
  useSessionApprovals,
  useSessionBusy,
  useSessionThread,
  useSessionTimelines,
  type PaneStatus,
} from '../engine/sessionSelectors'
import { unreadTurnIds, useBoardAttentionStore } from '../../stores/boardAttention'
import { useSessionReads } from '../../stores/sessionReads'
import { useProjectRootWatch } from '../projects/useProjectRootWatch'
import { folderKey, workRoot } from '../projects/workRoot'
import { readAllUnread } from '../notifications/readMarks'
import { useKnownPendingQuestions } from '../questions/usePendingQuestions'
import { selectReasoning, useSessionUiStore } from '../../stores/sessionUi'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE, engineOfSession, homeOfSession } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import { offlineNote, sessionConnection } from '../engine/findSession'
import { useCapabilities, type Capabilities } from '../engine/capabilities'
import { useEnvironmentCatalog, type EnvironmentCatalog } from '../engine/environmentCatalog'
import { useSessionQueue } from '../engine/sessionQueue'
import { prepareAgain, usePanePreparation, wantPrepared, type PaneAvailability } from './panePreparation'

const LOADING: PaneAvailability = { state: 'loading' }

export interface PaneSession {
  sessionId: string
  record: SessionSummary | null
  project: ProjectSummary | null
  projectRoot: string | null
  messages: ChatMessage[]
  timelines: Record<string, TurnTimeline>
  busy: boolean
  /** The Rinari it lives in answers now. */
  connected: boolean
  approvals: PendingApproval[]
  /** Modelo fijado en la sesión; `null` si no existe en el catálogo. */
  activeModel: ModelSummary | null
  /** The models and accounts of where it lives. */
  catalog: EnvironmentCatalog
  /** What the Rinari of where it lives can do. */
  capabilities: Capabilities
  gitStatus: ProjectStatus | null
  gitError: string | null
  availability: PaneAvailability
  /** Estado derivado (§8.5): actividad, último resultado, lectura y disponibilidad. */
  status: PaneStatus
  /** Ids de turnos con resultado sin leer, en el orden del registro. */
  unreadTurnIds: string[]
  markSeen: (turnId: string) => void
  /** Marca como leídos los resultados conocidos al pulsar; nunca turnos futuros. */
  markAllSeen: () => void
  reasoningEffort: ReasoningEffort
  setReasoningEffort: (effort: ReasoningEffort) => void
  send: (text: string, attachments?: AttachmentRef[], options?: SendOptions) => Promise<boolean>
  stop: () => void
  setMode: (mode: string) => void
  setPermission: (profile: string) => void
  useModel: (model: ModelSummary) => void
  searchFiles: (query: string) => Promise<{ root: string; files: Array<{ path: string; relative_path: string; name: string }> }>
  prepareAttachments: (attachments: AttachmentRef[]) => Promise<AttachmentRef[]>
  cancelAttachmentPreparation: (attachments: AttachmentRef[]) => Promise<void>
  implementPlan: () => Promise<boolean>
  resolveApproval: (approvalId: string, decision: string) => void
  retryPreparation: () => void
}

/**
 * Proyección y callbacks de **una** sesión para un panel del board. Consume
 * el store del runtime con selectores estables y los comandos por sesión del
 * Engine; nunca usa la sesión Normal activa como fallback.
 */
export function usePaneSession(sessionId: string): PaneSession {
  const { t } = useI18n()
  const commands = useEngineCommands()
  const data = useEngineData()
  const store = useRuntimeStore()
  const record = data.sessionsById[sessionId] ?? null
  const messages = useSessionThread(store, sessionId)
  const timelines = useSessionTimelines(store, sessionId)
  const busy = useSessionBusy(store, sessionId)
  const approvals = useSessionApprovals(store, sessionId)
  const questions = useKnownPendingQuestions(sessionId)
  const queued = useSessionQueue(sessionId)?.length ?? null
  const reasoningEffort = useSessionUiStore(selectReasoning(sessionId))
  const setReasoningFor = useSessionUiStore((state) => state.setReasoningFor)

  // Its environment decides if there is anybody to ask: this computer's Rinari,
  // or the server it lives in.
  useEnvironments((state) => state.environments)
  const connection = sessionConnection(sessionId, data.ready)
  const connected = connection === 'online'
  const offline = offlineNote(engineOfSession(sessionId), t)
  const prepared = usePanePreparation((state) => state.bySession[sessionId])
  const availability = useMemo<PaneAvailability>(
    () => (offline !== null ? { state: 'offline', message: offline } : prepared ?? LOADING),
    [offline, prepared],
  )
  // This computer's Rinari starting again says nothing of what lives in a server.
  const generation = homeOfSession(sessionId) === LOCAL_ENGINE ? data.engineGeneration : undefined
  useEffect(
    () => (connected ? wantPrepared(sessionId, commands.ensureSessionReady, generation) : undefined),
    [commands, sessionId, connected, generation],
  )
  // Its server came back and what had been read of it was forgotten: only that
  // step asks again, so one that cannot be read does not ask forever.
  const historyPhase = data.historyPhases?.[sessionId]
  const read = useRef<string | null>(null)
  useEffect(() => {
    if (historyPhase === 'loaded') read.current = sessionId
    else if (historyPhase === 'unloaded' && read.current === sessionId) {
      read.current = null
      prepareAgain(sessionId)
    }
  }, [historyPhase, sessionId])

  const projectRoot = record?.kind === 'PROJECT' ? (record.project_root ?? null) : null
  const gitRoot = record?.kind === 'PROJECT' ? workRoot(record) : null
  useProjectRootWatch(gitRoot, commands.loadProjectStatus, { enabled: connected, engine: engineOfSession(sessionId) ?? undefined })
  const project = useMemo(() => {
    if (!record) return null
    if (record.project_id) return data.projects.find((item) => item.id === record.project_id) ?? null
    return data.projects.find((item) => item.root === record.project_root) ?? null
  }, [data.projects, record])
  const folder = gitRoot ? folderKey(gitRoot, engineOfSession(sessionId)) : null
  const gitStatus = folder ? (data.projectStatusByRoot[folder] ?? null) : null
  const gitError = folder ? (data.projectStatusErrorByRoot[folder] ?? null) : null
  const catalog = useEnvironmentCatalog(engineOfSession(sessionId))
  const capabilities = useCapabilities(engineOfSession(sessionId))
  const activeModel = useMemo(() => selectSessionModel(catalog.models, record), [catalog.models, record])

  const send = useCallback(
    (text: string, attachments: AttachmentRef[] = [], options?: SendOptions) =>
      options ? commands.sendTo(sessionId, text, attachments, options) : commands.sendTo(sessionId, text, attachments),
    [commands, sessionId],
  )
  const stop = useCallback(() => void commands.cancelTurnFor(sessionId), [commands, sessionId])
  const setMode = useCallback((mode: string) => void commands.setModeFor(sessionId, mode), [commands, sessionId])
  const setPermission = useCallback((profile: string) => void commands.setPermissionFor(sessionId, profile), [commands, sessionId])
  const useModel = useCallback(
    (model: ModelSummary) => void commands.useModelFor(sessionId, model, { setGlobalDefault: false }),
    [commands, sessionId],
  )
  const searchFiles = useCallback((query: string) => commands.searchFilesFor(sessionId, query), [commands, sessionId])
  const prepareAttachments = useCallback(
    (attachments: AttachmentRef[]) => commands.prepareAttachmentsFor(sessionId, attachments),
    [commands, sessionId],
  )
  const cancelAttachmentPreparation = useCallback(
    (attachments: AttachmentRef[]) => commands.cancelAttachmentPreparationFor(sessionId, attachments),
    [commands, sessionId],
  )
  const implementPlan = useCallback(() => commands.implementPlanFor(sessionId), [commands, sessionId])
  const resolveApproval = useCallback(
    (approvalId: string, decision: string) => void commands.resolveApproval(approvalId, decision),
    [commands],
  )
  const setReasoningEffort = useCallback(
    (effort: ReasoningEffort) => setReasoningFor(sessionId, effort),
    [sessionId, setReasoningFor],
  )
  const retryPreparation = useCallback(() => prepareAgain(sessionId), [sessionId])

  // -- estado derivado y lectura -------------------------------------------
  const attention = useBoardAttentionStore((state) => state.sessions[sessionId])
  const markTurnSeen = useBoardAttentionStore((state) => state.markTurnSeen)
  const markSessionResultsSeen = useBoardAttentionStore((state) => state.markSessionResultsSeen)
  const marks = useSessionReads((state) => state.marks[sessionId])
  const unread = useMemo(() => unreadTurnIds(attention), [attention])
  const previousStatus = useRef<PaneStatus | null>(null)
  const status = useMemo(() => {
    const next = derivePaneStatus({
      sessionId, row: record ?? undefined, timelines, approvals, questions, receipts: attention, marks, queued, connection, prepared, historyPhase,
    })
    if (samePaneStatus(previousStatus.current, next)) return previousStatus.current as PaneStatus
    previousStatus.current = next
    return next
  }, [sessionId, record, timelines, approvals, questions, attention, marks, queued, connection, prepared, historyPhase])
  const markSeen = useCallback((turnId: string) => markTurnSeen(sessionId, turnId), [markTurnSeen, sessionId])
  const markAllSeen = useCallback(() => {
    const ids = unreadTurnIds(useBoardAttentionStore.getState().sessions[sessionId])
    if (ids.length > 0) markSessionResultsSeen(sessionId, ids)
    readAllUnread([sessionId])
  }, [markSessionResultsSeen, sessionId])

  return useMemo<PaneSession>(() => ({
    sessionId,
    record,
    project,
    projectRoot,
    messages,
    timelines,
    busy,
    connected,
    approvals,
    activeModel,
    catalog,
    capabilities,
    gitStatus,
    gitError,
    availability,
    status,
    unreadTurnIds: unread,
    markSeen,
    markAllSeen,
    reasoningEffort,
    setReasoningEffort,
    send,
    stop,
    setMode,
    setPermission,
    useModel,
    searchFiles,
    prepareAttachments,
    cancelAttachmentPreparation,
    implementPlan,
    resolveApproval,
    retryPreparation,
  }), [
    sessionId, record, project, projectRoot, messages, timelines, busy, connected, approvals,
    activeModel, catalog, capabilities, gitStatus, gitError, availability, status, unread, markSeen, markAllSeen, reasoningEffort, setReasoningEffort,
    send, stop, setMode, setPermission, useModel, searchFiles, prepareAttachments,
    cancelAttachmentPreparation, implementPlan, resolveApproval, retryPreparation,
  ])
}
