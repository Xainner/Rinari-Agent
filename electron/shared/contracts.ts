/**
 * Contratos compartidos entre main y preload (documento 02 §3.1 y §6.1).
 *
 * Los canales son un conjunto cerrado y con nombre. El preload no expone
 * `invoke(channel: string)` ni `ipcRenderer`: publica funciones estrechas que
 * escriben en estos canales, y el main valida en ejecución lo que llega —el
 * tipado de TypeScript no valida nada en tiempo de ejecución—.
 */

import type { EnvironmentIdentity } from './protocol'

/** Canales petición/respuesta del renderer de confianza hacia el main. */
export const CHANNEL = {
  engineStatus: 'rinari:engine.status',
  engineStart: 'rinari:engine.start',
  engineShutdown: 'rinari:engine.shutdown',
  engineRestart: 'rinari:engine.restart',
  /** «Conectar a mi servidor»: Engines emparejados, emparejar, usar y olvidar. */
  enginesList: 'rinari:engines.list',
  enginesPair: 'rinari:engines.pair',
  enginesUse: 'rinari:engines.use',
  enginesForget: 'rinari:engines.forget',
  /** «Usar este equipo desde fuera» (E3): por qué servidor, mantener despierto y el registro. */
  enginesOutsideGet: 'rinari:engines.outside.get',
  enginesOutsideSet: 'rinari:engines.outside.set',
  /** Tu biblioteca (E7c): una clave sellada de un entorno a otro y el relevo del inicio de sesión. */
  enginesCopySecret: 'rinari:engines.copySecret',
  enginesSignInRelayStart: 'rinari:engines.signInRelay.start',
  enginesSignInRelayCancel: 'rinari:engines.signInRelay.cancel',
  /** Despachador de dominio: método de la allowlist + parámetros. */
  command: 'rinari:command',
  windowMinimize: 'rinari:window.minimize',
  windowToggleMaximize: 'rinari:window.toggleMaximize',
  windowRequestClose: 'rinari:window.requestClose',
  windowClampToWorkArea: 'rinari:window.clampToWorkArea',
  dialogOpenFiles: 'rinari:dialog.openFiles',
  /** Guardar / abrir un `.json` que elige la persona (exportar e importar la memoria). */
  dialogSaveJson: 'rinari:dialog.saveJson',
  dialogOpenJson: 'rinari:dialog.openJson',
  openerOpenUrl: 'rinari:opener.openUrl',
  filesOpenExternal: 'rinari:files.openExternal',
  filesRevealInFolder: 'rinari:files.revealInFolder',
  filesMedia: 'rinari:files.media',
  /** Guarda en esta PC, fuera de la caché, un archivo bajado de un servidor (la copia de Rinari). */
  filesKeep: 'rinari:files.keep',
  clipboardWriteText: 'rinari:clipboard.writeText',
  /** «Copiar» y «Descargar» del visor: la imagen que resolvió el Engine. */
  imagesCopy: 'rinari:images.copy',
  imagesSave: 'rinari:images.save',
  /** «Exportar diagnóstico»: qué incluiría el paquete y guardarlo donde diga la persona. */
  diagnosticsPreview: 'rinari:diagnostics.preview',
  diagnosticsExport: 'rinari:diagnostics.export',
  /** «Exportar para revisión» (#79): la parte del Engine + los registros de esas horas. */
  diagnosticsExportReview: 'rinari:diagnostics.exportReview',
  /** Segundo plano: bandeja al cerrar e inicio con el sistema (preferencia de main). */
  appBackgroundGet: 'rinari:app.background.get',
  appBackgroundSet: 'rinari:app.background.set',
  /** Idioma de la interfaz: main lo usa en el menú nativo, la bandeja y sus diálogos. */
  appLanguageSet: 'rinari:app.language.set',
  /** Chats pendientes: número en la barra de tareas y marca en la bandeja. */
  appIndicatorsSet: 'rinari:app.indicators.set',
  /** Ajustes → Avanzado: abre una carpeta conocida (nunca una ruta del renderer). */
  appOpenFolder: 'rinari:app.openFolder',
  /** Ajustes → Avanzado → Motor y Diagnóstico: lo que main lee antes de la ventana (#70, #91, #96). */
  appHostSettingsGet: 'rinari:app.hostSettings.get',
  appHostSettingsSet: 'rinari:app.hostSettings.set',
  /** Reiniciar la app (la aceleración por hardware se aplica al abrir). */
  appRelaunch: 'rinari:app.relaunch',
  appStableReturnPreview: 'rinari:app.stableReturn.preview',
  appStableReturnApply: 'rinari:app.stableReturn.apply',
  /** El orbe (idea-orbe.md §3): el renderer publica en qué anda Presencia y responde al dictado. */
  /** «Oye Rinari»: el detector local de la frase (electron/shared/wake.ts). */
  wakeStart: 'rinari:wake.start',
  wakeStop: 'rinari:wake.stop',
  wakeFrame: 'rinari:wake.frame',
  orbPublish: 'rinari:orb.publish',
  orbTranscript: 'rinari:orb.transcript',
  /** Ajustes → Presencia → «Mostrar el orbe en el escritorio» y el atajo global. */
  orbSettingsGet: 'rinari:orb.settings.get',
  orbSettingsSetShown: 'rinari:orb.settings.setShown',
  /** «Rinari está usando tu PC»: el marco y la píldora con «Detener» (idea-orbe.md §4.5). */
  handsPublish: 'rinari:hands.publish',
  contextMenuShow: 'rinari:contextMenu.show',
  notificationsSupport: 'rinari:notifications.support',
  notificationsSend: 'rinari:notifications.send',
  /** Ajustes → Notificaciones → «Notificaciones del sistema»: main's own notices follow it too. */
  notificationsSetEnabled: 'rinari:notifications.setEnabled',
  /** The app can open what a notice talks about: until then its click waits in main. */
  notificationsSetListening: 'rinari:notifications.setListening',
  updatesCheck: 'rinari:updates.check',
  updatesDownload: 'rinari:updates.download',
  updatesApply: 'rinari:updates.apply',
  /** Estado actual del actualizador: lo que un renderer recargado no vio pasar. */
  updatesSnapshot: 'rinari:updates.snapshot',
  migrationStatus: 'rinari:migration.status',
  migrationStage: 'rinari:migration.importPending',
  migrationCommit: 'rinari:migration.commit',
  migrationVerify: 'rinari:migration.verify',
  migrationFail: 'rinari:migration.fail',
  migrationRetry: 'rinari:migration.retry',
  /** El renderer pide el handoff pendiente del arranque en frío. */
  initialOpenRequest: 'rinari:handoff.initial',

  // Browser nativo (documento 03 §6.1). Intenciones estrechas: metadata,
  // presentación, pestaña, control y navegación autorizada. **No** hay canal
  // para `host.browser.*` ni para `debugger.sendCommand`: el broker es de
  // main, y una respuesta suya no es un permiso que el renderer pueda guardar.
  // Flujos (`project_flow_v1`). Por la regla de AGENTS.md es una llamada al
  // Engine y podría ir en el inventario de comandos; va como intención porque
  // main valida su alcance campo a campo (`assertFlowScope`), cosa que la vía
  // de comandos todavía no hace. Cuando el schema del Engine declare los
  // parámetros de cada método, puede pasar al inventario.
  flowGet: 'rinari:flow.get',
  browserContext: 'rinari:browser.context',
  browserPrepare: 'rinari:browser.prepare',
  browserAttachSlot: 'rinari:browser.attachSlot',
  browserUpdateSlot: 'rinari:browser.updateSlot',
  browserDetachSlot: 'rinari:browser.detachSlot',
  browserSelectTarget: 'rinari:browser.selectTarget',
  browserSetControl: 'rinari:browser.setControl',
  browserNavigate: 'rinari:browser.navigate',
  browserHistory: 'rinari:browser.history',
  browserNewTab: 'rinari:browser.newTab',
  browserCloseTab: 'rinari:browser.closeTab',
  browserClearData: 'rinari:browser.clearData',
  browserPreview: 'rinari:browser.preview',
} as const

/** Canales de main hacia el renderer (unidireccionales). */
export const PUSH = {
  engineEvent: 'rinari:push.engineEvent',
  engineStatus: 'rinari:push.engineStatus',
  menuAction: 'rinari:push.menuAction',
  openRequest: 'rinari:push.openRequest',
  windowState: 'rinari:push.windowState',
  /** Una acción del menú contextual nativo volvió al renderer. */
  contextMenuAction: 'rinari:push.contextMenuAction',
  /** El usuario pulsó una notificación: el renderer resuelve el destino. */
  notificationActivated: 'rinari:push.notificationActivated',
  notificationReplied: 'rinari:push.notificationReplied',
  /**
   * Cambió el contexto del browser de una sesión: pestañas, control o estado.
   * Se empuja para que la toolbar no tenga que sondear —el §10 limita el poll
   * al visor de capturas, y el nativo no lo necesita—.
   */
  browserContextChanged: 'rinari:push.browserContext',
  /**
   * Un atajo del navegador pulsado con el foco en la página que tiene que
   * atender la barra (Ctrl+L: ir a la dirección). La vista nativa se queda
   * con las teclas y el renderer no las ve.
   */
  browserShortcut: 'rinari:push.browserShortcut',
  /** Progreso y estados del updater Electron; nunca contiene rutas ni tokens. */
  updateState: 'rinari:push.updateState',
  /** «Usar este equipo desde fuera»: estado de la conexión, ventanas y registro (E3). */
  outsideChanged: 'rinari:push.outside',
  /** Lo que el dueño hizo en el orbe (escribir, detener, aprobar): lo hace el renderer. */
  orbAction: 'rinari:push.orbAction',
  /** Lo que pasa con «Oye Rinari»: listo, la oyó, se cayó, pausa por bloqueo. */
  wake: 'rinari:push.wake',
  /** «Detener» en la píldora de las manos: el renderer detiene esos chats. */
  handsStop: 'rinari:push.handsStop',
} as const

export type RequestChannel = (typeof CHANNEL)[keyof typeof CHANNEL]
export type PushChannel = (typeof PUSH)[keyof typeof PUSH]

export interface WindowState {
  maximized: boolean
  fullScreen: boolean
  focused: boolean
}

export type EngineState =
  | 'stopped'
  | 'starting'
  | 'handshaking'
  | 'ready'
  | 'degraded'
  | 'restarting'
  | 'failed'

/** Estado del Engine tal como lo ve el renderer. Lo produce el supervisor. */
export interface EngineStatus {
  state: EngineState
  engine_version: string | null
  protocol_version: number | null
  detail: string | null
  capabilities: Record<string, boolean>
  /** Del hello: espacia por home el estado de presentación por sesión. */
  home_id: string | null
  /** El servidor cuando este Engine es el de un Gateway; `null` en este equipo. */
  remote?: { id: string; name: string; server: string } | null
  /**
   * De qué Engine es este estado (plan «Entornos», E2): `local` o el id del
   * servidor emparejado. La app trabaja con todos a la vez.
   */
  engine?: string
  /** El entorno que dijo su `hello`: id, nombre y si el dueño se lo puso. */
  environment?: EnvironmentIdentity | null
  /**
   * La conexión con la que se llegó a `ready`: cambia con cada arranque,
   * reinicio, cambio de servidor o reconexión. El renderer recarga sesiones,
   * catálogo y estado al ver una nueva, la haya pedido quien la haya pedido.
   */
  connection?: number | null
}

/** Un servidor con Rinari Gateway emparejado en este equipo. Sin su token. */
export interface RemoteEngine {
  id: string
  name: string
  /** Origen del servidor: `https://host[:puerto]`. */
  server: string
  device_id: string
  paired_at: string
}

/**
 * Una PC que se ofrece desde fuera a través de un servidor emparejado (E3).
 * `id` es su lugar en el grupo de Engines; `remote`, el servidor por el que llega.
 */
export interface PcEnvironmentView {
  id: string
  remote: string
  environment_id: string
  name: string
  state: 'online' | 'offline'
  engine_version: string | null
  /** Última vez que se vio conectada, en segundos epoch. */
  last_seen: number | null
}

/** Con qué Engine trabaja la app: `active` es `local` o el id de un servidor. */
export interface EnginesView {
  /** El entorno propuesto para una conversación nueva (`local` o un servidor). */
  active: string
  remotes: RemoteEngine[]
  /** Las PCs de esos servidores que se ofrecen desde fuera (E3). */
  pcs?: PcEnvironmentView[]
  /**
   * El límite de subida de cada servidor emparejado, en bytes, de su lista de
   * entornos (E6b): vale para él y para las PCs a las que se llega por él.
   */
  upload_limits?: Record<string, number>
  /** El estado de cada Engine del grupo, el de este equipo incluido (E2). */
  statuses?: EngineStatus[]
}

/** La conexión de salida de este equipo hacia su servidor (E3). */
export type OutsideState =
  | 'off'
  | 'waiting-engine'
  | 'connecting'
  | 'online'
  | 'retrying'
  | 'duplicate'
  | 'removed'
  | 'unpaired'

/** Una ventana de fuera que usa este equipo ahora. */
export interface OutsideWindow {
  id: string
  label: string
  /** desktop, mobile, web, telegram… */
  window: string
}

export interface OutsideLinkStatus {
  state: OutsideState
  /** El servidor emparejado por el que se ofrece este equipo. */
  remote: string | null
  windows: OutsideWindow[]
  /** Por qué no está conectado, con un código delante (`DUPLICATE_ENVIRONMENT: …`). */
  detail: string | null
}

/** Una línea del registro de lo hecho desde fuera. */
export interface OutsideUse {
  at: string
  kind: 'opened' | 'closed' | 'message'
  label: string
  window: string
  session_id?: string
}

/** Lo que guarda este equipo de «Usar este equipo desde fuera»; apagado por defecto. */
export interface OutsideSettings {
  /** El servidor emparejado por el que se ofrece; `null` = apagado. */
  remote: string | null
  /** Enchufado, evita que se suspenda por inactividad (encendido por defecto). */
  keepAwake: boolean
}

export interface OutsideView extends OutsideSettings {
  status: OutsideLinkStatus
  /** Lo último hecho desde fuera, lo más reciente primero. */
  log: OutsideUse[]
  /** Ahora mismo se evita la suspensión (encendido, conectado y enchufado). */
  keepingAwake: boolean
  onBattery: boolean
}

export interface OutsidePatch {
  remote?: string | null
  keepAwake?: boolean
}

/**
 * Copiar una clave de un entorno a otro (plan «Entornos», E7c, D30). Main la
 * pide sellada al de origen y se la entrega al destino: ni la clave ni el
 * sobre vuelven aquí.
 */
export interface SecretCopyRequest {
  /** El Engine que tiene la clave y el que la recibe (ids del grupo). */
  from: string
  to: string
  kind: 'provider' | 'mcp_remote'
  /** La clave de biblioteca del proveedor o el nombre del conector. */
  key: string
}

export interface SecretCopyResult {
  kind: 'provider' | 'mcp_remote'
  key: string
  /** Lo que se llenó allí (`api_key`, `auth-token`, `header-x-api-key`…). */
  filled: string[]
}

/**
 * Iniciar sesión en un conector de otro equipo con el navegador de este
 * (E7c, D31): main escucha aquí la vuelta del navegador y se la pasa a ese Engine.
 */
export interface SignInRelayRequest {
  engine: string
  /** El conector (MCP) o el proveedor (alias o id) de ese Engine. */
  name: string
  /** Qué inicia sesión: un conector (por defecto) o una suscripción de proveedor. */
  kind?: 'mcp' | 'provider'
}

/** Lo que dijo `mcp.auth.start` de ese Engine, con el navegador abierto aquí. */
export interface SignInRelayStart {
  name: string
  flow_id: string
  authorize_url: string
  redirect_uri: string
  browser_opened: boolean
  client?: string
  expires_at?: string
}

/** Emparejar: el enlace del panel o la dirección y el código. */
export interface PairServerRequest {
  link?: string
  server?: string
  code?: string
  name?: string
}

export interface OpenRequest {
  project: string | null
  session: string | null
}

export interface UpdateAvailable {
  version: string
  body?: string
  /** Hasta que exista Authenticode, la UI y evidencia deben decirlo. */
  unsigned: boolean
}

export interface UpdateProgress {
  percent: number
  bytes_per_second: number
  transferred: number
  total: number
}

export interface UpdateState {
  phase: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'applying' | 'error'
  current_version: string
  available_version: string | null
  progress: UpdateProgress | null
  message: string | null
  unsigned: boolean
  /** Una sola vez: pide al renderer que pregunte si aplicar (`rinari update`). */
  prompt?: boolean
}

export type { MigrationStage, MigrationStatus } from './migration'

/**
 * Resultado de un canal petición/respuesta. Los errores viajan como datos, no
 * como excepciones serializadas: una excepción cruzando el puente pierde el
 * código de máquina que la UI necesita para decidir.
 */
export type BridgeResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: string; message: string; retryable?: boolean; details?: Record<string, unknown> } }

/**
 * Un elemento del menú contextual tal como cruza el puente: la función que
 * ejecuta el renderer no es serializable, así que viaja su identificador y la
 * elección vuelve por `PUSH.contextMenuAction`.
 */
/** Operaciones de edición que implementa el sistema, no Rinari. */
export const CONTEXT_MENU_ROLES = ['cut', 'copy', 'paste', 'selectAll'] as const
export type ContextMenuRole = (typeof CONTEXT_MENU_ROLES)[number]

export type ContextMenuItemWire =
  | { kind: 'role'; role: ContextMenuRole; text: string }
  | { kind: 'action'; text: string; id: string }

export interface ContextMenuRequest {
  items: ContextMenuItemWire[]
  x: number
  y: number
}

export interface NotificationSupport {
  canSend: boolean
  canActivateTarget: boolean
}

/**
 * The places of the app a click on a notice opens by itself. Without one,
 * whoever sent the notice knows what its conversation, turn or reply is for.
 */
export const NOTIFICATION_PLACES = ['session', 'schedules', 'connector', 'replies', 'bell'] as const
export type NotificationPlace = (typeof NOTIFICATION_PLACES)[number]

/** Only references, never text: main keeps them to answer a click made after the app closed. */
export interface NotificationTarget {
  kind?: NotificationPlace
  sessionId?: string
  turnId?: string
  /** The permission or the question it is about. */
  requestId?: string
  /** Una respuesta que Presencia propuso (plan 0.4.6 §11.2). */
  proposalId?: string
  /** The scheduled task (`schedules`). */
  taskId?: string
  /** The run a conversation's notice tells of: opening it shows its result. */
  runId?: string
  /** The connector (`connector`): its name in its environment. */
  name?: string
  /** The environment it lives in. */
  engine?: string
  /**
   * Said by main, never by the renderer: the notice went out before this
   * window loaded, so whoever sent it no longer remembers it.
   */
  earlier?: boolean
  /** Botón que se pulsó en la notificación (#64); sin él, fue un clic. */
  action?: NotificationActionId
}

/**
 * Botones de una notificación: abrir, o abrir en el plan. Aprobar un permiso,
 * nunca (#64). `send-reply` envía la respuesta que Presencia propuso, cuyo
 * texto entero es el cuerpo del aviso: lo que sale es lo que el dueño leyó.
 */
export type NotificationActionId = 'open' | 'review-plan' | 'send-reply'

/** Lo que el dueño escribió en «Responder» de la notificación (#64). */
export interface NotificationReply {
  target: NotificationTarget
  text: string
}

/** Segundo plano: la preferencia de main y la verdad del sistema. */
export interface BackgroundSettings {
  /** Cerrar la ventana la oculta en la bandeja en vez de salir. */
  backgroundMode: boolean
  /** El sistema abre la app al iniciar sesión (el usuario pudo cambiarlo fuera). */
  launchAtLogin: boolean
  /** Fuera de la app instalada no se registra el inicio de sesión. */
  launchAtLoginSupported: boolean
}

export interface BackgroundPatch {
  backgroundMode?: boolean
  launchAtLogin?: boolean
}

/** «Exportar para revisión» (#79): lo que el Engine ya preparó, sin secretos. */
export interface ReviewExportRequest {
  files: Record<string, string>
  from?: string | null
  to?: string | null
  includeLogs: boolean
  suggestedName: string
}

/** Cuánto se espera el saludo del Engine: «Automático» lo adapta (#70). */
export type StartupLimit = 'auto' | 30 | 60

/** Ajustes del host para Avanzado → Motor y Diagnóstico (#70, #91, #96). */
export interface HostSettings {
  startupLimit: StartupLimit
  /** El plazo en uso ahora, en s (con «Automático», el calculado). */
  startupLimitS: number
  /** Lo que tardó el último saludo del Engine, en ms. */
  lastStartupMs: number | null
  /** Línea de tiempos del último arranque (#91.6), en ms desde que abrió el proceso. */
  startupTimeline: Array<{ step: string; ms: number }>
  hardwareAcceleration: boolean
  /** Cambió la aceleración y falta reiniciar para aplicarla. */
  restartRequired: boolean
  detailedLogs: boolean
  /** Hasta cuándo, en ISO; se apagan solos a las 24 h. */
  detailedLogsUntil: string | null
  /** Variables que cambian cómo trabaja Rinari; solo lectura y sin secretos. */
  environment: Array<{ name: string; value: string }>
  channel: 'stable' | 'nightly'
  packaged: boolean
}

/** «Volver a la versión normal» desde la Nightly (#96): a qué copia de la base se vuelve. */
export interface StableReturnPreview {
  /** Solo en la Nightly. */
  available: boolean
  backup: { name: string; createdAt: string; from: number; to: number } | null
  /** La versión normal está instalada para este usuario (si no, se abre la página de descargas). */
  stableInstalled: boolean
}

export interface HostSettingsPatch {
  startupLimit?: StartupLimit
  hardwareAcceleration?: boolean
  detailedLogs?: boolean
}

export interface SystemNotificationRequest {
  title: string
  body: string
  target?: NotificationTarget
  /** Botones (Windows y macOS), en orden. */
  actions?: Array<{ id: NotificationActionId; label: string }>
  /** Caja «Responder» (Windows y macOS): lo escrito llega como `notificationReplied`. */
  reply?: { placeholder: string }
  /** Sin sonido del sistema: la app reproduce su propio tono. */
  silent?: boolean
}

export interface OpenExternalFileRequest {
  session_id: string
  path: string
  turn_id?: string
}

/**
 * Guardar un archivo bajado de un servidor en un hueco propio de esta PC: la
 * caché se vacía al abrir la app y una copia de Rinari debe sobrevivir a eso.
 * Un hueco nuevo reemplaza al anterior con el mismo nombre.
 */
export interface KeepFileRequest {
  path: string
  slot: string
}

export interface KeptFile {
  path: string
  size: number
}

/** Archivos que llevaría el paquete de diagnóstico, con su tamaño. */
export interface DiagnosticsPreview {
  /** `bytes` es `null` para el resumen, que se genera al guardar. */
  files: Array<{ name: string; bytes: number | null }>
  totalBytes: number
}

export interface DiagnosticsExportResult {
  saved: boolean
}

/** Qué es un archivo autorizado; `url` solo para imagen, video o audio. */
export interface WorkspaceMedia {
  path: string
  name: string
  size: number
  kind: 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'binary'
  mime: string
  url: string | null
}

export interface OpenFilesRequest {
  multiple?: boolean
  directory?: boolean
  title?: string
}

/** Tamaño máximo de un `.json` que se guarda o se abre con `dialog.*Json`. */
export const JSON_FILE_MAX_BYTES = 8 * 1024 * 1024

/** Guardar un JSON que prepara el renderer donde lo elija la persona. */
export interface SaveJsonRequest {
  /** Solo un nombre de archivo `.json`, nunca una ruta. */
  suggestedName: string
  contents: string
  title?: string
}

export interface SaveJsonResult {
  saved: boolean
  /** Nombre del archivo guardado, sin carpeta. */
  name?: string
}

export interface OpenJsonRequest {
  title?: string
}

/** El `.json` que eligió la persona: su nombre y su texto, nunca la ruta. */
export interface OpenJsonResult {
  name: string
  contents: string
}

// -- browser nativo (documento 03 §6.1) --------------------------------------

/** Una pestaña del contexto. Metadata segura: nada operable desde fuera. */
export interface BrowserTargetView {
  target_id: string
  url: string
  title: string
  active: boolean
}

/**
 * Lo que la UI puede saber del browser de una sesión.
 *
 * Soporte del protocolo, binding vivo y contexto listo son **tres cosas
 * distintas** (§5.2): anunciar `ready` por tener binding haría que la UI
 * mostrara un browser que aún no puede enseñar nada.
 */
export interface BrowserContextView {
  session_id: string
  supported: boolean
  host_registered: boolean
  context_state: 'absent' | 'creating' | 'ready' | 'disconnected' | 'disposed'
  available: boolean
  backend: string | null
  control?: 'agent' | 'user'
  control_state?: 'agent' | 'taking-user-control' | 'user' | 'uncertain'
  control_revision?: number
  active_target_id?: string | null
  targets?: BrowserTargetView[]
}

export interface BrowserControlView {
  control: 'agent' | 'user'
  control_state: string
  control_revision: number
}

export interface BrowserPreviewView {
  target_id: string
  url: string
  image: string
  width: number
  height: number
}

/**
 * Alcance de un flujo: exactamente un id, y el cursor opcional.
 *
 * `before` es el id de una etapa. La respuesta dice si truncó y por dónde
 * seguir; el cliente no compone índices, que se recalculan en cada
 * proyección.
 */
export interface FlowScopeRequest {
  project_id?: string | null
  session_id?: string | null
  before?: string | null
}

/** Geometría que el renderer reserva; main decide dónde se pinta. */
export interface BrowserSlotLayoutRequest {
  slot_id: string
  logical_bounds: { x: number; y: number; width: number; height: number }
  visible_bounds: { x: number; y: number; width: number; height: number }
  shown: boolean
  layout_revision: number
  overlay_depth: number
  occlusions?: Array<{ x: number; y: number; width: number; height: number }>
  /** Radio de las esquinas del hueco, en DIP. */
  corner_radius?: number
}

export interface BrowserSlotLease {
  slot_id: string
  session_id: string
}
