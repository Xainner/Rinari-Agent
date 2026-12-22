import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { dispatchAction, resolveContextualAction, type DesktopAction } from './services/actions'
import { bugReportUrl } from './services/support'
import { useDesktopShortcuts } from './hooks/useDesktopShortcuts'
import { platform } from './platform'
import { refreshNotificationSupport } from './services/notifications'
import { toast } from 'sonner'
import { warnUntrusted } from './features/projects/trustWarning'
import { ProjectOffersPrompt } from './features/connectors/ProjectOffersPrompt'
import { listenConnectorEvents } from './features/connectors/connectorStore'
import { IdCard, X } from 'lucide-react'
import { useNotificationCenter, type NotificationTarget } from './stores/notificationCenter'
import { I18nProvider, translate, type I18nKey } from './i18n'
import { commandMessage, engineApi, onEngineEvent, type TrustState } from './services/engine'
import { useConfirm } from './components/ui/useConfirm'
import { applyUpdate, checkForUpdates, downloadUpdate, onUpdateState, reportsUpdateError } from './services/updates'
import { useUIStore } from './stores/ui'
import { useBoardStore } from './stores/board'
import { useConversationDraftStore } from './stores/conversationDraft'
import { useEngineSession } from './features/engine/useEngineSession'
import { EngineProvider } from './features/engine/EngineContext'
import { useSessionHasContent } from './features/engine/sessionSelectors'
import SingleSessionView from './features/engine/SingleSessionView'
import PresenceStage from './features/presence/PresenceStage'
import { usePresenceStore } from './stores/presence'
import { requestComposerFocus } from './components/composer/focusComposer'
import BoardActivityController from './features/board/BoardActivityController'
import SkillLearnedNotifier from './features/skills/SkillLearnedNotifier'
import ScheduleForm from './features/schedules/ScheduleForm'
import ScheduleNotifier, { AGENCY_REVIEW_RULES_EVENT } from './features/schedules/ScheduleNotifier'
import SoundCoordinator from './features/sounds/SoundCoordinator'
import UpdateNotifier from './features/updates/UpdateNotifier'
import NotificationCenter from './features/notifications/NotificationCenter'
import { projectDisplayName } from './features/projects/workspaceModel'
import {
  collapseAllPanes,
  collapseFinishedPanes,
  collapseFocusedPane,
  expandAllPanes,
  expandPaneShortcut,
  markAllBoardResultsRead,
  requestTurnReveal,
  toggleFocusMode,
} from './features/board/boardCommands'
import { useBoardCounts, useProfilePanes } from './features/board/profilePanes'
import { markEverythingRead } from './features/notifications/attentionCommands'
import { signalOf, useSessionPendingStore, type SessionSignal } from './features/notifications/attentionIndicators'
import AppShell from './components/app-shell/AppShell'
import AppStatusBar from './components/app-shell/AppStatusBar'
import DockViewButtons from './components/app-shell/DockViewButtons'
import SessionWorkspace, { requestDockToggle } from './features/session/SessionWorkspace'
import { useTerminalStore } from './features/terminal/terminalStore'
import { AGENT_TAB } from './features/terminal/agentTab'
import { useSessionDockStore, viewForSurface, type DockSurface } from './stores/sessionDock'
import { useBoardAttentionStore } from './stores/boardAttention'
import { ProcessRuntimeProvider } from './features/processes/ProcessRuntimeProvider'
import { desktopApi } from './services/desktop'
import AppSidebar from './components/app-shell/AppSidebar'
import ChatHeader from './components/app-shell/ChatHeader'
import CommandPalette from './components/CommandPalette'
import EngineConsole from './features/engine/EngineConsole'
import WorkspaceView from './features/workspace/WorkspaceView'
import ProjectHome from './features/projects/ProjectHome'
import ProviderWizard from './features/providers/ProviderWizard'
import WelcomeDialog from './features/welcome/WelcomeDialog'
import ReviewExportDialog from './features/review/ReviewExportDialog'
import ContinueElsewhereDialog from './features/environments/ContinueElsewhereDialog'
import { engineOfLink, linkName } from './features/environments/continueElsewhere'
import { LOCAL_ENGINE, rememberSessionEngine } from './platform/environments'
import { useEnvironments } from './stores/environments'
import type { ContinuedView } from './components/app-shell/ChatHeader'
import type { ContinuedLink } from './types/protocol.generated'
import { welcomeSeen, markWelcomeSeen } from './features/welcome/welcomeState'
import StartupSplash from './components/StartupSplash'
import DesktopContextMenu from './components/app-shell/DesktopContextMenu'
import SelectionBar from './features/quote/SelectionBar'
import { switchToProfileOf, useProfileWorkspace } from './features/profiles/useProfileWorkspace'
import { useProfileMoves } from './features/profiles/useProfileMoves'
import { CreateProjectDialog } from './features/projects/CreateProjectDialog'
import { useCreateProjectStore } from './features/projects/createProjectStore'
import { PROJECT_PICKER_EVENT } from './components/composer/ProjectChip'
import { useAgencyStore, agencyTutorialSeen, markAgencyTutorialSeen } from './stores/agency'
import { useAgency } from './features/agency/useAgency'
import AgencyCard from './features/agency/AgencyCard'
import AgencySidebar from './features/agency/AgencySidebar'
import AgencyHome from './features/agency/AgencyHome'
import AgentForm from './features/agency/AgentForm'
import AgencyTutorial from './features/agency/AgencyTutorial'
import AgencySettings from './features/agency/AgencySettings'
import TeamForm from './features/agency/TeamForm'
import TeamBuilder from './features/agency/builder/TeamBuilder'
import OfficeView from './features/agency/OfficeView'
import type { AgencyAgent, AgencyTeam } from './features/agency/types'
import { enterAgencySession } from './features/agency/openAgencySession'
import { AgencyDataContext, officeDockKey } from './features/agency/AgencyData'
import { APP_VERSION } from './lib/channel'
import TemplatePicker from './features/agency/TemplatePicker'
import { AGENCY_OPEN_RUN_EVENT, type AgencyOpenRunDetail } from './features/agency/RulesView'
import { chainStopText } from './features/agency/chainStop'
import agencyHero from './assets/agency/agency-hero.webp'
import { useProfileStore } from './features/profiles/profileStore'
import ReconnectNotifier from './features/connectors/ReconnectNotifier'
import AutonomyNotifier from './features/presence/AutonomyNotifier'
import PresenceMoveOffer from './features/presence/PresenceMoveOffer'
import PresenceOutboxSender from './features/presence/PresenceOutbox'
import PresenceCopyKeeper from './features/presence/PresenceCopyKeeper'
import { useOrbBridge } from './features/orb/useOrbBridge'
import { useHandsFrame } from './features/hands/useHandsFrame'
import { latestTimeline } from './features/orb/orbView'
import CallBar from './features/conversation/CallBar'
import { useWakeWord } from './features/conversation/wake'

const BoardView = lazy(() => import('./features/board/BoardView'))
const SchedulesView = lazy(() => import('./features/schedules/SchedulesView'))
// Ajustes se carga al abrirlo (#91): el bloque principal pesaba 1,8 MB.
const SettingsView = lazy(() => import('./features/settings/SettingsView'))

// De package.json al compilar: fija en el código se quedó en 0.2.0 tras publicar
// la 0.2.1. `npm run release:bump` solo toca package.json y sus copias.

function App() {
  const view = useUIStore((s) => s.view)
  const lang = useUIStore((s) => s.lang)
  const setLang = useUIStore((s) => s.setLang)
  const { ask: confirm, dialog: confirmDialog } = useConfirm()
  // El estado de los conectores llega por eventos: se escucha desde el arranque (C3).
  useEffect(() => { listenConnectorEvents() }, [])
  const theme = useUIStore((s) => s.theme)
  const setTheme = useUIStore((s) => s.setTheme)
  const paletteOpen = useUIStore((s) => s.paletteOpen)
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen)
  const togglePalette = useUIStore((s) => s.togglePalette)
  const goChat = useUIStore((s) => s.goChat)
  const goNormal = useUIStore((s) => s.goNormal)
  const goBoard = useUIStore((s) => s.goBoard)
  const toggleBoards = useUIStore((s) => s.toggleBoards)
  const goEngine = useUIStore((s) => s.goEngine)
  const goSchedules = useUIStore((s) => s.goSchedules)
  const goWorkspace = useUIStore((s) => s.goWorkspace)
  const goProject = useUIStore((s) => s.goProject)
  const projectRoot = useUIStore((s) => s.projectRoot)
  const goSettings = useUIStore((s) => s.goSettings)
  const sidebarCollapsed = useUIStore((s) => s.sidebarCollapsed)
  const toggleSidebarCollapsed = useUIStore((s) => s.toggleSidebarCollapsed)
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen)
  const shortcutBindings = useUIStore((s) => s.shortcutBindings)

  const session = useEngineSession()
  const activeRecord = session.sessionsById[session.activeSession] ?? null
  // Perfil activo: listas, cambio de perfil y movimientos entre perfiles.
  useProfileWorkspace({
    ready: session.ready,
    activeRecord,
    refreshSessions: session.refreshSessions,
    refreshProjects: session.refreshProjects,
    openDraft: () => { session.openDraft(); goChat() },
  })
  const profileMoves = useProfileMoves(session.projects)
  // Booleano estable: decide si hay header sin suscribirse a cada token.
  const activeHasContent = useSessionHasContent(session.runtime, session.activeSession)
  // Sesiones distintas con aprobaciones pendientes (una sesión cuenta una vez).
  const attentionSessionCount = useMemo(
    () => new Set(session.approvals.map((item) => item.session_id).filter(Boolean)).size,
    [session.approvals],
  )
  const activeTitle = activeRecord?.title ?? null
  // La madre de una conversación hija (#40), para la miga de la cabecera.
  const motherRecord = activeRecord?.parent_session_id ? session.sessionsById[activeRecord.parent_session_id] ?? null : null
  const activeMother = motherRecord
    ? {
        id: motherRecord.id,
        title: motherRecord.title || translate(lang, 'sidebar.newChat'),
        brief: typeof activeRecord?.brief?.title === 'string' && activeRecord.brief.title !== activeTitle ? activeRecord.brief.title : null,
        onOpen: (id: string) => { void session.selectSession(id) },
      }
    : null
  // Seguida en otro entorno (E6b): de dónde vino y dónde siguió, con un clic si ese entorno está conectado.
  const environmentsNow = useEnvironments((state) => state.environments)
  const continuedView = (link: ContinuedLink | null | undefined): ContinuedView | null => {
    if (!link?.session_id) return null
    const engine = engineOfLink(environmentsNow, link)
    return {
      name: linkName(link) || translate(lang, 'errands.otherEnvironment'),
      onOpen: engine
        ? () => {
            rememberSessionEngine(link.session_id, engine)
            void session.selectSession(link.session_id)
          }
        : null,
    }
  }
  const activeContinued = activeRecord && (activeRecord.continued_from || activeRecord.continued_to)
    ? { from: continuedView(activeRecord.continued_from), to: continuedView(activeRecord.continued_to) }
    : null

  // Handoff `rinari code [path] [--session]`: misma sesión/proyecto.
  // Con path: project.open registra/deduplica y devuelve la sesión
  // recomendada del engine (nunca se inventa una paralela en Code).
  async function handleOpenProjectPath(path: string): Promise<boolean> {
    const opened = await session.openProject(path)
    if (!opened) return false
    // Una carpeta nueva sin confianza se pregunta ya, no después en su página;
    // mientras se pregunta, el aviso de «no confiado» espera la respuesta.
    const root = opened.project.root
    const release = session.deferTrustWarning(root)
    await session.refreshSessions()
    await session.refreshProjects()
    await session.selectSession(opened.session.id)
    void engineApi.projectIntelligence(root)
      .then(async (intel) => {
        if (intel.instructions.trusted) return
        const state = intel.instructions.trust_state
        if (!(await offerTrust(root, state))) warnUntrusted(root, state, `project-trust-${opened.project.id ?? root}`)
      })
      .catch(() => undefined)
      .finally(release)
    return true
  }

  /** Confiar habilita instrucciones, skills y plugins del proyecto: se pregunta. */
  async function offerTrust(root: string, state?: TrustState | null): Promise<boolean> {
    const ok = await confirm({
      title: translate(lang, 'project.trustTitle'),
      // Si ya confiaste y cambió su identidad, se dice eso y no «¿confías?» a secas.
      body: translate(lang, state === 'revalidation-required' ? 'project.trustChangedConfirm' : 'project.trustConfirm'),
      confirmLabel: translate(lang, 'project.trust'),
      cancelLabel: translate(lang, 'project.trustLater'),
    })
    if (ok) await session.trustProject(root)
    return ok
  }

  /** Borrado definitivo de un proyecto archivado: se dice cuántas conversaciones se van. */
  async function handleDeleteProject(id: string): Promise<void> {
    const count = await engineApi
      .sessions(undefined, true, id, undefined, 500)
      .then((result) => result.sessions.length)
      .catch(() => null)
    const ok = await confirm({
      title: translate(lang, 'project.deleteForever'),
      body: count === null
        ? translate(lang, 'project.deleteConfirm')
        : translate(lang, 'project.deleteConfirmCount', { n: count }),
      confirmLabel: translate(lang, 'project.deleteAction'),
      cancelLabel: translate(lang, 'common.cancel'),
    })
    if (!ok) return
    const deleted = await session.deleteProject(id)
    if (deleted === null) return
    await session.refreshSessions()
    toast.success(translate(lang, 'project.deleted'))
  }

  function confirmArchiveProject(): Promise<boolean> {
    return confirm({
      title: translate(lang, 'project.archive'),
      body: translate(lang, 'project.archiveConfirm'),
      confirmLabel: translate(lang, 'project.archiveAction'),
      cancelLabel: translate(lang, 'common.cancel'),
    })
  }

  async function handleDeleteSession(id: string, cascade: boolean): Promise<void> {
    const result = await session.deleteSession(id, cascade)
    if (!result) return
    const c = result.cascade
    if (cascade && c.queue_dropped + c.checkpoints_removed + c.artifacts_removed > 0) {
      toast.success(
        translate(lang, 'sidebar.deletedCascade', {
          queue: c.queue_dropped,
          checkpoints: c.checkpoints_removed,
          artifacts: c.artifacts_removed,
        }),
      )
    } else {
      toast.success(translate(lang, 'sidebar.deleted'))
    }
    void session.refreshProjects()
  }

  // Lo que el host puede notificar de verdad se pregunta una vez al arrancar;
  // hasta entonces el ajuste lo muestra como no disponible.
  useEffect(() => {
    void refreshNotificationSupport()
  }, [])

  // El menú nativo, la bandeja y los diálogos de main siguen el idioma de la
  // interfaz. Un host sin esta intención (versiones anteriores) se ignora.
  useEffect(() => {
    void platform().app.setLanguage(lang).catch(() => undefined)
  }, [lang])

  // `rinari desktop` en frío llega antes de que el Engine esté listo: abrir
  // entonces fallaba con «engine is not running» y luego funcionaba. La
  // petición espera a `session.ready`; si llegan varias, vale la última.
  type OpenRequest = { project: string | null; session: string | null }
  const pendingOpen = useRef<OpenRequest | null>(null)
  const openWhenReady = useRef<(request: OpenRequest) => void>(() => {})
  openWhenReady.current = (request) => {
    if (!session.ready) {
      pendingOpen.current = request
      return
    }
    void (async () => {
      try {
        if (request.session) {
          await session.selectSession(request.session)
          goChat()
          return
        }
        if (request.project) {
          if (await handleOpenProjectPath(request.project)) goChat()
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err))
      }
    })()
  }
  useEffect(() => {
    if (!session.ready || !pendingOpen.current) return
    const request = pendingOpen.current
    pendingOpen.current = null
    openWhenReady.current(request)
  }, [session.ready])

  useEffect(() => {
    let unlisten: (() => void) | undefined
    void engineApi
      .initialOpenRequest()
      .then((request) => {
        if (request.project || request.session) openWhenReady.current(request)
      })
      .catch(() => {})
    void platform()
      .events.onOpenRequest((request) => openWhenReady.current(request))
      .then((stop) => {
        unlisten = stop
      })
    return () => unlisten?.()
  }, [])

  // El motor arranca solo al abrir la app: Rinari nunca parece "apagado".
  // El footer + EngineConsole conservan el estado real y el reintento.
  const autoStarted = useRef(false)
  useEffect(() => {
    const tr = (key: I18nKey, vars?: Record<string, string | number>) => translate(lang, key, vars)
    let stop: (() => void) | undefined
    let active = true
    let previous: Parameters<typeof reportsUpdateError>[0] = null
    // Se pregunta con el diálogo de la app (antes era uno nativo, sin estilo);
    // main ya no vuelve a preguntar.
    const confirmAndApply = () =>
      void confirm({
        title: tr('update.applyTitle'),
        body: tr('update.applyDetail'),
        confirmLabel: tr('update.restartAction'),
        cancelLabel: tr('common.cancel'),
      }).then((ok) => {
        if (ok) void applyUpdate().catch((error) => toast.error(commandMessage(error)))
      })
    void onUpdateState((state) => {
      const before = previous
      previous = state.phase
      if (state.phase === 'downloading') {
        const percent = Math.max(0, Math.min(100, Math.round(state.progress?.percent ?? 0)))
        toast.loading(tr('update.downloading', { percent }), { id: 'rinari-update' })
      } else if (state.phase === 'downloaded') {
        toast(tr('update.ready', { v: state.available_version ?? '' }), {
          id: 'rinari-update',
          description: state.unsigned ? tr('update.unsigned') : undefined,
          action: { label: tr('update.install'), onClick: confirmAndApply },
        })
        // `rinari update` con la app abierta: pregunta sin esperar al toast.
        if (state.prompt) confirmAndApply()
      } else if (state.phase === 'error' && reportsUpdateError(before)) {
        toast.error(tr('update.failed', { detail: state.message ?? tr('update.unknownError') }), { id: 'rinari-update' })
      }
    }).then((unsubscribe) => {
      if (active) stop = unsubscribe
      else unsubscribe()
    })
    return () => {
      active = false
      stop?.()
    }
  }, [lang, confirm])

  useEffect(() => {
    if (!autoStarted.current) {
      autoStarted.current = true
      void session.startEngine()
      // Auto-update silencioso estilo Hermes: solo avisa si hay versión.
      // App vive fuera del I18nProvider: se usa translate() con el idioma actual.
      const tr = (key: I18nKey, vars?: Record<string, string | number>) =>
        translate(lang, key, vars)
      // Avanzado → Actualizaciones puede apagar la búsqueda al abrir.
      void (useUIStore.getState().autoCheckUpdates ? checkForUpdates() : Promise.resolve(null))
        .then((found) => {
          if (!found) return
          toast(tr('update.available', { v: found.version }), {
            description: found.unsigned ? tr('update.unsigned') : undefined,
            action: {
              label: tr('update.download'),
              onClick: () => {
                void downloadUpdate().catch((err: unknown) =>
                  toast.error(
                    tr('update.failed', {
                      detail: err instanceof Error ? err.message : String(err),
                    }),
                  ),
                )
              },
            },
          })
        })
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Alta guiada: motor listo, catálogo sano y sin proveedores → wizard una vez.
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardSnoozed, setWizardSnoozed] = useState(false)
  // Solicitud explícita de abrir el inspector de procesos de la sesión activa.
  const [processesSignal, setProcessesSignal] = useState(0)
  // Aviso de degradación bajo la barra: se cierra con la × y no vuelve hasta
  // que el error cambie. Cada uno queda además en la campana (Sistema).
  const [dismissedBanner, setDismissedBanner] = useState<string | null>(null)
  const [shellOpened, setShellOpened] = useState(false)
  const bannerError = session.sessionsError ?? session.catalogError
  useEffect(() => {
    if (bannerError === null) return
    const key = session.sessionsError !== null ? 'startup.sessionsDegraded' : 'startup.catalogDegraded'
    useNotificationCenter.getState().push({
      id: `system:${key}:${bannerError}`,
      module: 'system',
      title: translate(lang, key, { detail: bannerError }),
      titleKey: key,
      titleParams: { detail: bannerError },
      tone: 'warning',
      target: session.sessionsError !== null ? undefined : { kind: 'providers' },
    })
  }, [bannerError, session.sessionsError, lang])
  // Primer uso (#71): la bienvenida va antes de conectar el proveedor.
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  useEffect(() => {
    if (
      session.ready &&
      session.catalogLoaded &&
      !session.catalogError &&
      session.providers.length === 0 &&
      !wizardSnoozed
    ) {
      if (!welcomeSeen()) setWelcomeOpen(true)
      else setWizardOpen(true)
    }
  }, [session.ready, session.catalogLoaded, session.catalogError, session.providers.length, wizardSnoozed])

  useDesktopShortcuts(shortcutBindings, (action) => {
    if (action === 'palette') togglePalette()
    if (action === 'settings') goSettings()
    if (action === 'sidebar') toggleSidebarCollapsed()
    if (action === 'sidePanel') toggleDock()
    if (action === 'boards') toggleBoards()
    if (action === 'flows') openFlow()
    if (action === 'newChat') dispatchAction('new-chat')
    // Colapso/expansión solo actúan en Boards; en otras vistas no hacen nada.
    if (action === 'collapsePane') dispatchAction('collapse-pane')
    if (action === 'expandPane') dispatchAction('expand-pane')
    // Abre el chip de proyecto del composer enfocado, si es una conversación nueva (#42).
    if (action === 'projectPicker') window.dispatchEvent(new Event(PROJECT_PICKER_EVENT))
    // Boards: el siguiente panel que te necesita; fuera de Boards no hace nada.
    if (action === 'nextNeedsYou' && view === 'board') dispatchAction('board-next-needs-you')
  })

  const desktopActionRef = useRef<(action: DesktopAction) => void>(() => {})
  /** Acciones del board (alta/baja de paneles); las registra BoardView cuando existe. */
  const boardActionsRef = useRef<{ addPane: () => void; removePane: () => void }>({ addPane: () => {}, removePane: () => {} })
  // The board of the active profile: the sidebar's marks, the side panel's
  // target and the count on the switch only follow the panes that can be seen.
  const boardPanes = useProfilePanes({ sessionsById: session.sessionsById, projects: session.projects })
  const boardFocusedPaneId = useBoardStore((s) => s.focusedPaneId)
  const boardAddPane = useBoardStore((s) => s.addPane)
  const boardFocusPane = useBoardStore((s) => s.focusPane)
  const boardSessionIds = useMemo(() => new Set(boardPanes.map((pane) => pane.sessionId)), [boardPanes])
  const boardCounts = useBoardCounts(boardPanes)
  /**
   * Señal por sesión para el sidebar, de **todas** las conversaciones (#33):
   * te necesita, falló o resultado sin leer. Sale de la misma cuenta que el
   * número de la barra de tareas.
   */
  const pendingBySession = useSessionPendingStore((state) => state.bySession)
  const signalBySession = useMemo(() => {
    const out: Record<string, SessionSignal> = {}
    for (const [id, pending] of Object.entries(pendingBySession)) {
      const signal = signalOf(pending)
      if (signal) out[id] = signal
    }
    return out
  }, [pendingBySession])
  const boardLabelFor = (id: string) => {
    const record = session.sessionsById[id]
    // Las conversaciones de la Agency no están en la lista de Rinari.
    if (!record && useAgencyStore.getState().sessionLabels[id]) return useAgencyStore.getState().sessionLabels[id]
    return record?.title || (record?.project_root ? projectDisplayName(record.project_root) : null) || translate(lang, 'sidebar.newChat')
  }
  const focusedBoardPane = boardPanes.find((pane) => pane.paneId === boardFocusedPaneId) ?? null

  // Destino del dock: una sola regla para barra superior, acciones, menú y
  // paleta. En Boards es el panel enfocado y **nunca** todos los docks
  // montados; en Normal, la sesión activa.
  const dockTargetSessionId = (view === 'board' ? focusedBoardPane?.sessionId : session.activeSession) || null
  // «Oye Rinari»: llama a Presencia, o al chat que se está mirando si no la hay.
  useWakeWord(dockTargetSessionId)
  // Los botones de las vistas solo aparecen con una conversación de verdad:
  // no en la pantalla de inicio, en una conversación nueva sin enviar, en
  // Ajustes ni en las demás pantallas sin sesión (#47).
  // Rinari Agency: en el chat directo de un agente los botones están desde el
  // principio, aunque esté vacío («Reglas» importa antes del primer mensaje).
  const activeIsAgentChat = useAgencyStore((s) => Boolean(session.activeSession && (s.agentSessions[session.activeSession] || s.postSessions[session.activeSession])))
  const dockButtonsSessionId = view === 'board' ? focusedBoardPane?.sessionId || null : view === 'chat' && (activeHasContent || activeIsAgentChat) ? session.activeSession || null : null
  /**
   * Botón de una vista del panel lateral (barra de título, atajo, menú o
   * paleta): la abre o la cierra en la sesión destino. Desde un atajo, con el
   * mosaico lleno, ocupa el sitio de la última (la barra pregunta cuál).
   */
  const toggleDockSurface = useCallback(
    (surface: DockSurface) => {
      if (!dockTargetSessionId) return
      const store = useSessionDockStore.getState()
      const { view } = viewForSurface(surface)
      if (store.toggleView(dockTargetSessionId, view) === 'full') store.openView(dockTargetSessionId, view)
    },
    [dockTargetSessionId],
  )
  /**
   * El Flujo es una vista del panel lateral (#43): el atajo, el menú y «Ver
   * flujo» la abren en la sesión destino (o en la que se indica), sin cerrarla
   * si ya está abierta. Desde una pantalla sin sesión se vuelve a Normal.
   */
  const openFlow = useCallback((sessionId?: string) => {
    const target = sessionId ?? dockTargetSessionId
    if (!target) return
    if (view !== 'chat' && view !== 'board') goNormal()
    useSessionDockStore.getState().openView(target, 'flow')
  }, [dockTargetSessionId, goNormal, view])
  /** Ctrl+B: oculta o vuelve a mostrar el panel lateral sin cerrar sus vistas. */
  const toggleDock = useCallback(() => {
    if (dockTargetSessionId) requestDockToggle({ sessionId: dockTargetSessionId })
  }, [dockTargetSessionId])
  // El layout del dock se guarda por Engine home + sesión: la identidad estable
  // viene del hello (`home_id`), nunca del instance id que cambia al arrancar.
  const homeId = session.status?.home_id ?? null
  useEffect(() => {
    useSessionDockStore.getState().setHomeId(homeId)
    // Los recibos de lectura también son de ese home (plan-boards C12).
    useBoardAttentionStore.getState().setHomeId(homeId)
    // El alcance de Flujos es un id del Engine (proyecto o sesión) y se guarda
    // por el mismo motivo: en otro home ese id no existe o es otra cosa.
    useUIStore.getState().setFlowHomeId(homeId)
  }, [homeId])
  /** Elegir una sesión desde sidebar/paleta: en Boards enfoca o añade su panel; en Normal la selecciona. */
  const schedulesEnabled = session.status?.capabilities.scheduled_tasks_v1 === true
  const chooseSession = (id: string) => {
    if (view === 'board') {
      const existing = useBoardStore.getState().paneForSession(id)
      if (existing) boardFocusPane(existing.paneId)
      else boardAddPane(id, { focus: true })
      return
    }
    void session.selectSession(id)
    goChat()
  }
  // -- Rinari Agency (A1) ---------------------------------------------------------
  // Un espacio aparte: con la Agency abierta cambia la barra lateral entera y
  // la vista Normal muestra sus páginas. Sin `agency_agents_v1` no se ofrece.
  const agencyEnabled = session.status?.capabilities.agency_agents_v1 === true
  const agencySpace = useAgencyStore((s) => s.space)
  const agencyPage = useAgencyStore((s) => s.page)
  // A2: equipos, oficinas y pizarra (agency_teams_v1).
  const teamsEnabled = agencyEnabled && session.status?.capabilities.agency_teams_v1 === true
  const agency = useAgency(agencyEnabled, teamsEnabled, agencyEnabled && session.status?.capabilities.agency_board_v2 === true)
  // The teams as they are now, for listeners that subscribe once (a cut chain names its team).
  const agencyTeamsRef = useRef(agency.teams)
  agencyTeamsRef.current = agency.teams
  const activeProfileId = useProfileStore((s) => s.activeId)
  const [agencyTutorialOpen, setAgencyTutorialOpen] = useState(false)
  // agency_audit_v1: templates, Souls for agents, archived agents, rule destinations.
  const agencyAuditEnabled = agencyEnabled && session.status?.capabilities.agency_audit_v1 === true
  const [templatesOpen, setTemplatesOpen] = useState(false)
  // «Arma tu equipo con Rinari» (agency_team_builder_v1): describir, revisar y crear un equipo entero.
  const builderEnabled = teamsEnabled && session.status?.capabilities.agency_team_builder_v1 === true
  const buildTeam = (templateId?: string) => {
    useAgencyStore.getState().buildTeam(templateId)
    goChat()
  }
  const inAgency = agencyEnabled && agencySpace === 'agency'
  const enterAgency = () => {
    // La conversación de Rinari que estaba abierta al entrar: se recupera al salir.
    useAgencyStore.getState().rememberRinari(session.activeSession || null)
    useAgencyStore.getState().enter()
    goChat()
    if (!agencyTutorialSeen(activeProfileId)) setAgencyTutorialOpen(true)
  }
  const leaveAgency = () => {
    useAgencyStore.getState().leave()
    const previous = useAgencyStore.getState().returnTo
    if (previous && session.sessionsById[previous]) void session.selectSession(previous)
    else session.openDraft()
    goChat()
  }
  // Las conversaciones de agentes vistas eran del perfil anterior.
  useEffect(() => {
    // The conversation already open in the new profile keeps its mark: its
    // session.open may have answered before this effect ran.
    useAgencyStore.getState().clearAgentRows([session.activeSession])
  }, [activeProfileId])
  const openAgentChat = (agent: AgencyAgent) => {
    useAgencyStore.getState().openAgent(agent.id)
    if (agent.session_id) void session.selectSession(agent.session_id)
    goChat()
  }
  const openOffice = (team: AgencyTeam) => {
    useAgencyStore.getState().openOffice(team.id)
    goChat()
  }
  const openPost = (team: AgencyTeam, agentId: string) => {
    const post = team.posts.find((item) => item.agent_id === agentId)
    useAgencyStore.getState().openPost(team.id, agentId)
    if (post) void session.selectSession(post.session_id)
    goChat()
  }
  const activeAgentId = agencyPage.kind === 'agent' || agencyPage.kind === 'edit-agent' ? agencyPage.agentId : null
  const editingAgent = agencyPage.kind === 'edit-agent' ? agency.agents.find((item) => item.id === agencyPage.agentId) ?? null : null
  const activeTeamId = agencyPage.kind === 'office' || agencyPage.kind === 'post' || agencyPage.kind === 'edit-team' ? agencyPage.teamId : null
  const activeTeam = activeTeamId ? agency.teams.find((item) => item.id === activeTeamId) ?? null : null
  const agencyData = useMemo(
    () => ({ agents: agency.agents, teams: agency.teams, status: agency.status, halted: agency.halted, reload: agency.reload }),
    [agency.agents, agency.teams, agency.status, agency.halted, agency.reload],
  )
  // El chat de un agente (directo o su puesto en un equipo): la barra de título
  // dice de quién es desde el primer momento, y el chat vacío lo saluda él, no Rinari.
  const chatAgentId = inAgency && (agencyPage.kind === 'agent' || agencyPage.kind === 'post') ? agencyPage.agentId : null
  const chatAgent = chatAgentId ? agency.agents.find((item) => item.id === chatAgentId) ?? null : null
  const chatTeam = agencyPage.kind === 'post' ? activeTeam : null
  const chatAgentLabel = chatAgent ? (chatTeam ? `${chatAgent.name} · ${chatTeam.name}` : chatAgent.name) : null
  const agencyPersona = chatAgent && session.activeSession
    ? {
        sessionId: session.activeSession,
        art: agencyHero,
        title: translate(lang, 'agency.chat.emptyTitle', { name: chatAgent.name }),
        subtitle: chatTeam
          ? translate(lang, 'agency.chat.emptyPost', { team: chatTeam.name })
          : chatAgent.role?.trim() || translate(lang, 'agency.chat.emptyCopy'),
        // The composer names the agent and shows its effort and model (A9).
        agentName: chatAgent.name,
        agentEffort: chatAgent.reasoning_effort ?? null,
        agentModel: chatAgent.model ?? null,
        // D-32: stopped, only what the owner writes runs; the chat says so.
        halted: agency.halted,
      }
    : undefined
  /** Abre lo que señala un aviso (la campana, «Mientras no estabas», «Su día»). */
  const openNotificationTarget = (target: NotificationTarget) => {
    if (target.kind === 'session') {
      // De otro perfil: primero ese perfil (#34).
      void switchToProfileOf(session.sessionsById[target.sessionId]?.rinari_profile_id).then(() => {
        // Una conversación de la Agency se abre dentro de la Agency.
        if (enterAgencySession(target.sessionId, session.activeSession || null)) {
          void session.selectSession(target.sessionId)
          goChat()
        } else chooseSession(target.sessionId)
        if (target.turnId) requestTurnReveal({ sessionId: target.sessionId, turnId: target.turnId })
      }).catch((error) => toast.error(commandMessage(error)))
    }
    else if (target.kind === 'agency-rules') {
      window.dispatchEvent(new CustomEvent(AGENCY_REVIEW_RULES_EVENT, { detail: { agentId: target.agentId } }))
    }
    else if (target.kind === 'agency-office') {
      if (useAgencyStore.getState().space !== 'agency') useAgencyStore.getState().rememberRinari(session.activeSession || null)
      useAgencyStore.getState().openOffice(target.teamId)
      goChat()
    }
    else if (target.kind === 'schedules') goSchedules()
    else if (target.kind === 'providers') goSettings('providers')
    else if (target.kind === 'update') goSettings('about')
    else if (target.kind === 'connector') useUIStore.getState().openConnector(target.name)
    else if (target.skill) useUIStore.getState().openSkill(target.skill)
    else goSettings('skills')
  }
  // -- Presencia: la conversación continua con Rinari -------------------------------
  const presenceSupported = session.status?.capabilities.presence_v1 === true
  const presenceEnabled = usePresenceStore((state) => state.enabled)
  const presenceId = usePresenceStore((state) => state.sessionId)
  const presenceFull = usePresenceStore((state) => state.full)
  // Vive en un solo entorno (E6b): se pregunta a cada uno conectado que conoce el modo.
  const presenceEngines = environmentsNow
    .filter((item) => item.state === 'ready' && item.capabilities.presence_v1 === true)
    .map((item) => item.engine)
    .join(' ')
  useEffect(() => {
    // Un Engine anterior no tiene el modo: no se ofrece nada.
    const engines = presenceEngines ? presenceEngines.split(' ') : presenceSupported ? [LOCAL_ENGINE] : []
    void usePresenceStore.getState().load(engines).catch(() => undefined)
  }, [presenceSupported, presenceEngines, homeId])
  // Con el modo encendido la app se abre en ella (una vez por conexión, y al encenderlo).
  const presenceOpened = useRef<string | null>(null)
  useEffect(() => {
    if (!presenceEnabled || !presenceId) { presenceOpened.current = null; return }
    if (presenceOpened.current === presenceId || inAgency) return
    presenceOpened.current = presenceId
    void session.selectSession(presenceId)
  }, [presenceEnabled, presenceId, inAgency])
  const openPresence = () => {
    if (!presenceId) return
    void session.selectSession(presenceId)
    goChat()
  }
  /**
   * Ctrl+Mayús+Espacio dentro de la app (idea-presencia §3.4): «Rinari» en el
   * panel lateral del chat que se está mirando, con su caja lista para escribir.
   * Sin chat, o en su propia conversación, la trae al frente.
   */
  const togglePresencePanel = () => {
    if (!presenceEnabled || !presenceId) {
      toast.info(translate(lang, 'presence.side.off'))
      return
    }
    const target = dockTargetSessionId
    if (!target || target === presenceId) {
      openPresence()
      requestComposerFocus(presenceId)
      return
    }
    const dock = useSessionDockStore.getState()
    const layout = dock.layoutFor(target)
    const open = layout.visible && layout.views.includes('presence')
    if (open) {
      dock.toggleView(target, 'presence')
      requestComposerFocus(target)
      return
    }
    dock.openView(target, 'presence')
    // La caja de su conversación existe cuando la vista ya se montó.
    window.setTimeout(() => requestComposerFocus(presenceId), 60)
  }
  // El orbe en el escritorio (idea-orbe.md §3): ve a Presencia y hace lo que se le pide en la burbuja.
  useOrbBridge(session, () => {
    const id = usePresenceStore.getState().sessionId
    if (!id) return
    void session.selectSession(id)
    goChat()
  }, {
    // Lo que espera en un chat se abre en ese chat (plan 0.4.6 §11.1).
    openChat: (sessionId) => openNotificationTarget({ kind: 'session', sessionId }),
    titleOf: boardLabelFor,
  })
  // «Rinari está usando tu PC» (idea-orbe.md §4.5): el marco en cada pantalla y «Detener».
  useHandsFrame(session)
  const presenceActive = !inAgency && view === 'chat' && presenceEnabled && presenceId !== null && session.activeSession === presenceId
  const presenceFullActive = presenceActive && presenceFull
  useEffect(() => {
    useUIStore.getState().setSidebarHidden(presenceFullActive)
    return () => useUIStore.getState().setSidebarHidden(false)
  }, [presenceFullActive])
  const presenceChat = (id: string) => {
    const root = session.sessionsById[id]?.project_root
    const since = latestTimeline(session.runtime.getState().timelines, id)?.startedAt ?? null
    return { id, title: boardLabelFor(id), project: root ? projectDisplayName(root) : null, since }
  }
  const presenceWorking = [...(session.busySessionIds ?? [])].filter((id) => id !== presenceId).map(presenceChat)
  const presenceWaiting = Object.keys(signalBySession)
    .filter((id) => id !== presenceId && signalBySession[id] === 'needs_you')
    .map(presenceChat)
  // Un puesto es una conversación como el chat directo; la oficina y las fichas no.
  const agencyMain = inAgency && view === 'chat' && agencyPage.kind !== 'agent' && agencyPage.kind !== 'post'
  const stopAllAgents = async () => {
    const ok = await confirm({
      title: translate(lang, 'agency.stopAll.title'),
      body: translate(lang, 'agency.stopAll.body'),
      confirmLabel: translate(lang, 'agency.stopAll.confirm'),
      cancelLabel: translate(lang, 'agency.settings.cancel'),
    })
    if (!ok) return
    try {
      const result = await engineApi.agencyStopAll()
      toast.success(translate(lang, 'agency.stopAll.done', { turns: result.cancelled_turns, rules: result.paused_rules }), {
        description: translate(lang, 'agency.stopAll.board', { errands: result.blocked_errands ?? 0 }),
      })
      void agency.reload()
    } catch (error) {
      toast.error(commandMessage(error))
    }
  }
  // D-2: una cadena de la oficina que el Engine paró se dice, con el porqué.
  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    void onEngineEvent((event) => {
      if (event.event !== 'agency.chain.stopped') return
      const payload = event.payload as { reason?: string; detail?: string; team_id?: string; chain_id?: string } | undefined
      const why = chainStopText(payload, (key, vars) => translate(lang, key, vars))
      const teamId = typeof payload?.team_id === 'string' ? payload.team_id : null
      const team = teamId ? agencyTeamsRef.current.find((item) => item.id === teamId) ?? null : null
      const open = teamId ? () => { useAgencyStore.getState().openOffice(teamId); goChat() } : undefined
      const title = team ? translate(lang, 'agency.chain.stoppedIn', { team: team.name }) : translate(lang, 'agency.chain.stopped')
      toast.warning(title, {
        description: why,
        duration: 15_000,
        action: open ? { label: translate(lang, 'agency.chain.see'), onClick: open } : undefined,
      })
      // The bell keeps it (the toast goes away): in the profile of that team.
      void (team
        ? Promise.resolve(team.rinari_profile_id)
        : teamId ? engineApi.agencyTeam(teamId).then((result) => result.team.rinari_profile_id).catch(() => null) : Promise.resolve(null)
      ).then((profileId) => useNotificationCenter.getState().push({
        id: payload?.chain_id ? `chain:${payload.chain_id}` : undefined,
        module: 'agency',
        title,
        body: why,
        tone: 'warning',
        target: teamId ? { kind: 'agency-office', teamId } : undefined,
        profileId,
      }))
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    })
    return () => {
      disposed = true
      stop?.()
    }
  }, [lang])
  // D-11: una clave pegada en el chat de un agente ya salió; se dice y se recomienda cambiarla.
  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    void onEngineEvent((event) => {
      if (event.event !== 'agency.secret_pasted') return
      toast.warning(translate(lang, 'agency.secretPasted.title'), { description: translate(lang, 'agency.secretPasted.body'), duration: 20_000 })
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    })
    return () => {
      disposed = true
      stop?.()
    }
  }, [lang])
  const agentSessions = useAgencyStore((s) => s.agentSessions)
  const postSessions = useAgencyStore((s) => s.postSessions)
  // A rule's run opens its conversation inside the Agency, as that agent's (A1).
  useEffect(() => {
    const openRun = (event: Event) => {
      const detail = (event as CustomEvent<AgencyOpenRunDetail>).detail
      if (!detail?.sessionId) return
      if (useAgencyStore.getState().space !== 'agency') useAgencyStore.getState().rememberRinari(session.activeSession || null)
      useAgencyStore.getState().markAgentRows([detail.sessionId])
      useAgencyStore.getState().openAgent(detail.agentId)
      void session.selectSession(detail.sessionId)
      goChat()
    }
    window.addEventListener(AGENCY_OPEN_RUN_EVENT, openRun)
    return () => window.removeEventListener(AGENCY_OPEN_RUN_EVENT, openRun)
  })
  // «Revisar» en el aviso de una regla propuesta: el chat del agente con «Reglas» abierta.
  useEffect(() => {
    const review = (event: Event) => {
      const agentId = (event as CustomEvent<{ agentId: string }>).detail?.agentId
      const agent = agency.agents.find((item) => item.id === agentId)
      if (!agent?.session_id) return
      if (useAgencyStore.getState().space !== 'agency') useAgencyStore.getState().rememberRinari(session.activeSession || null)
      openAgentChat(agent)
      useSessionDockStore.getState().openView(agent.session_id, 'rules')
    }
    window.addEventListener(AGENCY_REVIEW_RULES_EVENT, review)
    return () => window.removeEventListener(AGENCY_REVIEW_RULES_EVENT, review)
  })

  const openInBoard = (id: string) => {
    const existing = useBoardStore.getState().paneForSession(id)
    if (existing) boardFocusPane(existing.paneId)
    else boardAddPane(id, { focus: true })
    goBoard()
  }

  useEffect(() => {
    const handle = (action: DesktopAction) => {
      switch (action) {
        case 'new-chat': {
          // Contextual: en Boards abre "Añadir panel" (lo cablea el store del board).
          if (resolveContextualAction('new', { view }) === 'add-pane') { boardActionsRef.current.addPane(); break }
          // Un borrador: la sesión se crea con el primer mensaje. Dentro de un
          // proyecto (su conversación o su borrador) la nueva es de ese proyecto.
          const projectId = activeRecord
            ? activeRecord.project_id ?? null
            : useConversationDraftStore.getState().normal?.projectId ?? null
          session.openDraft(projectId); goChat(); break
        }
        case 'view-normal': goNormal(); break
        case 'view-boards': goBoard(); break
        case 'view-flows': openFlow(); break
        case 'toggle-boards': toggleBoards(); break
        case 'collapse-pane': if (view === 'board') collapseFocusedPane(); break
        case 'expand-pane': if (view === 'board') expandPaneShortcut(); break
        case 'collapse-all-panes': collapseAllPanes(); break
        case 'expand-all-panes': expandAllPanes(); break
        case 'collapse-finished-panes': {
          const result = collapseFinishedPanes()
          if (result.outcome === 'focus-mode') toast.info(translate(lang, 'board.toolbar.collapseFinishedFocusMode'))
          else if (result.outcome === 'nothing') toast.info(translate(lang, 'board.toolbar.nothingToCollapse'))
          else toast.success(result.count === 1 ? translate(lang, 'board.toolbar.collapsedFinishedOne') : translate(lang, 'board.toolbar.collapsedFinished', { n: result.count }))
          break
        }
        case 'toggle-focus-mode': goBoard(); toggleFocusMode(); break
        case 'mark-all-board-results-read': markAllBoardResultsRead(); break
        case 'mark-all-read': markEverythingRead(); break
        case 'open-folder': useCreateProjectStore.getState().openWith(); break
        case 'close-session': {
          // Contextual: en Boards quita el panel enfocado sin cerrar su sesión.
          if (resolveContextualAction('close', { view }) === 'remove-pane') { boardActionsRef.current.removePane(); break }
          // La conversación de Presencia no se cierra: se apaga el modo en Ajustes.
          if (session.activeSession && session.activeSession !== usePresenceStore.getState().sessionId) void session.closeSession(session.activeSession)
          break
        }
        case 'settings': goSettings(); break
        case 'presence-settings': goSettings('presence'); break
        case 'presence-panel': togglePresencePanel(); break
        case 'presence-browser': {
          const id = usePresenceStore.getState().sessionId
          if (!id) break
          void session.selectSession(id)
          goChat()
          useSessionDockStore.getState().openView(id, 'browser')
          break
        }
        case 'appearance': goSettings('appearance'); break
        case 'about': goSettings('about'); break
        case 'report-bug':
          void platform().opener.openUrl(bugReportUrl(APP_VERSION, session.status, translate(lang, 'settings.about.issueTemplate')))
            .catch(error => toast.error(commandMessage(error)))
          break
        case 'engine': goEngine(); break
        case 'schedules': if (schedulesEnabled) goSchedules(); break
        case 'sidebar': toggleSidebarCollapsed(); break
        // Las tres superficies del dock comparten destino y semántica: abrir,
        // cambiar de pestaña o cerrar según lo que ya esté visible. El
        // navegador es otra superficie del panel de la sesión, no una ventana
        // aparte (documento 03 §1), y «Panel de Workspace» es la pestaña del
        // dock, no la vista global.
        case 'files': toggleDockSurface('files'); break
        case 'browser': toggleDockSurface('browser'); break
        case 'workspace-panel': toggleDockSurface('changes'); break
        case 'side-panel': toggleDock(); break
        case 'terminal': toggleDockSurface('terminal'); break
        case 'commands': setPaletteOpen(true); break
        case 'processes':
          if (session.activeSession) {
            goChat()
            if (session.status?.capabilities.desktop_terminal_v1 === true) {
              // Los procesos viven en la pestaña «Rinari» del panel Terminal.
              useTerminalStore.getState().select(session.activeSession, AGENT_TAB)
              requestDockToggle({ sessionId: session.activeSession, surface: 'terminal' })
            } else {
              setProcessesSignal((value) => value + 1)
            }
          }
          break
        case 'undo': case 'redo': document.execCommand(action); break
        case 'updates': goSettings('about'); void checkForUpdates().then(found => {
          if (!found) { toast.success(translate(lang, 'update.upToDate')); return }
          toast(translate(lang, 'update.available', { v: found.version }), {
            description: found.unsigned ? translate(lang, 'update.unsigned') : undefined,
            action: { label: translate(lang, 'update.download'), onClick: () => void downloadUpdate().catch(error => toast.error(commandMessage(error))) },
          })
        }).catch(error => toast.error(commandMessage(error))); break
      }
    }
    desktopActionRef.current = handle
  })

  useEffect(() => {
    const local = (event: Event) => desktopActionRef.current((event as CustomEvent<DesktopAction>).detail)
    window.addEventListener('rinari-action', local)
    const native = platform().events.onMenuAction((action) => desktopActionRef.current(action as DesktopAction))
    return () => { window.removeEventListener('rinari-action', local); void native.then(stop => stop()) }
  }, [])

  // El shell abre cuando el engine está usable. Sesiones y catálogo son
  // subsistemas independientes: si fallan, se degradan con retry local.
  // Abierto una vez, se queda: main reinicia el Engine al cambiar de servidor,
  // reconecta solo y avisa si se cae, y la pantalla de arranque taparía
  // Ajustes, justo donde se vuelve a este equipo. Lo dice el aviso de abajo.
  if (session.ready && !shellOpened) setShellOpened(true)
  const startupReady = session.ready || shellOpened
  if (!startupReady) {
    return (
      <I18nProvider lang={lang}>
        <StartupSplash
          failed={session.status?.state === 'failed' || session.status?.state === 'degraded'}
          detail={session.status?.detail}
          state={session.status?.state ?? null}
          onRetry={() => void session.restartEngine()}
        />
      </I18nProvider>
    )
  }

  const degradedDetail = session.sessionsError ?? session.catalogError
  const degradedKey =
    session.sessionsError !== null ? 'startup.sessionsDegraded' : 'startup.catalogDegraded'
  const degradedText = degradedDetail !== null ? translate(lang, degradedKey, { detail: degradedDetail }) : null
  // Con el shell abierto, un Rinari que no está listo se dice aquí: reconectando,
  // o caído con su salida (reintentar, o Ajustes → Servidor para cambiar).
  const engineState = session.status?.state ?? null
  const remoteName = session.status?.remote?.name ?? null
  const unpaired = engineState === 'failed' && (session.status?.detail ?? '').startsWith('REMOTE_UNPAIRED')
  const engineBannerText = session.ready || engineState === null
    ? null
    : unpaired
      ? translate(lang, 'engine.banner.unpaired', { name: remoteName ?? '' })
      : engineState === 'failed'
        ? translate(lang, 'engine.banner.failed')
        : remoteName
          ? translate(lang, 'engine.banner.reconnectingServer', { name: remoteName })
          : translate(lang, 'engine.banner.reconnecting')

  return (
    <I18nProvider lang={lang}>
      <EngineProvider session={session}>
      {confirmDialog}
      {profileMoves.dialog}
      <CreateProjectDialog
        onCreated={(project, created) => {
          void session.refreshProjects()
          // A conversation of the new project, not created until the first
          // message (#60): leaving without writing leaves nothing behind.
          if (!created) {
            session.openDraft(project.id)
            goChat()
            return
          }
          void session.refreshSessions().then(() => {
            void session.selectSession(created.id).then(() => goChat())
          })
        }}
      />
      <BoardActivityController />
      <SoundCoordinator activeSession={session.activeSession} />
      <UpdateNotifier lang={lang} />
      <SkillLearnedNotifier />
      {schedulesEnabled && <ScheduleNotifier onOpenSession={chooseSession} />}
      {session.status?.capabilities.mcp_background_connect_v1 === true && <ReconnectNotifier />}
      {presenceSupported && (
        <AutonomyNotifier
          onOpenSession={(sessionId) => openNotificationTarget({ kind: 'session', sessionId })}
          onOpenReplies={() => {
            openPresence()
            usePresenceStore.getState().setFull(true)
          }}
        />
      )}
      {presenceSupported && <PresenceMoveOffer />}
      {presenceSupported && <PresenceOutboxSender />}
      {presenceSupported && <PresenceCopyKeeper />}
      <ScheduleForm />
      <DesktopContextMenu />
      <SelectionBar />
      <ProcessRuntimeProvider
        epoch={session.connectionEpoch ?? 0}
        engineReady={session.ready}
        hasCapability={session.processesCapability === true}
        hasIdentity={session.processesIdentityCapability === true}
      >
      <AppShell
        banner={engineBannerText !== null ? (
          <div role="status" className="app-banner" data-testid="engine-banner" data-state={engineState ?? undefined}>
            <span className="min-w-0 flex-1 truncate">{engineBannerText}</span>
            {engineState === 'failed' && !unpaired && (
              <button type="button" onClick={() => void session.restartEngine()} className="btn btn-ghost btn-xs">
                {translate(lang, 'startup.retry')}
              </button>
            )}
            {(engineState === 'failed' || remoteName !== null) && (
              <button type="button" onClick={() => goSettings('servers')} className="btn btn-ghost btn-xs">
                {translate(lang, 'engine.banner.servers')}
              </button>
            )}
          </div>
        ) : degradedText !== null && degradedText !== dismissedBanner && (
          <div
            role="alert"
            className="app-banner"
          >
            <span className="min-w-0 flex-1 truncate">
              {degradedText}
            </span>
            <button
              type="button"
              onClick={() => {
                void session.refreshSessions()
                void session.refreshCatalog()
              }}
              className="btn btn-ghost btn-xs"
            >
              {translate(lang, 'startup.retry')}
            </button>
            <button
              type="button"
              aria-label={translate(lang, 'startup.dismiss')}
              title={translate(lang, 'startup.dismiss')}
              onClick={() => setDismissedBanner(degradedText)}
              className="shrink-0 rounded p-0.5 text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
            >
              <X size={14} />
            </button>
          </div>
        )}
        sidebar={inAgency ? (
          <AgencySidebar
            collapsed={sidebarCollapsed}
            agents={agency.agents}
            status={agency.status}
            activeAgentId={activeAgentId}
            creating={agencyPage.kind === 'new-agent'}
            onOpenAgent={openAgentChat}
            onNewAgent={() => { useAgencyStore.getState().newAgent(); goChat() }}
            onTutorial={() => setAgencyTutorialOpen(true)}
            onLeave={leaveAgency}
            onSettings={() => { useAgencyStore.getState().openSettings(activeAgentId, activeTeamId); goChat() }}
            settingsOpen={agencyPage.kind === 'settings'}
            onStopAll={session.status?.capabilities.agency_stop_all_v1 === true ? () => void stopAllAgents() : undefined}
            halted={agency.halted}
            onResume={() => void engineApi.agencyResume().then((result) => {
              toast.success(translate(lang, 'agency.resume.done', { rules: result.resumed_rules ?? 0, errands: result.restored_errands ?? 0 }))
              void agency.reload()
            }).catch((error) => toast.error(commandMessage(error)))}
            teams={agency.teams}
            activeTeam={agencyPage.kind === 'office' ? { teamId: agencyPage.teamId, agentId: null } : agencyPage.kind === 'post' ? { teamId: agencyPage.teamId, agentId: agencyPage.agentId } : null}
            onOpenOffice={openOffice}
            onOpenPost={openPost}
            onNewTeam={teamsEnabled ? () => { useAgencyStore.getState().newTeam(); goChat() } : undefined}
            onUseTemplate={teamsEnabled && agencyAuditEnabled ? () => setTemplatesOpen(true) : undefined}
            onBuildTeam={builderEnabled ? () => buildTeam() : undefined}
            onAgentCard={(agentId) => { useAgencyStore.getState().editAgent(agentId); goChat() }}
            onOpenSettings={(agentId, teamId) => { useAgencyStore.getState().openSettings(agentId, teamId); goChat() }}
            onTeamCard={(team) => {
              useAgencyStore.getState().openOffice(team.id)
              useSessionDockStore.getState().openView(officeDockKey(team.id), 'team')
              goChat()
            }}
            onEditTeam={(team) => { useAgencyStore.getState().editTeam(team.id); goChat() }}
            onChanged={agencyAuditEnabled ? () => void agency.reload() : undefined}
            onArchived={agencyAuditEnabled ? () => { useAgencyStore.getState().openSettings(null, null, 'archived'); goChat() } : undefined}
          />
        ) : (
          <AppSidebar
            presence={presenceEnabled && presenceId ? { active: presenceActive, onOpen: openPresence } : undefined}
            collapsed={sidebarCollapsed}
            agencyCard={agencyEnabled
              ? (compact) => <AgencyCard mode="enter" status={agency.status} onClick={enterAgency} compact={compact} />
              : undefined}
            onSearch={() => setPaletteOpen(true)}
            onOpenSettings={() => goSettings()}
            onOpenEngine={goEngine}
            onOpenSchedules={schedulesEnabled ? goSchedules : undefined}
            onOpenProjectHome={
              session.activeProjectRoot ? () => goProject(session.activeProjectRoot as string) : null
            }
            onNewProjectChat={(id) => { session.openDraft(id); goChat() }}
            onMoveSession={(id, projectId) => void desktopApi.moveSession(id, projectId).then(() => session.refreshSessions()).catch(error => toast.error(commandMessage(error)))}
            onMoveSessionProfile={profileMoves.moveSession}
            onMoveProjectProfile={profileMoves.moveProject}
            onNewChat={() => dispatchAction('new-chat')}
            onOpenFolder={() => useCreateProjectStore.getState().openWith()}
            sessions={session.sessions}
            closedSessions={session.closedSessions}
            archivedSessions={session.archivedSessions}
            projects={session.projects}
            archivedProjects={session.archivedProjects}
            activeId={view === 'board' ? (focusedBoardPane?.sessionId ?? '') : session.activeSession}
            busySessionIds={session.busySessionIds}
            boardSessionIds={boardSessionIds}
            signalBySession={signalBySession}
            onOpenInBoard={openInBoard}
            onViewFlow={(scope) => {
              // El Flujo vive en el panel lateral de la conversación (#43): se
              // abre esa conversación y su vista Flujo.
              void session.selectSession(scope.id)
              openFlow(scope.id)
            }}
            onSelectSession={chooseSession}
            onOpenProject={(root) => goProject(root)}
            onCloseSession={(id) => void session.closeSession(id)}
            onRenameSession={(id, title) => void session.renameSession(id, title)}
            onPinSession={session.status?.capabilities.session_pins_v1 === true
              ? (id, pinned) => void session.pinSession(id, pinned)
              : undefined}
            onArchiveSession={(id) => void session.archiveSession(id)}
            onRestoreSession={(id) => void session.restoreSession(id).then(() => goChat())}
            onForkSession={(id) => void session.forkSession(id).then((created) => created && goChat())}
            onDeleteSession={(id, cascade) => void handleDeleteSession(id, cascade)}
            onUpdateProject={(id, changes) => void session.updateProject(id, changes)}
            onArchiveProject={(id) => {
              void confirmArchiveProject().then((ok) => { if (ok) void session.removeProject(id, 'archive') })
            }}
            onDeleteProject={session.status?.capabilities.project_delete_v1 === true
              ? (id) => void handleDeleteProject(id)
              : undefined}
            approvals={session.approvals}
          />
        )}
        topbar={
          <AppStatusBar
            context={
              // Las páginas propias de la Agency (inicio, ficha) no son una conversación.
              agencyMain && agencyPage.kind === 'office' && activeTeam ? (
                <span className="truncate text-sm font-semibold text-[var(--text)]" data-testid="agency-office-title">{activeTeam.name}</span>
              ) : agencyMain ? (
                <span className="truncate text-sm font-semibold text-[var(--text)]">{translate(lang, 'agency.name')}</span>
              ) : view === 'chat' && chatAgent && inAgency ? (
                <span className="agency-chat-head">
                  {activeHasContent
                    ? <ChatHeader title={activeTitle || chatAgentLabel} sessionId={activeRecord?.id ?? null} mother={activeMother} continued={activeContinued} />
                    : <span className="truncate text-sm font-semibold text-[var(--text)]" data-testid="agency-chat-title">{chatAgentLabel}</span>}
                  <button
                    type="button"
                    className="btn btn-quiet btn-xs agency-chat-card"
                    onClick={() => useAgencyStore.getState().editAgent(chatAgent.id)}
                    title={translate(lang, 'agency.menu.cardOf', { name: chatAgent.name })}
                    aria-label={translate(lang, 'agency.menu.cardOf', { name: chatAgent.name })}
                    data-testid="agency-chat-card"
                  >
                    <IdCard size={13} aria-hidden="true" /> {translate(lang, 'agency.menu.card')}
                  </button>
                </span>
              ) : view === 'chat' && activeHasContent ? (
                <ChatHeader title={activeTitle || chatAgentLabel} sessionId={activeRecord?.id ?? null} mother={activeMother} continued={activeContinued} />
              ) : view === 'chat' && chatAgentLabel ? (
                <span className="truncate text-sm font-semibold text-[var(--text)]" data-testid="agency-chat-title">{chatAgentLabel}</span>
              ) : view !== 'chat' && view !== 'board' ? (
                <span className="truncate text-sm font-semibold text-[var(--text)]">{translate(lang, `topbar.view.${view}` as I18nKey)}</span>
              ) : null
            }
            selectedView={view === 'chat' || view === 'board' ? view : null}
            onSelectView={(next) => (next === 'board' ? goBoard() : goNormal())}
            hideViewSwitcher={inAgency}
            toggleShortcut={shortcutBindings.boards}
            attentionCount={attentionSessionCount}
            boardAttentionCount={boardCounts.attentionPaneCount}
            attentionMenu={
              <NotificationCenter
                labelFor={boardLabelFor}
                projectFor={(id) => {
                  const root = session.sessionsById[id]?.project_root
                  return root ? projectDisplayName(root) : null
                }}
                goBoard={goBoard}
                disabled={!session.ready}
                onOpenTarget={openNotificationTarget}
              />
            }
            onOpenMobileSidebar={() => setSidebarOpen(true)}
            onToggleSidebar={toggleSidebarCollapsed}
            sidebarCollapsed={sidebarCollapsed}
            dockViews={agencyMain && agencyPage.kind === 'office' && activeTeam ? (
              // La oficina usa el panel lateral de una conversación, con solo sus vistas.
              <DockViewButtons key={officeDockKey(activeTeam.id)} sessionId={officeDockKey(activeTeam.id)} terminalEnabled={false} onlyViews={['errand', 'board', 'work', 'team']} />
            ) : dockButtonsSessionId && !agencyMain ? (
              <DockViewButtons
                key={dockButtonsSessionId}
                sessionId={dockButtonsSessionId}
                terminalEnabled={session.status?.capabilities.desktop_terminal_v1 === true}
                extraViews={[
                  ...(agentSessions[dockButtonsSessionId] ? ['rules' as const] : postSessions[dockButtonsSessionId] ? ['board' as const] : []),
                  // «Rinari» al lado de cualquier chat, con Presencia encendida (plan 0.4.6 §11.1).
                  ...(presenceEnabled && presenceId && dockButtonsSessionId !== presenceId ? ['presence' as const] : []),
                ]}
              />
            ) : null}
          />
        }
      >
        {/* Cada vista entra con un fundido corto (solo opacidad: un transform
            movería el rectángulo del navegador nativo durante la entrada). */}
        <AgencyDataContext.Provider value={agencyData}>
        <div key={view} className="view-stage">
        {view === 'chat' && !agencyMain && !presenceActive && <SingleSessionView onOpenProviders={() => goSettings('providers')} processesOpenSignal={processesSignal} persona={agencyPersona} />}
        {presenceActive && presenceId && (
          <PresenceStage
            presenceId={presenceId}
            full={presenceFullActive}
            onToggleFull={() => usePresenceStore.getState().setFull(!presenceFull)}
            waiting={presenceWaiting}
            working={presenceWorking}
            labelFor={boardLabelFor}
            schedules={schedulesEnabled}
            onOpen={(sessionId, turnId) => openNotificationTarget({ kind: 'session', sessionId, turnId })}
            onOpenTarget={openNotificationTarget}
            onOpenSchedules={goSchedules}
          >
            <SingleSessionView onOpenProviders={() => goSettings('providers')} processesOpenSignal={processesSignal} presence />
          </PresenceStage>
        )}
        {agencyMain && agencyPage.kind === 'home' && (
          <AgencyHome
            agents={agency.agents}
            teams={agency.teams}
            status={agency.status}
            loaded={agency.loaded}
            onOpenAgent={openAgentChat}
            onEditAgent={(agent) => useAgencyStore.getState().editAgent(agent.id)}
            onNewAgent={() => useAgencyStore.getState().newAgent()}
            onOpenOffice={teamsEnabled ? openOffice : undefined}
            onOpenPost={teamsEnabled ? openPost : undefined}
            onEditTeam={teamsEnabled ? (team) => useAgencyStore.getState().editTeam(team.id) : undefined}
            onNewTeam={teamsEnabled ? () => useAgencyStore.getState().newTeam() : undefined}
            onUseTemplate={teamsEnabled && agencyAuditEnabled ? () => setTemplatesOpen(true) : undefined}
            onBuildTeam={builderEnabled ? () => buildTeam() : undefined}
          />
        )}
        {agencyMain && agencyPage.kind === 'settings' && (
          <AgencySettings
            // Abrir «Archivados» con los ajustes ya abiertos cambia la sección.
            key={agencyPage.scope ?? 'settings'}
            agents={agency.agents}
            teams={agency.teams}
            teamsEnabled={teamsEnabled}
            memoryEnabled={session.status?.capabilities.agency_agent_memory_v1 === true}
            auditEnabled={agencyAuditEnabled}
            initialAgentId={agencyPage.agentId}
            initialTeamId={agencyPage.teamId ?? null}
            initialScope={agencyPage.scope}
          />
        )}
        {agencyMain && agencyPage.kind === 'office' && activeTeam && (
          <SessionWorkspace key={activeTeam.id} sessionId={officeDockKey(activeTeam.id)} record={null} density="normal" focused browserEnabled={false}>
            <OfficeView team={activeTeam} agents={agency.agents} />
          </SessionWorkspace>
        )}
        {agencyMain && agencyPage.kind === 'build-team' && (
          <TeamBuilder
            key={agencyPage.templateId ?? 'describe'}
            templateId={agencyPage.templateId}
            onCreated={(team) => {
              void agency.reload()
              useAgencyStore.getState().openOffice(team.id)
              // What was just built (flow, routines, «Para empezar») lives in «Trabajo».
              useSessionDockStore.getState().openView(officeDockKey(team.id), 'work')
            }}
            onCancel={() => useAgencyStore.getState().goHome()}
          />
        )}
        {agencyMain && (agencyPage.kind === 'new-team' || agencyPage.kind === 'edit-team') && (
          <TeamForm
            key={agencyPage.kind === 'edit-team' ? agencyPage.teamId : 'new-team'}
            agents={agency.agents}
            team={agencyPage.kind === 'edit-team' ? activeTeam : null}
            onSaved={(team) => {
              void agency.reload()
              useAgencyStore.getState().openOffice(team.id)
            }}
            onArchived={() => {
              void agency.reload()
              useAgencyStore.getState().goHome()
            }}
            onCancel={() => (activeTeam ? useAgencyStore.getState().openOffice(activeTeam.id) : useAgencyStore.getState().goHome())}
          />
        )}
        {agencyMain && (agencyPage.kind === 'new-agent' || agencyPage.kind === 'edit-agent') && (
          <AgentForm
            key={agencyPage.kind === 'edit-agent' ? agencyPage.agentId : 'new'}
            agent={editingAgent}
            draftEnabled={session.status?.capabilities.agency_draft_v1 === true}
            soulEnabled={agencyAuditEnabled}
            onSaved={(agent, created) => {
              void agency.reload()
              if (created) openAgentChat(agent)
              else useAgencyStore.getState().goHome()
            }}
            onArchived={() => {
              void agency.reload()
              useAgencyStore.getState().goHome()
            }}
            onCancel={() => useAgencyStore.getState().goHome()}
          />
        )}
        {view === 'board' && (
          <Suspense fallback={<div className="board-canvas" aria-busy="true" />}>
            <BoardView actionsRef={boardActionsRef} />
          </Suspense>
        )}
        {view === 'engine' && <EngineConsole session={session} />}
        {view === 'schedules' && (
          <Suspense fallback={null}>
            <SchedulesView onOpenSession={chooseSession} />
          </Suspense>
        )}
        {view === 'workspace' && (
          <WorkspaceView session={activeRecord} onBack={goChat} />
        )}
        {view === 'project' && projectRoot !== null && (
          <ProjectHome
            root={projectRoot}
            project={session.projects.find((p) => p.root === projectRoot) ?? null}
            sessions={session.sessions.filter((s) => {
              const projectId = session.projects.find((p) => p.root === projectRoot)?.id ?? null
              return (projectId !== null && s.project_id === projectId) || s.project_root === projectRoot
            })}
            activeId={session.activeSession}
            status={session.projectStatusByRoot[projectRoot] ?? null}
            statusError={session.projectStatusErrorByRoot[projectRoot] ?? null}
            intel={session.projectIntelByRoot[projectRoot] ?? null}
            onBack={goChat}
            onSelectSession={(id) => {
              void session.selectSession(id)
              goChat()
            }}
            onNewSession={() => {
              session.openDraft(session.projects.find((p) => p.root === projectRoot)?.id ?? null)
              goChat()
            }}
            onEnsure={() => {
              void session.loadProjectStatus(projectRoot)
              if (!session.projectIntelByRoot[projectRoot]) {
                void session.loadProjectIntelligence(projectRoot)
              }
            }}
            onTrust={() => void offerTrust(projectRoot)}
            onUpdate={(changes) => {
              const project = session.projects.find((item) => item.root === projectRoot)
              return project ? session.updateProject(project.id, changes) : Promise.resolve(false)
            }}
            onArchive={() => {
              const project = session.projects.find((item) => item.root === projectRoot)
              if (project) {
                void confirmArchiveProject().then((ok) => {
                  if (ok) void session.removeProject(project.id, 'archive').then((done) => done && goChat())
                })
              }
            }}
          />
        )}
        {view === 'settings' && (
          <Suspense fallback={<div className="settings-loading" aria-busy="true" />}>
            <SettingsView
              appVersion={APP_VERSION}
              providers={session.providers}
              models={session.models}
              activeSessionId={session.activeSession || null}
              engineCapabilities={session.status?.capabilities}
              onCatalogChanged={() => void session.refreshCatalog()}
              onOpenSession={chooseSession}
            />
          </Suspense>
        )}
        </div>
        </AgencyDataContext.Provider>
      </AppShell>

      <ReviewExportDialog />
      <ContinueElsewhereDialog onOpened={(made) => chooseSession(made.id)} />

      <AgencyTutorial
        open={agencyTutorialOpen}
        draftAvailable={session.status?.capabilities.agency_draft_v1 === true}
        templatesAvailable={teamsEnabled && agencyAuditEnabled}
        builderAvailable={builderEnabled}
        onClose={(next) => {
          // Visto o saltado, no vuelve solo en este perfil (D-20).
          markAgencyTutorialSeen(activeProfileId)
          setAgencyTutorialOpen(false)
          if (next === 'create') {
            useAgencyStore.getState().newAgent()
            goChat()
            // «Créalo con Rinari»: la ficha nueva abre con su frase lista para escribir.
            requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-testid="agency-draft-input"]')?.focus()))
          }
          if (next === 'template') setTemplatesOpen(true)
          if (next === 'build') buildTeam()
        }}
      />

      {agencyAuditEnabled && (
        <TemplatePicker
          open={templatesOpen}
          onClose={() => setTemplatesOpen(false)}
          onReview={builderEnabled ? (templateId) => buildTeam(templateId) : undefined}
          onCreated={(team) => {
            void agency.reload()
            useAgencyStore.getState().openOffice(team.id)
            goChat()
          }}
        />
      )}

      <WelcomeDialog
        open={welcomeOpen}
        onClose={() => {
          // Respondida o saltada, no vuelve sola; se repite desde Ajustes → Memoria.
          markWelcomeSeen()
          setWelcomeOpen(false)
          setWizardOpen(true)
        }}
      />

      <ProviderWizard
        open={wizardOpen}
        onClose={(finished) => {
          setWizardOpen(false)
          if (finished) {
            void session.refreshCatalog().then(() => session.refreshSessions())
          } else {
            setWizardSnoozed(true)
          }
        }}
      />

      {/* Los servidores que trae el .mcp.json de un proyecto de confianza: se pregunta una vez por cada uno (C4). */}
      <ProjectOffersPrompt
        root={view === 'project' ? projectRoot : activeRecord?.project_root ?? null}
        enabled={session.status?.capabilities.mcp_catalog_v1 === true}
      />

      {/* La llamada de voz en curso, en cualquier vista (idea-conversacion.md). */}
      <CallBar labelFor={boardLabelFor} />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        sessions={session.sessions}
        activeId={(view === 'board' ? focusedBoardPane?.sessionId : session.activeSession) || null}
        onSelectSession={chooseSession}
        onNewSession={() => dispatchAction('new-chat')}
        onNewPane={() => { goBoard(); boardActionsRef.current.addPane() }}
        onOpenSettings={(section) => goSettings(section)}
        onOpenEngine={goEngine}
        onOpenWorkspace={goWorkspace}
        onOpenProcesses={() => dispatchAction('processes')}
        processesAvailable={session.activeSession !== ''}
        onEngineRestart={() => void session.restartEngine()}
        theme={theme}
        onThemeChange={setTheme}
        lang={lang}
        onLanguageChange={setLang}
      />
      </ProcessRuntimeProvider>
      </EngineProvider>
    </I18nProvider>
  )
}

export default App
