/**
 * Implementación del contrato para tests (documento 02 §3.2): la suite no
 * necesita Tauri ni Electron.
 *
 * No simula un Engine: `command` devuelve lo que el test registre y falla si
 * le piden un comando que no preparó. Un doble que invente respuestas
 * convierte un fallo de integración en un test verde.
 */

import type { AttentionIndicators } from '../../electron/shared/indicators'
import type { OrbAction, OrbSettings, OrbTranscript, OrbView } from '../../electron/shared/orb'
import type { WakeEvent } from '../../electron/shared/wake'
import type { HandsView } from '../../electron/shared/hands'
import type { EnginesView, OutsidePatch, OutsideView, PairServerRequest, SecretCopyRequest, SecretCopyResult, SignInRelayRequest } from '../../electron/shared/contracts'
import type { FlowResult } from '../types/protocol.generated'
import type {
  ContextMenuItem,
  DesktopBridge,
  WorkspaceMedia,
  DesktopCommand,
  EngineBackedCommand,
  EngineStatus,
  EngineEventMessage,
  NativeBrowserContext,
  NativeBrowserControl,
  NativeBrowserPreview,
  NativeBrowserSlotLayout,
  NotificationSupport,
  NotificationReply,
  NotificationTarget,
  OpenFilesOptions,
  OpenJsonResult,
  OpenRequest,
  SaveJsonRequest,
  SystemNotification,
  Unsubscribe,
  UpdateAvailable,
  UpdateState,
  MigrationStatus,
  FlowScopeRequest,
  BackgroundSettings,
  DiagnosticsPreview,
  HostSettings,
  ReviewExportRequest,
} from './contract'
import { LOCAL_ENGINE, engineForCall } from './environments'

/** `engine`: el entorno al que iría la llamada, con el mismo enrutado que el puente de verdad. */
export type CommandHandler = (args: Record<string, unknown>, engine: string) => unknown

export interface TestBridge extends DesktopBridge {
  /** Registra la respuesta de un comando. Reemplaza la anterior. */
  mockCommand(name: DesktopCommand, handler: CommandHandler): void
  /** Llamadas hechas, en orden. `engine` solo cuando no la decide main. */
  readonly calls: Array<{ name: DesktopCommand; args: Record<string, unknown>; engine?: string }>
  /** Empuja un evento del Engine a los suscriptores. */
  emitEngineEvent(event: EngineEventMessage): void
  /** Empuja un cambio de estado del Engine, como el que manda main sin que el renderer lo pida. */
  emitEngineStatus(status: EngineStatus): void
  emitMenuAction(action: string): void
  /** Lo que el dueño hizo en el orbe, como lo reenvía main. */
  emitOrbAction(action: OrbAction): void
  /** Lo que el renderer publicó para el orbe, en orden, y las respuestas del dictado. */
  orbViews: OrbView[]
  orbTranscripts: OrbTranscript[]
  orbSettings: OrbSettings
  /** Lo que el renderer publicó para el marco de las manos, en orden. */
  handsViews: HandsView[]
  /** «Detener» en la píldora de las manos, como lo reenvía main. */
  emitHandsStop(): void
  /** «Oye Rinari»: lo que el renderer pidió al detector y lo que main avisa. */
  wakeState: { running: boolean; threshold: number | null; frames: number }
  emitWake(event: WakeEvent): void
  emitOpenRequest(request: OpenRequest): void
  /** Menús mostrados, para comprobar el contenido sin un host nativo. */
  readonly menus: Array<{ items: ContextMenuItem[]; position: { x: number; y: number } }>
  /** Notificaciones mostradas, para comprobar qué salió y qué no. */
  readonly sentNotifications: SystemNotification[]
  notificationSupport: NotificationSupport
  /** The owner's switch, as the renderer told the host. */
  noticesEnabled: boolean | null
  /** Whether the renderer said it can open what a notice talks about. */
  noticesListening: boolean | null
  /** Simula el clic del usuario en una notificación. */
  activateNotification(target: NotificationTarget): void
  replyNotification(reply: NotificationReply): void
  /** Operaciones de ciclo de vida pedidas, en orden. */
  readonly engineCalls: string[]
  /** «Conectar a mi servidor»: Engines emparejados del host de prueba y emparejamientos pedidos. */
  engineTargets: EnginesView
  readonly pairRequests: PairServerRequest[]
  /** Si no es `null`, el próximo `engines.pair` falla con este error del host. */
  nextPairError: { code: string; message: string } | null
  engineStatus: EngineStatus
  /**
   * Estado de cada servidor emparejado, por id (plan «Entornos»: todos
   * conectados a la vez). Sin entrada, el servidor está `ready`.
   */
  remoteStatuses: Record<string, EngineStatus>
  /** «Usar este equipo desde fuera» del host de prueba y los cambios pedidos. */
  outside: OutsideView
  readonly outsidePatches: OutsidePatch[]
  /** Copias de claves pedidas (E7c) y la respuesta de la próxima: un resultado o un error. */
  readonly secretCopies: SecretCopyRequest[]
  nextSecretCopy: SecretCopyResult | { code: string; message: string } | null
  /** Inicios de sesión con el navegador de este equipo (E7c): pedidos y cancelados. */
  readonly signInRelays: SignInRelayRequest[]
  readonly signInRelayCancels: SignInRelayRequest[]
  /** Simula un cambio de estado de la conexión de salida. */
  emitOutside(view: OutsideView): void
  initialHandoff: OpenRequest
  /** Archivos que se pidió abrir con la aplicación del sistema. */
  readonly openedFiles: Array<{ session_id: string; path: string; turn_id?: string }>
  /** «Abrir en el Explorador»: distinto de abrir, para que un test no los confunda. */
  readonly revealedFiles: Array<{ session_id: string; path: string; turn_id?: string }>
  /** Lo guardado con `files.keep`, por hueco. */
  readonly keptFiles: Record<string, string>
  /** Tipo que devuelve `files.media` por ruta (por defecto `text`). */
  readonly mediaKinds: Record<string, WorkspaceMedia['kind']>
  /** Textos que el host de prueba confirmó en el portapapeles. */
  readonly copiedTexts: string[]
  readonly copiedImages: Array<{ session_id: string; path: string; turn_id?: string }>
  readonly savedImages: Array<{ session_id: string; path: string; turn_id?: string }>
  /** Paquete de diagnóstico que devolvería el host y exportaciones pedidas. */
  diagnosticsState: { preview: DiagnosticsPreview; exports: number; saved: boolean }
  /** Ajustes de segundo plano del host de prueba. */
  background: BackgroundSettings
  /** Último idioma que el renderer comunicó al host (`null` si ninguno). */
  hostLanguage: 'es' | 'en' | null
  /** Lo que el renderer mandó a la barra de tareas y la bandeja, en orden. */
  indicators: AttentionIndicators[]
  openedFolders: string[]
  hostSettings: HostSettings
  reviewExports: ReviewExportRequest[]
  relaunched: number
  /** Respuesta del próximo `dialog.openFiles`. `null` = el usuario canceló. */
  nextFileSelection: string[] | null
  /** Ruta real que `files.pathFor` da a cada `File` (#57); sin entrada, `null`. */
  readonly filePaths: Map<File, string>
  /** JSON guardados con `dialog.saveJson`, en orden. */
  readonly savedJsonFiles: SaveJsonRequest[]
  /** `false`: la persona cancela el próximo diálogo de guardar. */
  nextJsonSave: boolean
  /** Lo que devuelve el próximo `dialog.openJson`. `null` = canceló. */
  nextJsonFile: OpenJsonResult | null
  /** Si no es `null`, el próximo `dialog.openJson` falla con este error del host. */
  nextJsonError: { code: string; message: string } | null
  readonly openedUrls: string[]
  update: UpdateAvailable | null
  /** Lo que devuelve `updates.snapshot`; `emitUpdateState` lo cambia y avisa. */
  updateState: UpdateState
  emitUpdateState(state: UpdateState): void
  desktop: boolean
  migrationStatus: MigrationStatus
  /** Contexto del browser que devolverá el puente. `null` = sin soporte. */
  browserContext: NativeBrowserContext | null
  /** Flujo que devuelve `flow.get`; por defecto, uno vacío. */
  flowResult: FlowResult | null
  /** Alcances consultados, en orden. */
  readonly flowCalls: FlowScopeRequest[]
  browserPreview: NativeBrowserPreview | null
  /** Respuesta opcional de la próxima transición de control. */
  browserControlResult: NativeBrowserControl | null
  /** Intenciones de browser pedidas, en orden. */
  readonly browserCalls: Array<Record<string, unknown>>
  /** Geometrías enviadas, para comprobar el recorte sin una ventana. */
  readonly browserLayouts: NativeBrowserSlotLayout[]
  /** Empuja un cambio de contexto a los suscriptores. */
  emitBrowserContext(view: NativeBrowserContext): void
  /** Empuja un atajo pulsado en la página (Ctrl+L). */
  emitBrowserShortcut(event: { session_id: string; action: 'focus-address' }): void
  reset(): void
}

/** Estado por defecto: este host de prueba no tiene browser nativo. */
function absentBrowser(sessionId: string): NativeBrowserContext {
  return {
    session_id: sessionId,
    supported: false,
    host_registered: false,
    context_state: 'absent',
    available: false,
    backend: null,
    targets: [],
    active_target_id: null,
  }
}

export function createTestBridge(): TestBridge {
  const handlers = new Map<DesktopCommand, CommandHandler>()
  const engineListeners = new Set<(event: EngineEventMessage) => void>()
  const statusListeners = new Set<(status: EngineStatus) => void>()
  const outsideListeners = new Set<(view: OutsideView) => void>()
  const menuListeners = new Set<(action: string) => void>()
  const orbListeners = new Set<(action: OrbAction) => void>()
  const handsListeners = new Set<() => void>()
  const wakeListeners = new Set<(event: WakeEvent) => void>()
  const openListeners = new Set<(request: OpenRequest) => void>()
  const notificationListeners = new Set<(target: NotificationTarget) => void>()
  const replyListeners = new Set<(reply: NotificationReply) => void>()
  const updateListeners = new Set<(state: UpdateState) => void>()
  const browserListeners = new Set<(view: NativeBrowserContext) => void>()
  const shortcutListeners = new Set<(event: { session_id: string; action: 'focus-address' }) => void>()

/** Un alcance sin etapas: lo honesto cuando el test no dijo otra cosa. */
function emptyFlow(scope: FlowScopeRequest): FlowResult {
  return {
    scope: {
      kind: scope.project_id ? 'project' : 'session',
      id: scope.project_id ?? scope.session_id ?? '',
      title: '',
      root: null,
    },
    summary: {
      stages_total: 0, stages_done: 0, stages_active: 0, turns_total: 0,
      turns_failed: 0, files_changed: 0, tasks: null, progress: null,
      progress_coverage: { known_stages: 0, total_stages: 0, partial_progress: null },
      started_at: null, last_activity_at: null,
    },
    stages: [],
    revision: 'vacio',
    truncated: false,
    stages_omitted: 0,
    next_cursor: null,
  } as FlowResult
}
  let slotCounter = 0

  const bridge: TestBridge = {
    calls: [],
    engineCalls: [],
    engineTargets: { active: 'local', remotes: [] },
    pairRequests: [],
    nextPairError: null,
    browserContext: null,
    flowResult: null,
    flowCalls: [],
    browserPreview: null,
    browserControlResult: null,
    browserCalls: [],
    browserLayouts: [],
    emitBrowserContext(view) {
      for (const listener of browserListeners) listener(view)
    },
    emitBrowserShortcut(event) {
      for (const listener of shortcutListeners) listener(event)
    },
    engineStatus: {
      state: 'stopped',
      engine_version: null,
      protocol_version: null,
      detail: null,
      capabilities: {},
      home_id: null,
    },
    remoteStatuses: {},
    outside: {
      remote: null,
      keepAwake: true,
      status: { state: 'off', remote: null, windows: [], detail: null },
      log: [],
      keepingAwake: false,
      onBattery: false,
    },
    outsidePatches: [],
    secretCopies: [],
    nextSecretCopy: null,
    signInRelays: [],
    signInRelayCancels: [],
    emitOutside(view) {
      bridge.outside = view
      for (const listener of outsideListeners) listener(view)
    },
    initialHandoff: { project: null, session: null },
    openedFiles: [],
    revealedFiles: [],
    keptFiles: {},
    mediaKinds: {},
    copiedTexts: [],
    copiedImages: [],
    savedImages: [],
    diagnosticsState: {
      preview: { files: [{ name: 'summary.json', bytes: null }, { name: 'logs/app.log', bytes: 2048 }], totalBytes: 2048 },
      exports: 0,
      saved: true,
    },
    background: { backgroundMode: true, launchAtLogin: false, launchAtLoginSupported: true },
    hostLanguage: null,
    indicators: [],
    openedFolders: [],
    hostSettings: {
      startupLimit: 'auto', startupLimitS: 45, lastStartupMs: 4200, startupTimeline: [], hardwareAcceleration: true, restartRequired: false,
      detailedLogs: false, detailedLogsUntil: null, environment: [], channel: 'stable', packaged: false,
    },
    relaunched: 0,
    reviewExports: [],
    orbViews: [],
    orbTranscripts: [],
    orbSettings: { shown: true, shortcut: 'CommandOrControl+Shift+Space', shortcutReady: true },
    handsViews: [],
    wakeState: { running: false, threshold: null, frames: 0 },
    hands: {
      async publish(view) {
        bridge.handsViews.push(structuredClone(view))
      },
    },
    wake: {
      async start(threshold) {
        bridge.wakeState.running = true
        bridge.wakeState.threshold = threshold
      },
      async stop() {
        bridge.wakeState.running = false
      },
      async frame() {
        bridge.wakeState.frames += 1
      },
    },
    orb: {
      async publish(view) {
        bridge.orbViews.push(structuredClone(view))
      },
      async transcript(reply) {
        bridge.orbTranscripts.push(reply)
      },
      async settings() {
        return { ...bridge.orbSettings }
      },
      async setShown(shown) {
        bridge.orbSettings = { ...bridge.orbSettings, shown }
        return { ...bridge.orbSettings }
      },
    },
    menus: [],
    sentNotifications: [],
    notificationSupport: { canSend: true, canActivateTarget: true },
    noticesEnabled: null,
    noticesListening: null,
    openedUrls: [],
    nextFileSelection: null,
    filePaths: new Map(),
    savedJsonFiles: [],
    nextJsonSave: true,
    nextJsonFile: null,
    nextJsonError: null,
    update: null,
    updateState: { phase: 'idle', current_version: '0.2.0', available_version: null, progress: null, message: null, unsigned: true },
    desktop: true,
    migrationStatus: { state: 'not_started', pending: false },

    mockCommand(name, handler) {
      handlers.set(name, handler)
    },

    async command<T>(name: EngineBackedCommand, args: Record<string, unknown> = {}, options?: { engine?: string }): Promise<T> {
      const engine = engineForCall(args, options?.engine)
      bridge.calls.push({ name, args, ...(engine ? { engine } : {}) })
      const handler = handlers.get(name)
      if (!handler) {
        throw new Error(
          `testBridge: el comando '${name}' no está preparado. Regístralo con mockCommand('${name}', …).`,
        )
      }
      return handler(args, engine ?? LOCAL_ENGINE) as T
    },

    engine: {
      async status() {
        bridge.engineCalls.push('status')
        return bridge.engineStatus
      },
      async start() {
        bridge.engineCalls.push('start')
        bridge.engineStatus = { ...bridge.engineStatus, state: 'ready' }
        return bridge.engineStatus
      },
      async shutdown() {
        bridge.engineCalls.push('shutdown')
        bridge.engineStatus = { ...bridge.engineStatus, state: 'stopped' }
        return bridge.engineStatus
      },
      async restart() {
        bridge.engineCalls.push('restart')
        bridge.engineStatus = { ...bridge.engineStatus, state: 'ready' }
        return bridge.engineStatus
      },
    },

    engines: {
      async list() {
        const statuses: EngineStatus[] = [
          { ...bridge.engineStatus, engine: 'local' },
          ...bridge.engineTargets.remotes.map(
            (remote): EngineStatus =>
              bridge.remoteStatuses[remote.id] ?? {
                state: 'ready',
                engine_version: null,
                protocol_version: null,
                detail: null,
                capabilities: {},
                home_id: null,
                engine: remote.id,
                remote: { id: remote.id, name: remote.name, server: remote.server },
              },
          ),
        ]
        return { ...bridge.engineTargets, statuses: statuses as NonNullable<EnginesView['statuses']> }
      },
      async pair(request) {
        bridge.pairRequests.push(request)
        if (bridge.nextPairError) {
          const error = bridge.nextPairError
          bridge.nextPairError = null
          throw Object.assign(new Error(error.message), error)
        }
        const remote = {
          id: `00000000-0000-4000-8000-${String(bridge.engineTargets.remotes.length + 1).padStart(12, '0')}`,
          name: 'rinari.example.test',
          server: 'https://rinari.example.test',
          device_id: 'dev_test',
          paired_at: '2026-11-06T00:00:00.000Z',
        }
        bridge.engineTargets = { ...bridge.engineTargets, remotes: [...bridge.engineTargets.remotes, remote] }
        return remote
      },
      async use(id) {
        // Solo elige dónde nace una conversación nueva: nadie se reconecta.
        bridge.engineCalls.push(`use:${id}`)
        bridge.engineTargets = { ...bridge.engineTargets, active: id }
        return bridge.engines.list()
      },
      async forget(id) {
        const remotes = bridge.engineTargets.remotes.filter((item) => item.id !== id)
        bridge.engineTargets = { active: bridge.engineTargets.active === id ? 'local' : bridge.engineTargets.active, remotes }
        return bridge.engineTargets
      },
      async outside() {
        return bridge.outside
      },
      async setOutside(patch) {
        bridge.outsidePatches.push(patch)
        const remote = patch.remote === undefined ? bridge.outside.remote : patch.remote
        const keepAwake = patch.keepAwake ?? bridge.outside.keepAwake
        bridge.outside = {
          ...bridge.outside,
          remote,
          keepAwake,
          status: { ...bridge.outside.status, state: remote ? 'connecting' : 'off', remote },
        }
        return bridge.outside
      },
      async onOutside(callback) {
        outsideListeners.add(callback)
        return () => outsideListeners.delete(callback)
      },
      async copySecret(request) {
        bridge.secretCopies.push(request)
        const next = bridge.nextSecretCopy
        bridge.nextSecretCopy = null
        if (next && 'code' in next) throw Object.assign(new Error(next.message), next)
        return next ?? { kind: request.kind, key: request.key, filled: [request.kind === 'provider' ? 'api_key' : 'auth-token'] }
      },
      async signInRelayStart(request) {
        bridge.signInRelays.push(request)
        return {
          name: request.name,
          flow_id: `relay-${bridge.signInRelays.length}`,
          authorize_url: 'https://auth.example.test/authorize',
          redirect_uri: 'http://127.0.0.1:47123/callback',
          browser_opened: true,
        }
      },
      async signInRelayCancel(request) {
        bridge.signInRelayCancels.push(request)
      },
    },

    handoff: {
      async initial() {
        return bridge.initialHandoff
      },
    },

    files: {
      pathFor(file: File) {
        return bridge.filePaths.get(file) ?? null
      },
      async openExternal(input) {
        bridge.openedFiles.push(input)
      },
      async revealInFolder(input) {
        bridge.revealedFiles.push(input)
      },
      async media(input) {
        const kind = bridge.mediaKinds[input.path] ?? 'text'
        const name = input.path.split(/[\/]/).pop() ?? input.path
        return {
          path: input.path,
          name,
          size: 1,
          kind,
          mime: kind === 'image' ? 'image/png' : kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'application/octet-stream',
          url: kind === 'image' || kind === 'video' || kind === 'audio' ? `app://rinari/__media/test-${name}` : null,
        }
      },
      async keep(input) {
        const path = `C:/kept/${input.slot}.zip`
        bridge.keptFiles[input.slot] = input.path
        return { path, size: 1 }
      },
    },

    clipboard: {
      async writeText(text) {
        bridge.copiedTexts.push(text)
      },
    },

    images: {
      async copy(input) {
        bridge.copiedImages.push(input)
      },
      async save(input) {
        bridge.savedImages.push(input)
        return { saved: true }
      },
    },

    diagnostics: {
      async preview() {
        return bridge.diagnosticsState.preview
      },
      async exportReview(request) {
        bridge.reviewExports.push(request)
        return { saved: true }
      },
      async export() {
        bridge.diagnosticsState.exports += 1
        return { saved: bridge.diagnosticsState.saved }
      },
    },

    app: {
      async backgroundSettings() {
        return { ...bridge.background }
      },
      async setBackgroundSettings(patch) {
        const next = { ...bridge.background }
        if (patch.backgroundMode !== undefined) next.backgroundMode = patch.backgroundMode
        if (patch.launchAtLogin !== undefined && next.launchAtLoginSupported) next.launchAtLogin = patch.launchAtLogin
        bridge.background = next
        return { ...next }
      },
      async setLanguage(language) {
        bridge.hostLanguage = language
      },
      async setIndicators(state) {
        bridge.indicators.push(state)
      },
      async openFolder(place) {
        bridge.openedFolders.push(place)
      },
      async hostSettings() {
        return structuredClone(bridge.hostSettings)
      },
      async setHostSettings(patch) {
        const next = { ...bridge.hostSettings, ...patch }
        if (patch.detailedLogs !== undefined) next.detailedLogsUntil = patch.detailedLogs ? new Date(Date.now() + 86_400_000).toISOString() : null
        if (patch.hardwareAcceleration !== undefined) next.restartRequired = true
        bridge.hostSettings = next
        return structuredClone(next)
      },
      async relaunch() {
        bridge.relaunched += 1
      },
      async stableReturnPreview() {
        return { available: false, backup: null, stableInstalled: false }
      },
      async stableReturnApply() {},
    },

    events: {
      async onEngineEvent(callback): Promise<Unsubscribe> {
        engineListeners.add(callback)
        return () => engineListeners.delete(callback)
      },
      async onEngineStatus(callback): Promise<Unsubscribe> {
        statusListeners.add(callback)
        return () => statusListeners.delete(callback)
      },
      async onEnvironmentStatus(callback): Promise<Unsubscribe> {
        statusListeners.add(callback)
        return () => statusListeners.delete(callback)
      },
      async onMenuAction(callback): Promise<Unsubscribe> {
        menuListeners.add(callback)
        return () => menuListeners.delete(callback)
      },
      async onOpenRequest(callback): Promise<Unsubscribe> {
        openListeners.add(callback)
        return () => openListeners.delete(callback)
      },
      async onOrbAction(callback): Promise<Unsubscribe> {
        orbListeners.add(callback)
        return () => orbListeners.delete(callback)
      },
      async onHandsStop(callback): Promise<Unsubscribe> {
        handsListeners.add(callback)
        return () => handsListeners.delete(callback)
      },
      async onWake(callback): Promise<Unsubscribe> {
        wakeListeners.add(callback)
        return () => wakeListeners.delete(callback)
      },
    },

    window: {
      async clampToWorkArea() {},
    },

    /**
     * Browser nativo de mentira, pero con la misma forma.
     *
     * Por defecto dice que no hay soporte —que es lo honesto en un host de
     * prueba—; un test que quiera la rama nativa asigna `browserContext`.
     */
    /**
     * Flujos. Por defecto un flujo vacío: un test que quiera etapas asigna
     * `flowResult`, igual que `browserContext`.
     */
    flow: {
      async get(scope: FlowScopeRequest) {
        bridge.flowCalls.push(scope)
        return bridge.flowResult ?? emptyFlow(scope)
      },
    },

    browser: {
      async context(sessionId: string) {
        return bridge.browserContext ?? absentBrowser(sessionId)
      },
      async prepare(sessionId: string) {
        bridge.browserCalls.push({ kind: 'prepare', sessionId })
        return bridge.browserContext ?? absentBrowser(sessionId)
      },
      async attachSlot(sessionId: string) {
        bridge.browserCalls.push({ kind: 'attachSlot', sessionId })
        return { slotId: `slot-${++slotCounter}` }
      },
      async updateSlot(layout) {
        bridge.browserLayouts.push(layout)
      },
      async detachSlot(slotId: string) {
        bridge.browserCalls.push({ kind: 'detachSlot', slotId })
      },
      async selectTarget(sessionId: string, targetId: string) {
        bridge.browserCalls.push({ kind: 'selectTarget', sessionId, targetId })
      },
      async setControl(sessionId: string, owner: 'agent' | 'user', expectedRevision?: number, automatic?: boolean) {
        bridge.browserCalls.push({ kind: 'setControl', sessionId, owner, expectedRevision, ...(automatic ? { automatic } : {}) })
        if (bridge.browserControlResult) return bridge.browserControlResult
        return { control: owner, control_state: owner, control_revision: (expectedRevision ?? 1) + 1 }
      },
      async history(sessionId: string, action: 'back' | 'forward' | 'reload' | 'stop') {
        bridge.browserCalls.push({ kind: 'history', sessionId, action })
      },
      async navigate(sessionId: string, url: string) {
        bridge.browserCalls.push({ kind: 'navigate', sessionId, url })
      },
      async newTab(sessionId: string, url?: string) {
        bridge.browserCalls.push({ kind: 'newTab', sessionId, ...(url ? { url } : {}) })
      },
      async closeTab(sessionId: string, targetId: string) {
        bridge.browserCalls.push({ kind: 'closeTab', sessionId, targetId })
      },
      async clearData() {
        bridge.browserCalls.push({ kind: 'clearData' })
      },
      async preview() {
        return bridge.browserPreview
      },
      async onContextChanged(callback): Promise<Unsubscribe> {
        browserListeners.add(callback)
        return () => browserListeners.delete(callback)
      },
      async onShortcut(callback): Promise<Unsubscribe> {
        shortcutListeners.add(callback)
        return () => shortcutListeners.delete(callback)
      },
    },

    dialog: {
      async openFiles(_options: OpenFilesOptions = {}) {
        return bridge.nextFileSelection
      },
      async saveJson(request) {
        if (!bridge.nextJsonSave) return { saved: false }
        bridge.savedJsonFiles.push(request)
        return { saved: true, name: request.suggestedName }
      },
      async openJson() {
        const error = bridge.nextJsonError
        if (error) throw Object.assign(new Error(error.message), error)
        return bridge.nextJsonFile
      },
    },

    opener: {
      async openUrl(url: string) {
        bridge.openedUrls.push(url)
      },
    },

    contextMenu: {
      async show(items, position) {
        bridge.menus.push({ items, position })
      },
    },

    notifications: {
      async support() {
        return bridge.notificationSupport
      },
      async send(notification) {
        bridge.sentNotifications.push(notification)
        // Sin soporte no se muestra; decirlo es el contrato.
        return bridge.notificationSupport.canSend
      },
      async setEnabled(enabled) {
        bridge.noticesEnabled = enabled
      },
      async setListening(listening) {
        bridge.noticesListening = listening
      },
      async onActivated(callback) {
        notificationListeners.add(callback)
        return () => notificationListeners.delete(callback)
      },
      async onReplied(callback) {
        replyListeners.add(callback)
        return () => replyListeners.delete(callback)
      },
    },

    updates: {
      async check() {
        return bridge.update
      },
      async download() {
        return {
          phase: 'downloaded' as const,
          current_version: '0.2.0',
          available_version: bridge.update?.version ?? null,
          progress: null,
          message: null,
          unsigned: bridge.update?.unsigned ?? true,
        }
      },
      async snapshot() {
        return bridge.updateState
      },
      async apply() {},
      async onState(callback) {
        updateListeners.add(callback)
        return () => updateListeners.delete(callback)
      },
    },

    migration: {
      async status() { return bridge.migrationStatus },
      async importPending() { return bridge.migrationStatus },
      async retry() { return bridge.migrationStatus },
    },

    isDesktop: () => bridge.desktop,

    emitEngineEvent(event) {
      for (const listener of [...engineListeners]) listener(event)
    },
    emitEngineStatus(status) {
      bridge.engineStatus = status
      for (const listener of [...statusListeners]) listener(status)
    },
    emitUpdateState(state) {
      bridge.updateState = state
      for (const listener of [...updateListeners]) listener(state)
    },
    emitMenuAction(action) {
      for (const listener of [...menuListeners]) listener(action)
    },
    emitOrbAction(action) {
      for (const listener of [...orbListeners]) listener(action)
    },
    emitHandsStop() {
      for (const listener of [...handsListeners]) listener()
    },
    emitWake(event) {
      for (const listener of [...wakeListeners]) listener(event)
    },
    emitOpenRequest(request) {
      for (const listener of [...openListeners]) listener(request)
    },
    activateNotification(target) {
      for (const listener of [...notificationListeners]) listener(target)
    },
    replyNotification(reply) {
      for (const listener of [...replyListeners]) listener(reply)
    },

    reset() {
      handlers.clear()
      engineListeners.clear()
      statusListeners.clear()
      menuListeners.clear()
      orbListeners.clear()
      handsListeners.clear()
      wakeListeners.clear()
      bridge.wakeState = { running: false, threshold: null, frames: 0 }
      openListeners.clear()
      bridge.orbViews.length = 0
      bridge.handsViews.length = 0
      bridge.orbTranscripts.length = 0
      bridge.orbSettings = { shown: true, shortcut: 'CommandOrControl+Shift+Space', shortcutReady: true }
      bridge.calls.length = 0
      bridge.engineCalls.length = 0
      bridge.engineStatus = {
        state: 'stopped',
        engine_version: null,
        protocol_version: null,
        detail: null,
        capabilities: {},
        home_id: null,
      }
      bridge.initialHandoff = { project: null, session: null }
      bridge.openedFiles.length = 0
      bridge.revealedFiles.length = 0
      for (const key of Object.keys(bridge.mediaKinds)) delete bridge.mediaKinds[key]
      bridge.copiedTexts.length = 0
      bridge.copiedImages.length = 0
      bridge.savedImages.length = 0
      bridge.hostLanguage = null
      bridge.indicators = []
      bridge.menus.length = 0
      bridge.sentNotifications.length = 0
      bridge.notificationSupport = { canSend: true, canActivateTarget: true }
      bridge.noticesEnabled = null
      bridge.noticesListening = null
      notificationListeners.clear()
      replyListeners.clear()
      bridge.openedUrls.length = 0
      bridge.nextFileSelection = null
      bridge.filePaths.clear()
      bridge.savedJsonFiles.length = 0
      bridge.nextJsonSave = true
      bridge.nextJsonFile = null
      bridge.nextJsonError = null
      bridge.update = null
      bridge.browserContext = null
      bridge.browserPreview = null
      bridge.browserControlResult = null
      bridge.browserCalls.length = 0
      bridge.browserLayouts.length = 0
      browserListeners.clear()
      shortcutListeners.clear()
      slotCounter = 0
      bridge.desktop = true
      bridge.migrationStatus = { state: 'not_started', pending: false }
    },
  }

  return bridge
}
