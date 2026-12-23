import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { translate, useI18n } from '../../i18n'
import { useUIStore } from '../../stores/ui'
import { type SlashCommandRequest, type TurnContext, commandMessage, engineApi, isCommandError, prepareAttachmentRefs, prepareAttachmentRefsWithJob, type ModelSummary } from '../../services/engine'
import type { AttachmentRef } from '../../types'
import type { ReasoningEffort } from '../../lib/reasoning'
import { useCatalog } from './useCatalog'
import { useEngineConnection } from './useEngineConnection'
import { useProjects } from '../projects/useProjects'
import { useProjectPromotionReveal } from '../projects/useProjectPromotionReveal'
import { useProjectRootWatch } from '../projects/useProjectRootWatch'
import { folderKey, workRoot } from '../projects/workRoot'
import { useSessionList } from './useSessionList'
import { useTurnRuntime } from './useTurnRuntime'
import { selectSessionModel, selectSessionTimelines } from './sessionSelectors'
import { sessionPlans } from '../plan/planModel'
import { useSessionUiStore } from '../../stores/sessionUi'
import { isAgencySession } from '../../stores/agency'
import { unreadTurnIds, useBoardAttentionStore } from '../../stores/boardAttention'
import { useComposerStore } from '../../stores/composer'
import { draftKeyFor, sessionForDraft, useConversationDraftStore, type ConversationDraft } from '../../stores/conversationDraft'
import { useProjectExpansionStore } from '../../stores/projectExpansion'
import { useUnknownProjectRefresh } from '../projects/useUnknownProjectRefresh'
import { useContextEngine, useEnvironmentSync } from '../environments/useEnvironmentSync'
import { useEnvironments } from '../../stores/environments'
import { holdWhileAway } from '../../stores/presenceOutbox'
import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'

export interface SendOptions {
  reasoningEffort?: ReasoningEffort
  /** Comando `/` reconocido: el Engine lo expande (modo, plantilla, skill). */
  command?: SlashCommandRequest
  /** El chat que el dueño tiene abierto al hablarle a Rinari (panel lateral, `@Rinari`). */
  context?: TurnContext
}

export interface UseModelOptions {
  /** Solo la vista Normal fija además el default global del Engine. */
  setGlobalDefault?: boolean
  /**
   * Quién espera este cambio antes de enviar, cuando no es `sessionId`: un
   * borrador de Normal, que aún no tiene sesión. Si no queda puesto, solo se
   * detiene el primer envío de ese borrador, no el de otro.
   */
  heldFor?: string
}

export interface MaterializeDraftOptions {
  activate: boolean
  /**
   * El modelo que trae el borrador no quedó puesto: el envío que sigue lo
   * dice y el siguiente sale con el que tiene la conversación, así que el
   * borrador lo suelta (un panel vuelve a mostrar el de la conversación).
   */
  onModelNotSet?: () => void
}


/**
 * Composición del estado de engine. Cada dominio vive en su hook:
 * conexión, sesiones, runtime de turnos (store + reducer) y catálogo. Aquí
 * queda la orquestación entre dominios (arranque, envío, modelo).
 *
 * Toda operación existe con `sessionId` explícito (`sendTo`, `useModelFor`,
 * `cancelTurnFor`, …). Las funciones sin sufijo son wrappers sobre la sesión
 * Normal activa, cuya identidad se captura al iniciar cada operación.
 */
/** Si la conversación tiene un turno en curso según el Engine; ante la duda, no. */
export async function turnRunning(sessionId: string): Promise<boolean> {
  try {
    const { sessions } = await engineApi.sessions()
    return sessions.some((session) => session.id === sessionId && session.running === true)
  } catch {
    return false
  }
}

export function useEngineSession() {
  const { t } = useI18n()

  const connection = useEngineConnection()
  // El runtime avisa (turn.completed, mode/model changed) y eso refresca la
  // lista de sesiones. El ref evita la dependencia circular en construcción:
  // sessions necesita dispatch y runtime necesita el refresh de sessions.
  const sessionsChangedRef = useRef<() => void>(() => {})
  const runtime = useTurnRuntime({ onSessionsChanged: () => sessionsChangedRef.current() })
  const [engineGeneration, setEngineGeneration] = useState(0)
  const sessions = useSessionList({
    dispatch: runtime.dispatch,
    engineReady: connection.ready,
    timelineEnabled: connection.status?.capabilities.activity_timeline_v1 === true,
    engineGeneration,
  })
  const projects = useProjects({ engineReady: connection.ready })
  useProjectPromotionReveal(sessions.sessionsById, engineGeneration, projects.refreshProjects)
  const knownProjectIds = useMemo(() => [...projects.projects, ...projects.archivedProjects].map((project) => project.id), [projects.projects, projects.archivedProjects])
  useUnknownProjectRefresh(sessions.sessionsById, knownProjectIds, projects.refreshProjects, connection.ready)
  const catalog = useCatalog()
  const attachmentJobsRef = useRef(new Map<string, string>())
  /** Admisión de envío por sesión: dos clics antes del siguiente render no crean dos turnos. */
  const sendLocks = useRef(new Set<string>())
  /**
   * Cambios de modelo serializados por sesión (no aplicar respuestas en orden
   * inverso). Cada entrada dice si el último pedido quedó puesto; la lee, y la
   * gasta, el siguiente envío de esa sesión (`modelSettled`).
   */
  const modelChangeChain = useRef(new Map<string, Promise<boolean>>())
  /** La conversación Normal a la vista ahora, para lo que termina después de esperar. */
  const activeSessionRef = useRef(sessions.activeSession)
  activeSessionRef.current = sessions.activeSession

  /**
   * Espera los cambios de modelo pedidos para una sesión desde su último envío
   * y dice si el último quedó puesto. Si no, el mensaje no sale con el modelo
   * anterior, que puede ser de otro proveedor: el dueño eligió otro. Después
   * de decirlo, el siguiente envío ya sale con el modelo que se ve.
   */
  const modelSettled = useCallback(async (sessionId: string): Promise<boolean> => {
    let ok = true
    let seen: Promise<boolean> | undefined
    for (let pending = modelChangeChain.current.get(sessionId); pending && pending !== seen; pending = modelChangeChain.current.get(sessionId)) {
      seen = pending
      ok = await pending
    }
    if (seen && modelChangeChain.current.get(sessionId) === seen) modelChangeChain.current.delete(sessionId)
    return ok
  }, [])

  useEffect(() => {
    sessionsChangedRef.current = sessions.refreshSessions
  }, [sessions.refreshSessions])

  const activeRecord = sessions.sessionsById[sessions.activeSession]
  // Plan «Entornos», E2: todos los Engines a la vez. El de contexto es el de
  // la conversación abierta (o el elegido para una nueva, o el de Ajustes).
  useEnvironmentSync()
  const contextEngine = useContextEngine(sessions.activeSession, activeRecord)
  const contextSeen = useRef(contextEngine)
  useEffect(() => {
    if (contextSeen.current === contextEngine) return
    contextSeen.current = contextEngine
    // Modelos, skills y conectores son de cada entorno.
    if (connection.ready) void catalog.refreshCatalog(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextEngine])
  const activeProjectRoot =
    activeRecord?.kind === 'PROJECT' ? (activeRecord.project_root ?? null) : null
  const activeWorkRoot = activeRecord?.kind === 'PROJECT' ? workRoot(activeRecord) : null

  /** Git vivo de la carpeta de la sesión Normal activa; los paneles del board vigilan la suya. */
  const activeEngine = engineOfSession(sessions.activeSession)
  useProjectRootWatch(activeWorkRoot, projects.loadStatus, { enabled: connection.ready, engine: activeEngine ?? undefined })

  const afterEngineReady = useCallback(async () => {
    runtime.resetForNewEngine()
    setEngineGeneration((value) => value + 1)
    await sessions.refreshSessions()
    await runtime.restoreSnapshot(LOCAL_ENGINE)
  }, [runtime, sessions.refreshSessions])

  // Plan «Entornos», sección 9: un servidor que conecta o vuelve a conectar
  // trae su estado vivo (turnos y aprobaciones que esperan) y lo leído de sus
  // conversaciones se relee. Lo de los demás entornos no se toca.
  const environments = useEnvironments((state) => state.environments)
  const readySeen = useRef(new Map<string, boolean>())
  useEffect(() => {
    for (const item of environments) {
      if (item.kind !== 'remote') continue
      const wasReady = readySeen.current.get(item.engine) === true
      const isReady = item.state === 'ready'
      readySeen.current.set(item.engine, isReady)
      if (!isReady || wasReady) continue
      runtime.resetForEngine(item.engine)
      sessions.forgetHistoryOf(item.engine)
      void runtime.restoreSnapshot(item.engine)
    }
    for (const id of [...readySeen.current.keys()]) {
      if (!environments.some((item) => item.engine === id)) readySeen.current.delete(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environments])

  // Cada Engine nuevo (arranque, reinicio, otro servidor, reconexión) trae
  // sus propias sesiones, su estado y su catálogo de modelos. Da igual quién
  // lo haya arrancado: cambiar de servidor en Ajustes lo hace main, y sin
  // esto la lista y el modelo se quedaban con los del Engine anterior.
  useEffect(() => {
    if (connection.epoch === 0) return
    void afterEngineReady()
    void catalog.refreshCatalog(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.epoch])

  async function startEngine(): Promise<void> {
    await connection.start()
  }

  async function restartEngine(): Promise<void> {
    await connection.restart()
  }

  async function shutdownEngine(): Promise<void> {
    await connection.shutdown()
  }

  // -- envío -------------------------------------------------------------------

  /**
   * Envía a una sesión concreta. Captura la identidad al inicio; un cambio de
   * foco posterior no redirige el resultado. El Engine sigue teniendo la
   * última palabra (`TURN_RUNNING`).
   */
  const sendTo = useCallback(async (
    sessionId: string,
    text: string,
    attachments: AttachmentRef[] = [],
    options: SendOptions = {},
  ): Promise<boolean> => {
    const trimmed = text.trim()
    if (!sessionId) {
      toast.error(t('chat.noSession'))
      return false
    }
    if (trimmed === '' && attachments.length === 0) return false
    // Rinari vive en un servidor que ahora no responde: lo escrito espera aquí
    // y sale al reconectar («vivir en el servidor», pieza 3).
    const held = holdWhileAway(sessionId, trimmed, attachments.length)
    if (held) return held === 'held'
    if (runtime.store.getState().busySessions.has(sessionId) || sendLocks.current.has(sessionId)) return false
    sendLocks.current.add(sessionId)
    const effort = options.reasoningEffort ?? useSessionUiStore.getState().reasoningFor(sessionId)
    try {
      let preparedAttachments = attachments
      if (attachments.length > 0) {
        try {
          preparedAttachments = await prepareAttachmentRefs(sessionId, attachments)
        } catch (err) {
          toast.error(commandMessage(err))
          return false
        }
      }
      // Un modelo recién elegido aún puede estar guardándose: el turno sale con
      // él o no sale (el anterior puede ser de otro proveedor). Lo escrito se
      // queda en la caja.
      if (!(await modelSettled(sessionId))) {
        toast.error(t('chat.modelNotSetNotSent'))
        return false
      }
      // Re-check after the await: another caller may have started a turn.
      if (runtime.store.getState().busySessions.has(sessionId)) return false
      const optimisticId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`
      runtime.dispatch({
        type: 'message/sent',
        sessionId,
        message: { id: optimisticId, role: 'user', content: trimmed, createdAt: Date.now(), attachments: preparedAttachments },
      })
      // Si escribió en la conversación, ya vio lo anterior (#84).
      const attention = useBoardAttentionStore.getState()
      const unread = unreadTurnIds(attention.sessions[sessionId])
      if (unread.length > 0) attention.markSessionResultsSeen(sessionId, unread)
      runtime.dispatch({ type: 'busy/set', sessionId, busy: true })
      try {
        const started = await engineApi.startTurn(
          sessionId,
          trimmed,
          effort === 'off' ? null : effort,
          preparedAttachments,
          options.command,
          options.context,
        )
        runtime.dispatch({ type: 'turn/ack', turnId: started.turn_id, sessionId, now: Date.now() })
        return true
      } catch (err) {
        // La respuesta tardó más que el plazo, pero el turno pudo empezar
        // igual: se pregunta antes de devolver el borrador, para no mandarlo
        // dos veces (auditoría 2026-11 A8). Sus eventos lo muestran.
        if (isCommandError(err) && err.code === 'ENGINE_TIMEOUT' && (await turnRunning(sessionId))) {
          // Su `turn.started` ya llegó por los eventos: el mensaje se ata a él.
          const late = Object.values(runtime.store.getState().timelines)
            .filter((timeline) => timeline.sessionId === sessionId && timeline.status === 'running')
            .sort((a, b) => b.startedAt - a.startedAt)[0]
          if (late) runtime.dispatch({ type: 'turn/ack', turnId: late.turnId, sessionId, now: Date.now() })
          return true
        }
        toast.error(commandMessage(err))
        runtime.dispatch({ type: 'busy/set', sessionId, busy: false })
        return false
      }
    } finally {
      sendLocks.current.delete(sessionId)
    }
  }, [modelSettled, runtime, t])

  /** Envía a la sesión Normal; sin sesión, el borrador se convierte en una al enviar. */
  async function send(text: string, attachments: AttachmentRef[] = [], options: SendOptions = {}): Promise<boolean> {
    if (sessions.activeSession !== '') return sendTo(sessions.activeSession, text, attachments, options)
    if (text.trim() === '' && attachments.length === 0) return false
    // El borrador entero (proyecto, modo, permisos) se toma ahora: mientras
    // espera su modelo el dueño puede abrir otro, y el mensaje es de este.
    const drafts = useConversationDraftStore.getState()
    const draft = drafts.normal ?? drafts.openNormal(null)
    // Un borrador nace con el modelo por defecto: si el que se acaba de
    // elegir en él no quedó puesto, no se crea la conversación con el anterior.
    if (!(await modelSettled(draft.key))) {
      toast.error(t('chat.modelNotSetNotSent'))
      return false
    }
    const created = await materializeDraft(draft, { activate: false })
    if (!created) return false
    const ok = await sendTo(created, text, attachments, options)
    const store = useConversationDraftStore.getState()
    if (ok) {
      // La conversación existe y tiene su primer mensaje. Normal pasa a ella
      // solo si el dueño sigue en ese borrador.
      const stillThere = activeSessionRef.current === '' && store.normal?.key === draft.key
      // Typed while the message was on its way: it goes on where the conversation is.
      useComposerStore.getState().carryDraft(draft.key, created)
      store.consumeNormal(draft.key)
      if (stillThere) sessions.setActiveSession(created)
    } else {
      // Sigue el borrador, esté o no a la vista: el reintento usa la sesión ya creada.
      store.attachSession(draft.key, created)
    }
    return ok
  }

  const prepareAttachmentsFor = useCallback(async (sessionId: string, attachments: AttachmentRef[]): Promise<AttachmentRef[]> => {
    if (attachments.length === 0 || !sessionId) return attachments
    const ids = attachments.map((attachment) => attachment.id)
    try {
      return await prepareAttachmentRefsWithJob(sessionId, attachments, {
        onJobId: (jobId) => ids.forEach((id) => attachmentJobsRef.current.set(id, jobId)),
      })
    } finally {
      ids.forEach((id) => attachmentJobsRef.current.delete(id))
    }
  }, [])

  /**
   * Prepara adjuntos de la sesión Normal. En un borrador no hay sesión todavía:
   * los archivos esperan tal cual y se preparan al enviar, cuando se crea.
   */
  async function prepareAttachments(attachments: AttachmentRef[]): Promise<AttachmentRef[]> {
    if (attachments.length === 0 || !sessions.activeSession) return attachments
    return prepareAttachmentsFor(sessions.activeSession, attachments)
  }

  const cancelAttachmentPreparationFor = useCallback(async (sessionId: string, attachments: AttachmentRef[]): Promise<void> => {
    const jobs = new Set(attachments.map((attachment) => attachmentJobsRef.current.get(attachment.id)).filter((id): id is string => Boolean(id)))
    attachments.forEach((attachment) => attachmentJobsRef.current.delete(attachment.id))
    await Promise.allSettled([...jobs].map((jobId) => engineApi.attachmentPrepareCancel(jobId, engineOfSession(sessionId) ?? undefined)))
  }, [])

  async function cancelAttachmentPreparation(attachments: AttachmentRef[]): Promise<void> {
    await cancelAttachmentPreparationFor(sessions.activeSession, attachments)
  }

  const cancelTurnFor = useCallback(async (sessionId: string): Promise<void> => {
    await runtime.cancelTurn(sessionId)
  }, [runtime])

  async function cancelTurn(): Promise<void> {
    await cancelTurnFor(sessions.activeSession)
  }

  // -- modelo ------------------------------------------------------------------

  /**
   * Fija el modelo de una sesión. Con `setGlobalDefault` (solo Normal) también
   * cambia el default del Engine para sesiones nuevas. Serializado por sesión.
   */
  const useModelFor = useCallback((sessionId: string, model: ModelSummary, options: UseModelOptions = {}): Promise<boolean> => {
    const previous = modelChangeChain.current.get(sessionId) ?? Promise.resolve(true)
    const job = previous.then(async () => {
      try {
        let selected = model
        if (model.saved === false) {
          if (!model.provider) throw new Error(translate(useUIStore.getState().lang, 'models.providerMissing'))
          const added = await engineApi.modelAdd({
            provider: model.provider,
            provider_model_id: model.provider_model_id,
            alias: model.provider_model_id,
            // Without them it counts as written by hand.
            ...(model.capabilities ? { capabilities: model.capabilities } : {}),
          }, engineOfSession(sessionId) ?? undefined)
          selected = added.model
        }
        if (options.setGlobalDefault) await engineApi.modelUse(selected.alias, selected.provider ?? undefined)
        if (sessionId) {
          const result = await engineApi.setSessionModel(sessionId, selected.id, selected.provider ?? undefined)
          if (result?.session) sessions.rememberRows([result.session])
        }
        if (options.setGlobalDefault || model.saved === false) await catalog.refreshCatalog()
        await sessions.refreshSessions()
        return true
      } catch (err) {
        toast.error(commandMessage(err))
        return false
      }
    })
    // Queda hasta el siguiente envío de la sesión, que lo lee (`modelSettled`).
    modelChangeChain.current.set(sessionId, job)
    if (options.heldFor && options.heldFor !== sessionId) modelChangeChain.current.set(options.heldFor, job)
    return job
  }, [catalog, sessions.refreshSessions, sessions.rememberRows])

  /** Vista Normal: conserva el comportamiento histórico (default global + sesión activa).
   * El chat de un agente de la Agency cambia solo su conversación: el default
   * de Rinari no es suyo. */
  async function useModel(model: ModelSummary): Promise<void> {
    const active = sessions.activeSession
    if (active === '') {
      const draft = useConversationDraftStore.getState().normal
      // Un borrador cuyo primer envío no salió ya tiene su sesión: el modelo va a ella.
      if (draft?.sessionId) {
        await useModelFor(draft.sessionId, model, { setGlobalDefault: true })
        return
      }
      // Aún sin sesión, el borrador nace con el default: lo espera solo este borrador.
      await useModelFor('', model, { setGlobalDefault: true, heldFor: draft?.key ?? draftKeyFor(null) })
      return
    }
    const agency = Boolean(sessions.sessionsById[active]?.agent_id) || isAgencySession(active)
    await useModelFor(active, model, { setGlobalDefault: !agency })
  }
  /**
   * Abre una conversación nueva en Normal **sin crearla**: un borrador del
   * proyecto (o general) con su composer. La sesión nace con el primer envío.
   */
  const openDraft = useCallback((projectId?: string | null) => {
    // Una conversación de un proyecto nace en el entorno del proyecto (E2).
    const projectEngine = projectId ? engineOfSession(projectId) : null
    if (projectEngine) useEnvironments.getState().setDraftEngine(projectEngine)
    useConversationDraftStore.getState().openNormal(projectId ?? null)
    sessions.setActiveSession('')
    if (projectId) useProjectExpansionStore.getState().reveal(projectId)
  }, [sessions])

  /**
   * Crea la sesión de un borrador (una vez, aunque lleguen dos envíos) con su
   * proyecto, modo, permisos y modelo, y le pasa la preferencia de
   * razonamiento elegida antes de existir.
   */
  const materializeDraft = useCallback(async (draft: ConversationDraft, options: MaterializeDraftOptions): Promise<string | null> => {
    const id = await sessionForDraft(draft, async (current) => {
      const created = await sessions.createSession(current.projectId ?? undefined, {
        activate: false,
        mode: current.mode,
        permissionProfile: current.permissionProfile,
        engine: current.engine,
      })
      if (!created) return null
      const ui = useSessionUiStore.getState()
      ui.setReasoningFor(created, ui.reasoningFor(current.key))
      // Lo dice el primer envío: si no quedó puesto, no sale nada (`sendTo`).
      if (current.model && !(await useModelFor(created, current.model, { setGlobalDefault: false }))) options.onModelNotSet?.()
      return created
    })
    if (!id) return null
    if (draft.sessionId) {
      // El reintento de un primer envío que no salió: la sesión ya existía y
      // lo que el dueño eligió después le llega antes del turno. Lo que no se
      // pueda poner deja el mensaje sin enviar: no sale con otros permisos.
      const row = sessions.sessionsById[id]
      const settled = (row?.mode === draft.mode || await sessions.setModeFor(id, draft.mode))
        && (row?.permission_profile === draft.permissionProfile || await sessions.setPermissionFor(id, draft.permissionProfile))
      if (!settled) {
        toast.error(t('chat.settingsNotSetNotSent'))
        return null
      }
      // Un modelo elegido otra vez se pide de nuevo; si no queda puesto, lo dice el envío.
      if (draft.model && !(await useModelFor(id, draft.model, { setGlobalDefault: false }))) options.onModelNotSet?.()
    }
    if (options.activate) sessions.setActiveSession(id)
    return id
  }, [sessions, useModelFor, t])



  /**
   * La conversación nueva de Normal pasa a existir sin mensaje: lo que la
   * necesita antes de escribir nada (`/init`, #81). Normal pasa a ella.
   */
  const startDraftSession = useCallback(async (): Promise<string | null> => {
    if (sessions.activeSession) return sessions.activeSession
    const draft = useConversationDraftStore.getState().normal
    if (!draft) return null
    const created = await materializeDraft(draft, { activate: false })
    if (!created) return null
    useConversationDraftStore.getState().consumeNormal(draft.key)
    sessions.setActiveSession(created)
    return created
  }, [materializeDraft, sessions])

  // -- plan --------------------------------------------------------------------

  const implementPlanFor = useCallback(async (sessionId: string, planTurnId?: string): Promise<boolean> => {
    if (!sessionId || runtime.store.getState().busySessions.has(sessionId)) return false
    try {
      // El turno arranca por su origen (#55): sin burbuja del usuario; el Engine
      // pasa a BUILD, escribe la instrucción y siembra los pasos del plan.
      const plan = planTurnId ?? sessionPlans(selectSessionTimelines(runtime.store.getState(), sessionId))[0]?.turnId
      if (plan) {
        await engineApi.startPlanTurn(sessionId, { kind: 'user', source: 'plan_implement', plan_turn_id: plan })
        return true
      }
      const ok = await sessions.setModeFor(sessionId, 'build')
      if (!ok) return false
      // En el idioma de la interfaz: es un mensaje de la app enviado como del usuario.
      return await sendTo(sessionId, translate(useUIStore.getState().lang, 'plan.implementPrompt'))
    } catch (err) {
      toast.error(commandMessage(err))
      return false
    }
  }, [runtime, sendTo, sessions.setModeFor])

  // -- lectura por sesión -------------------------------------------------------

  const isBusy = useCallback((sessionId: string): boolean =>
    sessionId !== '' && runtime.store.getState().busySessions.has(sessionId), [runtime])

  /** Vista Normal: "cargando historial" se distingue de "vacía" para no
   * mostrar el home de forma transitoria (esqueleto de sesión). */
  const historyPhase = sessions.activeSession !== ''
    ? (sessions.historyPhases[sessions.activeSession] ?? 'unloaded')
    : 'loaded'
  const activeFolder = activeWorkRoot ? folderKey(activeWorkRoot, activeEngine) : null
  const activeGitStatus = activeFolder ? (projects.statusByRoot[activeFolder] ?? null) : null
  const activeGitError = activeFolder ? (projects.statusErrorByRoot[activeFolder] ?? null) : null

  // Normal keeps its historical semantics: a session with no explicit model
  // shows the global default as the effective choice.
  // Archiving or removing a project changes its conversations too: the list
  // follows at once instead of on the next action.
  const removeProject = useCallback(async (...args: Parameters<typeof projects.removeProject>) => {
    const done = await projects.removeProject(...args)
    if (done) await sessions.refreshSessions()
    return done
  }, [projects.removeProject, sessions.refreshSessions])

  const activeModel = useMemo(
    () => selectSessionModel(catalog.models, activeRecord) ?? catalog.models.find((model) => model.active) ?? null,
    [catalog.models, activeRecord],
  )

  return {
    status: connection.status,
    connectionEpoch: connection.epoch,
    processesCapability: connection.status?.capabilities.desktop_processes_v1 === true,
    processesIdentityCapability: connection.status?.capabilities.process_identity_v1 === true,
    runtime: runtime.store,
    engineGeneration,
    sessions: sessions.sessions,
    sessionsById: sessions.sessionsById,
    activeSession: sessions.activeSession,
    setActiveSession: sessions.setActiveSession,
    approvals: runtime.approvals,
    busySessionIds: runtime.busySessions,
    ready: connection.ready,
    refreshStatus: connection.refreshStatus,
    refreshSessions: sessions.refreshSessions,
    startEngine,
    shutdownEngine,
    restartEngine,
    createSession: sessions.createSession,
    prepareSession: sessions.prepareSession,
    ensureSessionReady: sessions.prepareSession,
    ensureHistoryLoaded: sessions.ensureHistoryLoaded,
    retryHistoryFor: sessions.retrySessionHistory,
    loadEarlierFor: sessions.loadEarlierHistory,
    retryHistory: () => sessions.retrySessionHistory(sessions.activeSession),
    send,
    sendTo,
    prepareAttachments,
    prepareAttachmentsFor,
    cancelAttachmentPreparation,
    cancelAttachmentPreparationFor,
    implementPlan: () => implementPlanFor(sessions.activeSession),
    implementPlanFor,
    cancelTurn,
    cancelTurnFor,
    steerTo: runtime.steerTurn,
    queueTo: runtime.queueMessage,
    resolveApproval: runtime.resolveApproval,
    providers: catalog.providers,
    models: catalog.models,
    catalogEngine: catalog.catalogEngine,
    catalogLoaded: catalog.catalogLoaded,
    sessionsLoaded: sessions.sessionsLoaded,
    sessionsError: sessions.sessionsError,
    catalogError: catalog.catalogError,
    activeModel,
    isBusy,
    refreshCatalog: catalog.refreshCatalog,
    discoverCatalog: catalog.discoverCatalog,
    refreshModels: catalog.refreshModels,
    useModel,
    useModelFor,
    selectSession: sessions.selectSession,
    deferTrustWarning: sessions.deferTrustWarning,
    // Un borrador guarda modo y permisos hasta que exista su sesión.
    setMode: (mode: string) => sessions.activeSession === ''
      ? Promise.resolve(useConversationDraftStore.getState().updateNormal({ mode }))
      : sessions.setMode(mode),
    setModeFor: sessions.setModeFor,
    setPermission: (profile: string) => sessions.activeSession === ''
      ? Promise.resolve(useConversationDraftStore.getState().updateNormal({ permissionProfile: profile as ConversationDraft['permissionProfile'] }))
      : sessions.setPermission(profile),
    openDraft,
    materializeDraft,
    startDraftSession,
    setPermissionFor: sessions.setPermissionFor,
    searchFiles: sessions.searchFiles,
    searchFilesFor: sessions.searchFilesFor,
    historyInfo: sessions.historyInfo,
    historyPhases: sessions.historyPhases,
    historyPhase,
    closedSessions: sessions.closedSessions,
    archivedSessions: sessions.archivedSessions,
    closeSession: sessions.closeSession,
    renameSession: sessions.renameSession,
    pinSession: sessions.pinSession,
    archiveSession: sessions.archiveSession,
    restoreSession: sessions.restoreSession,
    forkSession: sessions.forkSession,
    deleteSession: sessions.deleteSession,
    projects: projects.projects,
    archivedProjects: projects.archivedProjects,
    projectsError: projects.projectsError,
    refreshProjects: projects.refreshProjects,
    openProject: projects.openProject,
    updateProject: projects.updateProject,
    removeProject,
    deleteProject: projects.deleteProject,
    loadProjectStatus: projects.loadStatus,
    loadProjectIntelligence: projects.loadIntelligence,
    trustProject: projects.trustProject,
    projectStatusByRoot: projects.statusByRoot,
    projectStatusErrorByRoot: projects.statusErrorByRoot,
    projectIntelByRoot: projects.intelByRoot,
    activeProjectRoot,
    activeGitStatus,
    activeGitError,
  }
}

export type EngineSession = ReturnType<typeof useEngineSession>
