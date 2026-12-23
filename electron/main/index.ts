/**
 * Proceso principal de Rinari Agent bajo Electron (documento 02).
 *
 * Aquí se monta el host y nada más: ventanas, IPC validado, supervisión del
 * Engine y servicios de escritorio. Las sesiones, turnos, políticas,
 * herramientas y proveedores siguen siendo del Engine Python.
 */

import { app, protocol, utilityProcess, BrowserWindow, ClipboardItem, Menu, Notification, clipboard, crashReporter, dialog, nativeImage, powerMonitor, powerSaveBlocker, safeStorage, screen, shell } from 'electron'
import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, hostname, release as osRelease } from 'node:os'
import { join } from 'node:path'

import { APP_ORIGIN, APP_SCHEME, contentTypeFor, resolveAppUrl } from './appScheme'
import { APP_USER_MODEL_ID, IS_NIGHTLY, NIGHTLY_USER_DATA_DIR, PRODUCT_NAME } from './channel'
import { listBackups, pickBackup, restoreBackup, stableExecutable } from './native/backToStable'
import { OTHER_EXECUTABLE, isImageRunning } from './otherChannel'
import {
  BROWSER_PARTITION,
  BrowserRegistry,
  PRESENCE_PARTITION,
  type ContextEntry,
  type TargetEntry,
} from './browser/BrowserRegistry'
import { InboxWatcher, type InboxHome, type WatchedPage } from './presence/inboxWatcher'
import { findPresenceHome, inboxSignalParams, type PresenceSource } from './presence/presenceHome'
import { DirectConversations } from './presence/directUse'
import { keptKind } from './browser/keptContext'
import { hostContextView, nativeContextView, noNativeBrowser } from './browser/contextView'
import { HiddenWake } from './browser/hiddenWake'
import { isHostChannelEvent, isNavigableUrl } from './browser/operations'
import { loadPage } from './browser/loadPage'
import { withTargetStates } from './browser/tabs'
import { browserShortcut, type BrowserShortcut } from '../shared/browserShortcuts'
import { ViewLayoutCoordinator } from './browser/ViewLayoutCoordinator'
import { ENGINE_BROKER_CAPABILITY, NativeBrowserHost } from './browser/NativeBrowserHost'
import { bundleFileName, createDiagnostics, logsDirFor } from './diagnostics'
import { EngineCommandError, EngineSupervisor } from './engine/EngineSupervisor'
import { EnginePool, EngineRoutes, LOCAL_ENGINE } from './engine/EnginePool'
import { commandParamText, translateCommand } from './engine/translateCommand'
import { EngineTargets, RemoteSetupError, enginesFile, type EngineTarget, type EnginesView } from './remote/engineTargets'
import { RemoteFileError, createRemoteFiles, uploadLocalPaths } from './remote/remoteFiles'
import { HostLink, type OutsideServer } from './remote/hostLink'
import { HostFiles } from './remote/hostFiles'
import { PcEnvironments, fetchEnvironments } from './remote/pcEnvironments'
import { copySecret } from './remote/secretCopy'
import { SignInRelay } from './remote/signInRelay'
import { nodeSocket } from './engine/WebSocketTransport'
import { PROTOCOL_NAME, type EnvironmentIdentity, type Hello } from '../shared/protocol'
import { registerIpc, type HostServices } from './ipc/register'
import { SenderRegistry, originOf } from './ipc/validateSender'
import { canPush } from './ipc/pushGuard'
import { QuitCoordinator, confirmsQuit, quitQuestion, quitStops } from './lifecycle/QuitCoordinator'
import { defaultMigrationDirectory, MigrationService } from './migration/MigrationService'
import { createBackground, HIDDEN_START_ARG, type Background } from './native/background'
import { HandoffQueue, openRequestFromData, parseOpenRequest } from './native/handoff'
import { runRequestedUpdate, updateRequestFromData, wantsUpdate } from './updates/cliRequest'
import { markAllReadFromData, markAllReadTask, wantsMarkAllRead } from './native/jumpList'
import { buildApplicationMenu } from './native/menu'
import { createNoticeMemory } from './native/noticeMemory'
import { createNotifications } from './native/notifications'
import { createMediaRegistry, mediaToken, serveMedia } from './native/mediaFiles'
import { createContextMenu, createDialogs, createOpener } from './native/services'
import { createTrayController } from './native/tray'
import { createIndicators, indicatorsDir } from './native/indicators'
import { hostLanguageFromLocale, hostText, type HostText } from './native/hostText'
import { createImages } from './native/images'
import { createUpdates, logUpdate } from './updates/createUpdates'
import { updateInProgress, updateLockPath } from './updates/updateLock'
import { clampToWorkArea, createMainWindow, hardenAppContents, presentWindow } from './window'
import { ORB_SHORTCUT, createOrbController, type OrbController } from './orb/orbWindow'
import { createWakeDetector } from './voice/wake'
import { registerOrbIpc } from './orb/ipc'
import { createHandsFrame, type HandsFrame } from './hands/handsFrame'
import { registerHandsIpc } from './hands/ipc'
import type { Rect } from './orb/placement'
import { installSpellMenu } from './native/spellMenu'
import { buildReviewZip } from './diagnostics/reviewExport'
import {
  activeEnvironment,
  applyHostSettingsPatch,
  detailedLogsActive,
  handshakeLimitMs,
  loadHostSettings,
  saveHostSettings,
} from './native/hostSettings'
import { PUSH, type EngineStatus, type HostSettings, type OpenRequest, type OutsideUse, type OutsideView } from '../shared/contracts'

const DEV_SERVER = process.env.RINARI_DEV_SERVER_URL
const isDev = Boolean(DEV_SERVER)
const UPDATE_E2E_ENABLED = process.env.RINARI_BUILD_UPDATE_E2E === '1'

// Los accesos directos abrían la app con la carpeta de instalación como
// directorio de trabajo, y el Engine y todo lo que lanza (MCP, git, node…) la
// heredaban: un hijo vivo bloqueaba la carpeta y la actualización fallaba con
// «os error 32». La app instalada trabaja desde la carpeta del usuario.
if (app.isPackaged) {
  try {
    process.chdir(app.getPath('home'))
  } catch (error) {
    console.warn('[rinari] no se pudo cambiar el directorio de trabajo:', error)
  }
}
const updateE2EProfile = UPDATE_E2E_ENABLED ? process.env.RINARI_UPDATE_E2E_PROFILE : undefined
if (updateE2EProfile) app.setPath('userData', updateE2EProfile)
// La Nightly guarda sus datos de la app (ventana, registros, ajustes de
// escritorio, candado de instancia única) aparte de la normal, antes de que
// nada los lea. `~/.rinari` sigue siendo el mismo.
else if (IS_NIGHTLY) {
  app.setName(PRODUCT_NAME)
  app.setPath('userData', join(app.getPath('appData'), NIGHTLY_USER_DATA_DIR))
}

// Registros persistentes y volcados de fallo, solo en este equipo: «Exportar
// diagnóstico» los empaqueta si la persona lo pide. Nada se sube.
crashReporter.start({ uploadToServer: false })
const diagnostics = createDiagnostics({
  logsDir: logsDirFor(app.getPath('userData')),
  crashDir: app.getPath('crashDumps'),
  appVersion: app.getVersion(),
  versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
  os: { platform: process.platform, release: osRelease(), arch: process.arch },
  engine: {
    status: () => engine.status(),
    diagnostics: () => engine.request('engine.diagnostics', {}),
  },
  extraLogFiles: [join(logsDirFor(app.getPath('userData')), 'updater.log')],
  // `hostSettings` se carga justo después; hasta entonces, normal.
  detailed: () => detailedLogsActive(hostSettings),
})
diagnostics.captureConsole()
diagnostics.watchProcess()

// Lo que main necesita antes de la ventana (#70, #91, #96). La aceleración por
// hardware solo se puede apagar antes de `ready`: cambiarla pide reiniciar.
const hostSettingsPath = join(app.getPath('userData'), 'host-settings.json')
let hostSettings = loadHostSettings(hostSettingsPath)
const hardwareAccelerationAtStart = hostSettings.hardwareAcceleration
if (!hardwareAccelerationAtStart) app.disableHardwareAcceleration()

function persistHostSettings(): void {
  try {
    saveHostSettings(hostSettingsPath, hostSettings)
  } catch (error) {
    console.error('[rinari] no se pudieron guardar los ajustes del host:', error)
  }
}

/**
 * Línea de tiempos del arranque (#91.6), en ms desde que abrió el proceso.
 * Se escribe en `app.log` cuando el Engine saluda y se ve en Avanzado.
 */
const startupTimeline: Array<{ step: string; ms: number }> = []
let startupLogged = false
function markStartup(step: string): void {
  if (startupTimeline.some((entry) => entry.step === step)) return
  startupTimeline.push({ step, ms: Math.round(performance.now()) })
  if (step === 'engine-hello' && !startupLogged) {
    startupLogged = true
    diagnostics.log('info', `startup ${startupTimeline.map((entry) => `${entry.step} ${entry.ms}ms`).join(' · ')}`)
  }
}
markStartup('process')

/** Raíz del renderer construido: en los recursos si está empaquetado. */
function rendererRoot(): string {
  return app.isPackaged ? join(app.getAppPath(), 'dist') : join(__dirname, '..', 'dist')
}

// La identidad de Windows agrupa la ventana en la barra de tareas y le da el
// icono de su acceso del menú Inicio. En desarrollo es otra: Electron deja un
// `Electron.lnk` para el `electron.exe` con la identidad que reciba, y si fuese
// la de la app instalada, la barra mostraría el icono de Electron para ambas.
if (process.platform === 'win32') {
  app.setAppUserModelId(app.isPackaged ? APP_USER_MODEL_ID : 'com.rinari.agent.dev')
}

// El esquema propio debe declararse antes de que la app esté lista.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
])

let mainWindow: BrowserWindow | null = null
let unregisterIpc: (() => void) | null = null
/** El orbe de Presencia (idea-orbe.md §3); se crea con la app lista. */
let orb: OrbController | null = null
let unregisterOrbIpc: (() => void) | null = null
/** Segundo plano (bandeja, inicio con el sistema); se crea al estar listo `app`. */
let background: Background | null = null

/**
 * Trae la ventana al frente desde la bandeja, una notificación o una segunda
 * instancia: la muestra si estaba oculta o la revela si arrancó en la bandeja.
 */
function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) presentWindow(mainWindow)
  else openWindow()
}

/**
 * Textos de main en el idioma de la interfaz. Hasta que el renderer lo dice
 * (primer arranque) vale el del sistema; después, el guardado.
 */
function currentHostText(): HostText {
  return hostText(background?.language ?? hostLanguageFromLocale(app.getLocale()))
}

/** Tarea de la barra de tareas (#84); solo instalada, en Windows. */
function installJumpList(): void {
  if (process.platform !== 'win32' || !app.isPackaged) return
  try {
    app.setUserTasks([markAllReadTask(process.execPath, currentHostText())])
  } catch (error) {
    console.warn('[rinari] jump list:', error)
  }
}

/** Menú de aplicación; se rehace cuando la interfaz cambia de idioma. */
function installApplicationMenu(): void {
  Menu.setApplicationMenu(
    buildApplicationMenu({
      getWindow: () => mainWindow,
      onAction: (id) => send(PUSH.menuAction, id),
      // El menú entra por la misma autoridad que el resto.
      onQuit: () => void quitCoordinator.requestQuit('menu'),
      text: currentHostText(),
    }),
  )
}

const tray = createTrayController({
  onOpen: showMainWindow,
  onAction: (id) => send(PUSH.menuAction, id),
  // «Salir» del icono entra por la misma autoridad que el menú y la X.
  onQuit: () => void quitCoordinator.requestQuit('tray'),
  orb: () => ({ available: orb?.available() ?? false, visible: orb?.visible() ?? false }),
  onToggleOrb: () => orb?.toggleVisible(),
  text: currentHostText,
})

const indicators = createIndicators({
  getWindow: () => mainWindow,
  setTray: (image, tooltip) => tray.setIndicator(image, tooltip),
  dir: () => indicatorsDir(app.isPackaged, process.resourcesPath, __dirname),
})
/**
 * Origen del renderer de confianza: el esquema propio en producción y el del
 * dev server cuando lo hay. El registro del emisor usa **este** valor, no
 * `APP_ORIGIN` a secas: en desarrollo la página se carga desde Vite y, con la
 * comparación exacta, todo el IPC respondía FORBIDDEN.
 */
const TRUSTED_ORIGIN = DEV_SERVER ? (originOf(DEV_SERVER) ?? APP_ORIGIN) : APP_ORIGIN
const registry = new SenderRegistry(TRUSTED_ORIGIN)
/** La página del orbe: su propio registro, con canales propios y mucho más estrechos. */
const orbRegistry = new SenderRegistry(TRUSTED_ORIGIN)
/** La píldora de las manos: otro registro, que solo puede pedir «Detener». */
const handsRegistry = new SenderRegistry(TRUSTED_ORIGIN)
/** «Rinari está usando tu PC» (idea-orbe.md §4.5): el marco de cada pantalla y la píldora. */
let handsFrame: HandsFrame | null = null
/** «Oye Rinari» (idea-conversacion.md §6): el detector local de la frase. */
const wakeWord = createWakeDetector({
  fork: () =>
    utilityProcess.fork(join(__dirname, 'voice-worker.cjs'), [], {
      serviceName: 'Rinari Oye Rinari',
      stdio: 'ignore',
    }),
  modelDirectory: app.isPackaged ? join(process.resourcesPath, 'voice') : join(__dirname, '..', 'resources', 'voice'),
  emit: (event) => send(PUSH.wake, event),
  // En la bandeja la ventana sigue viva pero Chromium la frena: el micrófono no.
  throttle: (enabled) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.setBackgroundThrottling(enabled)
  },
})
let unregisterHandsIpc: (() => void) | null = null
const handoff = new HandoffQueue()
const migration = new MigrationService(defaultMigrationDirectory())

function send(channel: string, payload: unknown): void {
  // Solo al renderer de confianza, y solo mientras siga en su origen: si
  // cargara otro contenido, dejaría de recibir eventos del Engine aunque ya
  // no pudiera invocar IPC privilegiado.
  const window = mainWindow
  if (!window || window.isDestroyed()) return
  const target = { url: window.webContents.getURL(), destroyed: false }
  if (!canPush(target, TRUSTED_ORIGIN, originOf)) return
  window.webContents.send(channel, payload)
}

/**
 * Host del browser nativo (documento 03 §5, §6). Se construye tarde porque
 * necesita la ventana; hasta entonces, `browserHost` es `null` y los eventos
 * del Engine siguen su camino normal.
 */
let browserHost: NativeBrowserHost | null = null
let browserRegistry: BrowserRegistry | null = null

/**
 * Crea el navegador de una sesión en el host y en el Engine. La vista nace en
 * blanco; la primera navegación la pide el usuario, una herramienta o una
 * bandeja de Presencia.
 */
async function prepareBrowserContext(sessionId: string): Promise<unknown> {
  if (keptForPresence(sessionId)) {
    // Presencia vive en otro entorno: el Engine de aquí no tiene su
    // conversación. Su navegador de este equipo lo prepara el host solo, o es
    // el de su uso directo de aquí.
    if (!browserRegistry) throw new Error('the browser is not ready')
    const context = browserRegistry.ensureHostContext(sessionId, PRESENCE_PARTITION, directConversations.directOf(sessionId))
    if (context.order.length === 0) {
      const target = browserRegistry.createTarget(context)
      await target.view.webContents.loadURL('about:blank')
      await browserRegistry.attach(target)
      await publishTargetsOf(context)
    }
    return keptView(sessionId)
  }
  const view = await engine.request('browser.context.prepare', { session_id: sessionId })
  const context = browserRegistry?.ensureContext(sessionId)
  if (!context) return view
  // Preparar no le pide nada al host, así que el id del Engine sólo se
  // conocía con la primera operación del agente. Sin él la lista de
  // pestañas no llega al Engine y el panel se quedaba en «Preparando el
  // navegador…» sin dejar escribir una dirección.
  browserHost?.adoptEngineContext(context, (view as { context_id?: unknown }).context_id)
  if (context.order.length === 0) {
    const target = browserRegistry!.createTarget(context)
    await target.view.webContents.loadURL('about:blank')
    await browserRegistry!.attach(target)
  }
  // La vista de arriba se leyó sin pestañas: se devuelve la de después de
  // que el Engine las tenga.
  await browserHost?.publishTargets(context.contextId)
  return await engine.request('browser.context.get', { session_id: sessionId })
}

/**
 * El navegador que este equipo guarda para Presencia cuando vive en otro
 * entorno (un servidor): sus bandejas de página viven aquí, donde el dueño
 * puede entrar, aunque el Engine de aquí no tenga su conversación (plan 0.4.6
 * §11.2). Ni el Engine ni su broker saben de él (`hostOnly`).
 */
function keptForPresence(sessionId: string): boolean {
  if (keptKind(browserRegistry?.contextForSession(sessionId), sessionId)) return true
  const home = inboxWatcher.presenceEngine
  return home !== null && home !== LOCAL_ENGINE && inboxWatcher.presenceSessionId === sessionId
}

/**
 * La vista de ese navegador para la conversación `sessionId`: la describe el
 * host si solo lo guarda él, o el Engine de aquí si lo adoptó su uso directo
 * (con el id de esa). `null` si esta conversación no tiene uno guardado aquí.
 */
async function keptView(sessionId: string): Promise<unknown | null> {
  const context = browserRegistry?.contextForSession(sessionId)
  const kind = keptKind(context, sessionId)
  if (!context || !kind) return null
  const view =
    kind === 'host'
      ? hostContextView(sessionId, browserRegistry!.describeTargets(context), context.activeTargetId)
      : { ...((await engine.request('browser.context.get', { session_id: context.sessionId })) as object), session_id: sessionId }
  return withTargetStates(view, browserRegistry!.targetStates(context))
}

/** Las pestañas de un contexto cambiaron: al Engine (que avisa a la UI) o, si es del host, a la UI directamente. */
function publishTargetsOf(context: ContextEntry): Promise<void> {
  if (context.hostOnly) {
    publishBrowserContext(context.sessionId)
    return Promise.resolve()
  }
  return browserHost?.publishTargets(context.contextId) ?? Promise.resolve()
}

/**
 * El navegador de las bandejas: el de su conversación si vive aquí, o el que
 * este equipo le guarda si vive en otro entorno. En los dos, en su perfil.
 */
async function inboxContext(home: InboxHome): Promise<ContextEntry> {
  if (!browserRegistry) throw new Error('the browser is not ready')
  if (home.engine !== LOCAL_ENGINE) {
    return browserRegistry.ensureHostContext(home.sessionId, PRESENCE_PARTITION, directConversations.directOf(home.sessionId))
  }
  const existing = browserRegistry.contextForSession(home.sessionId)
  // Un navegador suyo que nació antes de saber cuál era su conversación
  // quedó en el perfil de los chats: se rehace en el suyo.
  if (existing && existing.partition !== PRESENCE_PARTITION) browserRegistry.disposeContext(existing.contextId)
  if (!browserRegistry.contextForSession(home.sessionId)) await prepareBrowserContext(home.sessionId)
  const context = browserRegistry?.contextForSession(home.sessionId)
  if (!context) throw new Error('the browser is not ready')
  return context
}

/** Cuánto se espera a que un servidor diga si Presencia vive allí. */
const PRESENCE_ASK_MS = 8_000

/**
 * Dónde puede vivir Presencia cuyas bandejas de página guarda este equipo:
 * aquí o en un servidor, si conocen el modo. No en otra PC alcanzable por el
 * servidor: esa tiene su propia app abierta (sin ella no se alcanza) y vigila
 * las suyas.
 */
function presenceSources(): PresenceSource[] {
  return engines.ids().flatMap((id) => {
    if (pcEnvironments.view(id)) return []
    const supervisor = engines.get(id)
    const status = supervisor.status()
    if (status.state !== 'ready' || status.capabilities.presence_v1 !== true) return []
    return [{ engine: id, get: () => supervisor.request('presence.get', {}, id === LOCAL_ENGINE ? undefined : PRESENCE_ASK_MS) }]
  })
}

/** Vuelve a mirar dónde vive y sus bandejas, si ya hay ventana con navegador. */
function syncInboxes(): void {
  if (browserRegistry) void inboxWatcher.sync()
}

function watchedPage(entry: TargetEntry): WatchedPage {
  const contents = entry.view.webContents
  return {
    targetId: entry.targetId,
    url: () => (contents.isDestroyed() ? '' : contents.getURL()),
    title: () => (contents.isDestroyed() ? '' : contents.getTitle()),
    onTitle: (listener) => {
      const onTitle = (_event: unknown, title: string) => listener(title)
      contents.on('page-title-updated', onTitle)
      return () => {
        if (!contents.isDestroyed()) contents.off('page-title-updated', onTitle)
      }
    },
    destroyed: () => contents.isDestroyed(),
  }
}

/**
 * «Rinari atiende tus mensajes» (plan 0.4.6 §11.2): las bandejas de tipo
 * página viven como pestañas del navegador de este equipo, en el perfil de
 * Presencia; su contador de no leídos llega al Engine donde vive ella (aquí o
 * en un servidor), que la despierta.
 */
const inboxWatcher = new InboxWatcher({
  presence: () => findPresenceHome(presenceSources(), LOCAL_ENGINE),
  pages: async (home) => {
    const context = await inboxContext(home)
    return context.order
      .map((targetId) => context.targets.get(targetId))
      .filter((entry): entry is TargetEntry => Boolean(entry))
      .map(watchedPage)
  },
  open: async (home, url) => {
    const context = browserRegistry?.contextForSession(home.sessionId)
    if (!context || !browserRegistry) throw new Error('the browser is not ready')
    // En segundo plano: abrir una bandeja no cambia la pestaña que se ve ni
    // aquella sobre la que opera el agente.
    const entry = browserRegistry.createTarget(context, { background: true })
    await entry.view.webContents.loadURL('about:blank')
    await browserRegistry.attach(entry)
    try {
      await loadPage(entry.view.webContents, url)
    } finally {
      await publishTargetsOf(context)
    }
    return watchedPage(entry)
  },
  watch: (home, page) => {
    const context = browserRegistry?.contextForSession(home.sessionId)
    const entry = context ? browserRegistry!.target(context.contextId, page.targetId) : undefined
    if (entry) browserRegistry!.watchPage(entry)
  },
  close: async (home, targetIds) => {
    const context = browserRegistry?.contextForSession(home.sessionId)
    if (!context || !browserRegistry) return
    for (const targetId of targetIds) browserRegistry.closeTarget(context, targetId)
    // El que este equipo le guardaba ya no le sirve a nadie: se suelta, y un
    // panel abierto deja de enseñarlo.
    if (context.hostOnly && context.order.length === 0) {
      browserRegistry.disposeContext(context.contextId)
      send(PUSH.browserContextChanged, noNativeBrowser(home.sessionId))
      return
    }
    await publishTargetsOf(context)
    // El de su uso directo de aquí sigue siendo de esa conversación; la suya
    // de allí deja de verlo.
    if (context.keptFor === home.sessionId && context.sessionId !== home.sessionId) {
      browserRegistry.releaseKept(context)
      send(PUSH.browserContextChanged, noNativeBrowser(home.sessionId))
    }
  },
  signal: async (home, inboxId, count, title, baseline) => {
    // Viviendo ella en otro entorno, la página está en esta PC: se le dice cuál.
    await engines
      .get(home.engine)
      .request('presence.inbox.signal', inboxSignalParams(home, LOCAL_ENGINE, localEnvironment, inboxId, count, title, baseline))
  },
  onError: (message, error) => diagnostics.log('warn', `${message}: ${error instanceof Error ? error.message : String(error)}`),
})
let layoutCoordinator: ViewLayoutCoordinator | null = null
/** Observadores de eventos del Engine; sólo los usa la prueba vertical. */
const engineEventTaps = new Set<(event: Record<string, unknown>) => void>()

/**
 * «Conectar a mi servidor»: el Engine de este equipo o el de un servidor con
 * Rinari Gateway. El token de cada servidor se guarda cifrado y no sale de main.
 */
const engineTargets = new EngineTargets({
  ...enginesFile(join(app.getPath('userData'), 'engines.json')),
  canEncrypt: () => safeStorage.isEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (data) => safeStorage.decryptString(data),
  fetch: (input, init) => fetch(input, init),
  deviceName: () => hostname(),
})
/** Archivos del Engine de un servidor: se descargan aquí para abrirlos; los adjuntos se suben. */
const remoteFilesDir = join(app.getPath('userData'), 'remote-files')
const remoteFiles = createRemoteFiles({
  cacheDir: remoteFilesDir,
  // La copia de Rinari vive fuera de la caché, que se vacía al abrir la app.
  keptDir: join(app.getPath('userData'), 'kept'),
  fetch: (input, init) => fetch(input, init),
})

/**
 * Las PCs que se ofrecen desde fuera a través de cada servidor emparejado
 * (plan «Entornos», E3): una conexión más por PC, con el token del servidor.
 */
const pcEnvironments = new PcEnvironments()

/** Con qué conectar el Engine `engineId` del grupo: este equipo, un servidor o una PC de un servidor. */
function targetFor(engineId: string): EngineTarget | null {
  const pc = pcEnvironments.view(engineId)
  if (pc) {
    const server = engineTargets.targetFor(pc.remote)
    if (server?.kind !== 'remote') return null
    return { ...server, id: engineId, name: pc.name, environment: pc.environment_id }
  }
  return engineTargets.targetFor(engineId)
}

/** El servidor de un Engine del grupo con su token (y la PC, si es una), o `null` con el de este equipo. */
function remoteFor(
  engineId: string | null | undefined,
): { id: string; server: string; token: string; environment?: string } | null {
  if (!engineId || engineId === LOCAL_ENGINE) return null
  const target = targetFor(engineId)
  return target?.kind === 'remote'
    ? { id: target.id, server: target.server, token: target.token, environment: target.environment }
    : null
}

/** Los servidores emparejados que se pueden conectar (su token se descifra). */
function pairedRemoteIds(): string[] {
  return engineTargets.remoteIds().filter((id) => engineTargets.targetFor(id) !== null)
}

/**
 * Deja el grupo con los servidores emparejados y sus PCs. Una PC sin conexión
 * entra sin conectar (se ve «sin conexión»); cuando la lista dice que volvió,
 * se conecta. No se reintenta en bucle (D3).
 */
async function syncPool(): Promise<void> {
  const pcs = pcEnvironments.views()
  const online = new Set(pcs.filter((pc) => pc.state === 'online').map((pc) => pc.id))
  const known = new Set(engines.ids())
  await engines.sync([...pairedRemoteIds(), ...pcs.map((pc) => pc.id)], (id) => !pcEnvironments.view(id) || online.has(id))
  for (const pc of pcs) {
    if (!engines.has(pc.id)) continue
    const supervisor = engines.get(pc.id)
    const state = supervisor.status().state
    if (online.has(pc.id) && (state === 'failed' || state === 'stopped') && known.has(pc.id)) {
      void supervisor.start().catch(() => undefined)
    }
    // El renderer conoce las entradas nuevas por su estado.
    send(PUSH.engineStatus, supervisor.status())
  }
}

/** La lista de entornos de un servidor, al conectar con él. */
async function refreshPcs(remoteId: string): Promise<void> {
  const target = engineTargets.targetFor(remoteId)
  if (target?.kind !== 'remote') return
  try {
    const list = await fetchEnvironments((input, init) => fetch(input, init), target.server, target.token)
    if (pcEnvironments.apply(remoteId, list)) await syncPool()
  } catch (error) {
    diagnostics.log('warn', `environment ${remoteId}: could not read its environments (${error instanceof Error ? error.message : String(error)})`)
  }
}

/**
 * De qué entorno es cada conversación, aprobación y pregunta (plan
 * «Entornos», E2): un comando o un archivo de una conversación va a su Engine.
 */
const engineRoutes = new EngineRoutes()
/** Las conversaciones de uso directo de este equipo y la de Presencia en un servidor de cada una. */
const directConversations = new DirectConversations()

function remoteError(error: unknown): unknown {
  if (error instanceof RemoteFileError || error instanceof RemoteSetupError) {
    return new EngineCommandError(error.code, error.message)
  }
  return error
}

/**
 * El Engine de un servidor emparejado, en el grupo. Sus eventos y su estado
 * van al renderer con su id; lo privado del broker de este equipo no aplica.
 */
function remoteEngine(id: string): EngineSupervisor {
  return new EngineSupervisor({
    id,
    // Ya olvidado o con un token ilegible: la conexión falla y se dice.
    target: () => targetFor(id) ?? { kind: 'remote', id, name: '', server: '', token: '' },
    handshakeTimeoutMs: () => handshakeLimitMs(hostSettings),
    onEvent: (event) => {
      if (isHostChannelEvent(event)) return
      const frame = event as { event?: unknown; payload?: unknown }
      if (frame.event === 'environments.changed') {
        // La lista del servidor cambió (una PC entró o salió): llega por
        // cualquier conexión con él, también por la de una de sus PCs.
        const remote = pcEnvironments.view(id)?.remote ?? id
        if (pcEnvironments.apply(remote, frame.payload)) void syncPool()
        return
      }
      // Presencia encendida, apagada, movida o con bandejas nuevas allí: las
      // de página de este equipo siguen adonde vive (plan 0.4.6 §11.2).
      if (frame.event === 'presence.autonomy.changed') {
        const what = (frame.payload as { what?: unknown } | undefined)?.what
        if (what === 'settings' || what === 'messages') syncInboxes()
      }
      engineRoutes.learnEvent(id, event)
      signInRelay.engineEvent(id, event)
      send(PUSH.engineEvent, { ...event, engine: id })
    },
    onStatus: (status: EngineStatus) => {
      if (status.state === 'ready' || status.state === 'failed') {
        diagnostics.log('info', `environment ${id}: ${status.state}${status.detail ? ` (${status.detail})` : ''}`)
      }
      // Si Presencia vive en este servidor, sus bandejas se miran mientras responde.
      if (status.state === 'ready') syncInboxes()
      else if (status.state !== 'starting' && status.state !== 'handshaking') {
        inboxWatcher.engineLost(id)
        syncInboxes()
      }
      // Al conectar con un servidor se lee su lista de PCs (E3).
      if (status.state === 'ready' && !pcEnvironments.view(id)) void refreshPcs(id)
      send(PUSH.engineStatus, status)
    },
    onStderr: (line) => diagnostics.engineStderr(line),
  })
}

const engine = new EngineSupervisor({
  id: LOCAL_ENGINE,
  // El de este equipo. Los servidores emparejados tienen el suyo en el grupo.
  target: () => ({ kind: 'local' }),
  // El plazo del saludo se adapta a lo que tardó la última vez (#70).
  handshakeTimeoutMs: () => handshakeLimitMs(hostSettings),
  // Registros detallados: el Engine también escribe sus avisos de detalle.
  engineEnv: (): Record<string, string> => (detailedLogsActive(hostSettings) ? { RINARI_LOG_LEVEL: 'DEBUG' } : {}),
  onStarted: (ms) => {
    markStartup('engine-hello')
    hostSettings = { ...hostSettings, lastStartupMs: ms }
    persistHostSettings()
  },
  onEvent: (event) => {
    // El canal privado del broker se descarta **antes** de mirar si hay host.
    // El §5.4 prohíbe entregar esas solicitudes a `runtimeStore`/React, y eso
    // vale también cuando llegan antes de que exista la ventana: sin esta
    // comprobación, un frame privado en ese hueco acababa en el renderer.
    if (isHostChannelEvent(event)) {
      browserHost?.handleEngineEvent(event)
      return
    }
    // Una transición de control ya confirmada: main aplica la barrera aquí y
    // no al pedirla, porque el Engine la resuelve en un worker (§7).
    const frame = event as { event?: unknown; payload?: Record<string, unknown> }
    if (frame.event === 'browser.control.changed' && frame.payload) {
      const sessionId = frame.payload.session_id
      const state = frame.payload.control_state
      if (typeof sessionId === 'string' && typeof state === 'string') {
        browserHost?.applyControl(sessionId, state)
        // La barra del navegador relee quién manda y si Rinari espera a que
        // termines (#46): el cambio lo decidió el Engine, no un botón.
        publishBrowserContext(sessionId)
      }
    }
    for (const tap of engineEventTaps) tap(event as unknown as Record<string, unknown>)
    if (frame.event === 'presence.autonomy.changed') {
      const what = frame.payload?.what
      if (what === 'settings' || what === 'messages') syncInboxes()
    }
    if (frame.event === 'environment.changed' && frame.payload) {
      // Nombre nuevo o id renovado: lo que se registra fuera y la PC que no se lista.
      const environment = frame.payload.environment as EnvironmentIdentity | undefined
      if (environment && typeof environment.id === 'string') {
        localEnvironment = environment
        if (pcEnvironments.setOwn(environment.id)) void syncPool()
      }
    }
    hostLink?.engineEvent(event as unknown as Record<string, unknown>)
    engineRoutes.learnEvent(LOCAL_ENGINE, event)
    directConversations.learnEvent(event)
    send(PUSH.engineEvent, { ...event, engine: LOCAL_ENGINE })
  },
  onStatus: (status: EngineStatus) => {
    diagnostics.engineStatus(status)
    send(PUSH.engineStatus, status)
    // «Usar este equipo desde fuera»: con cada conexión nueva se registra otra
    // vez con su `hello`; caído, fuera se ve «sin conexión».
    if (status.state === 'ready') {
      localEnvironment = status.environment ?? null
      if (pcEnvironments.setOwn(localEnvironment?.id ?? null)) void syncPool()
      // Un Engine nuevo no sabe por qué servidor se ofrece este equipo.
      hostDeclared = false
      void declareHost(hostLink?.serverInfo() ?? null)
      hostLink?.engineReady()
    } else if (status.state !== 'starting' && status.state !== 'handshaking') {
      hostLink?.engineDown()
    }
    // Dejar de estar listo revoca el binding. Sin esto, reiniciar el Engine
    // sin cerrar la ventana dejaba `registered` en `true` para siempre y la
    // instancia nueva no se registraba nunca.
    if (status.state !== 'ready') {
      browserHost?.onEngineLost(status.state)
      // Las de una Presencia que vive en un servidor no dependen de este Engine.
      inboxWatcher.engineLost(LOCAL_ENGINE)
    }
    // El binding se pide cuando hay Engine listo, no al abrir la ventana: el
    // registro sólo significa algo contra una instancia viva, y un Engine que
    // se reinicia acuña una nueva (§5.2).
    //
    // Se comprueba la capability antes de llamar: un Engine antiguo se degrada
    // al visor de capturas y **no** recibe métodos desconocidos una y otra vez.
    // El navegador nativo es de este equipo: con el Engine de un servidor no se
    // registra (el Gateway no reenvía `host.browser.*`) y queda el visor de capturas.
    if (
      status.state === 'ready' &&
      browserHost &&
      !browserHost.registered &&
      !status.remote &&
      status.capabilities[ENGINE_BROKER_CAPABILITY] === true
    ) {
      // Las bandejas de Presencia se abren con el navegador ya registrado.
      void browserHost.register().then(() => inboxWatcher.sync())
    }
  },
  onStderr: (line) => diagnostics.engineStderr(line),
  resourceDir: process.resourcesPath,
  packaged: app.isPackaged,
})

/**
 * Todos los Engines a la vez (plan «Entornos», E2): el de este equipo
 * (`engine`, que conserva el navegador nativo, los procesos y el
 * diagnóstico) y uno por servidor emparejado.
 */
const engines = new EnginePool((id) => (id === LOCAL_ENGINE ? engine : remoteEngine(id)))

/**
 * Iniciar sesión en un conector de otro entorno con el navegador de este
 * equipo (plan «Entornos», E7c, D31): main escucha la vuelta y se la pasa.
 */
const signInRelay = new SignInRelay({
  engine: (id) => engines.get(id),
  openExternal: (url) => shell.openExternal(url),
  log: (level, message) => diagnostics.log(level, message),
})

/**
 * «Usar este equipo desde fuera» (plan «Entornos», E3): la conexión de salida
 * de esta PC a su servidor. Apagada por defecto.
 */
let localEnvironment: EnvironmentIdentity | null = null
const outsideUploadsDir = join(app.getPath('userData'), 'remote-uploads')
const outsideLogPath = join(app.getPath('userData'), 'outside-use.json')
const OUTSIDE_LOG_MAX = 200
let outsideLog: OutsideUse[] = []
let outsideLogTimer: NodeJS.Timeout | null = null
let awakeBlocker: number | null = null

/** El `hello` del Engine de este equipo con su identidad actual (también tras renovarla). */
function localHello(): Hello | null {
  const status = engine.status()
  if (status.state !== 'ready' || status.protocol_version === null || status.engine_version === null) return null
  return {
    type: 'hello',
    protocol: PROTOCOL_NAME,
    protocol_version: status.protocol_version,
    engine_version: status.engine_version,
    capabilities: status.capabilities,
    home_id: status.home_id,
    environment: localEnvironment ?? status.environment ?? null,
  }
}

const hostFiles = new HostFiles({
  uploadsDir: outsideUploadsDir,
  resolve: async (kind, params) => {
    const call =
      kind === 'artifact'
        ? translateCommand('artifact_resolve', { uri: params.uri })
        : translateCommand('workspace_file_resolve', {
          session_id: params.session_id,
          path: params.path,
          turn_id: params.turn_id,
        })
    const resolved = (await engine.request(call.method, call.params)) as { path?: unknown; name?: unknown; mime?: unknown } | null
    if (!resolved || typeof resolved.path !== 'string' || !resolved.path) {
      throw new EngineCommandError('NOT_FOUND', 'Engine returned no file path')
    }
    return {
      path: resolved.path,
      name: typeof resolved.name === 'string' ? resolved.name : undefined,
      mime: typeof resolved.mime === 'string' ? resolved.mime : undefined,
    }
  },
})

function loadOutsideLog(): void {
  void readFile(outsideLogPath, 'utf8')
    .then((text) => {
      const parsed = JSON.parse(text) as unknown
      if (Array.isArray(parsed)) outsideLog = (parsed as OutsideUse[]).filter((row) => row && typeof row.at === 'string').slice(0, OUTSIDE_LOG_MAX)
    })
    .catch(() => undefined)
}

function recordOutsideUse(entry: OutsideUse): void {
  outsideLog = [entry, ...outsideLog].slice(0, OUTSIDE_LOG_MAX)
  diagnostics.log('info', `outside: ${entry.kind} ${entry.window} (${entry.label})${entry.session_id ? ` session ${entry.session_id}` : ''}`)
  if (outsideLogTimer) return
  outsideLogTimer = setTimeout(() => {
    outsideLogTimer = null
    void writeFile(outsideLogPath, JSON.stringify(outsideLog), 'utf8').catch(() => undefined)
  }, 1_000)
  outsideLogTimer.unref?.()
}

function outsideView(): OutsideView {
  const settings = engineTargets.outside()
  return {
    ...settings,
    status: hostLink?.status() ?? { state: 'off', remote: null, windows: [], detail: null },
    log: outsideLog.slice(0, 100),
    keepingAwake: awakeBlocker !== null,
    onBattery: app.isReady() ? powerMonitor.isOnBatteryPower() : false,
  }
}

function pushOutside(): void {
  send(PUSH.outsideChanged, outsideView())
}

/** Enchufada y ofrecida desde fuera, la PC no se suspende por inactividad (la pantalla sí se apaga). */
function updateKeepAwake(): void {
  const settings = engineTargets.outside()
  const state = hostLink?.status().state ?? 'off'
  const stopped = state === 'off' || state === 'duplicate' || state === 'removed' || state === 'unpaired'
  const want = app.isReady() && settings.remote !== null && settings.keepAwake && !stopped && !powerMonitor.isOnBatteryPower()
  if (want && awakeBlocker === null) {
    awakeBlocker = powerSaveBlocker.start('prevent-app-suspension')
  } else if (!want && awakeBlocker !== null) {
    powerSaveBlocker.stop(awakeBlocker)
    awakeBlocker = null
  }
}

/** Ya se le dijo al Engine un servidor: al dejar de ofrecer el equipo se le quita. */
let hostDeclared = false

/**
 * `host.declare` (plan «Entornos», E4): el Engine de este equipo sabe por qué
 * servidor se ofrece, si está conectado y qué chats del dueño tiene. Así una
 * conversación de esta app puede dejar algo en Telegram por ese servidor.
 */
async function declareHost(server: OutsideServer | null): Promise<void> {
  if (!server && !hostDeclared) return
  if (localHello()?.capabilities?.host_declaration_v1 !== true) return
  try {
    const errands = localHello()?.capabilities?.environment_errand_v1 === true
    await engine.request('host.declare', {
      kind: 'desktop',
      server: server ? { name: server.name, online: server.online, channels: server.channels } : null,
      browser: true,
      // Adónde puede mandar un encargo (E6a): lo enruta ese servidor.
      ...(errands ? { environments: server?.environments ?? [] } : {}),
    })
    hostDeclared = server !== null
  } catch (error) {
    diagnostics.log('warn', `outside: host.declare failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const hostLink: HostLink | null = new HostLink({
  socket: nodeSocket,
  hello: () => localHello(),
  request: (method, params) => engine.request(method, params),
  renew: async () => {
    const result = (await engine.request('environment.renew', {})) as { environment?: EnvironmentIdentity } | null
    if (result?.environment) {
      localEnvironment = result.environment
      if (pcEnvironments.setOwn(result.environment.id)) void syncPool()
    }
    return localEnvironment
  },
  files: hostFiles,
  onStatus: () => {
    updateKeepAwake()
    pushOutside()
  },
  onUse: (entry) => {
    recordOutsideUse(entry)
    pushOutside()
  },
  onServer: (server) => void declareHost(server),
  log: (level, message) => diagnostics.log(level, message),
})

/**
 * El servidor por el que este equipo entrega a los chats del dueño cuando no
 * se ofrece (D11): el entorno activo si es un servidor; si no, el primero
 * emparejado.
 */
function linkedTarget(): EngineTarget | null {
  const view = engineTargets.view()
  const id = view.remotes.some((remote) => remote.id === view.active) ? view.active : view.remotes[0]?.id
  return id ? engineTargets.targetFor(id) : null
}

/**
 * Lo que dice el ajuste: ofrecer este equipo por ese servidor. Sin ofrecerlo,
 * con un servidor emparejado igual se vincula, para que «mándalo a Telegram»
 * funcione (D11).
 */
function applyOutside(): void {
  const settings = engineTargets.outside()
  const offered = settings.remote ? engineTargets.targetFor(settings.remote) : null
  const target = offered?.kind === 'remote' ? offered : linkedTarget()
  if (target?.kind === 'remote') hostLink?.enable({ remote: target.id, server: target.server, token: target.token }, offered?.kind === 'remote')
  else hostLink?.disable()
  // El navegador sigue funcionando con la ventana oculta mientras se ofrezca (R10).
  browserRegistry?.keepPainting(offered?.kind === 'remote')
  updateKeepAwake()
}

const notifications = createNotifications({
  onActivate: (target) => send(PUSH.notificationActivated, target),
  onReply: (reply) => send(PUSH.notificationReplied, reply),
  // Also with no window left: the notice outlives it.
  focusWindow: showMainWindow,
  memory: createNoticeMemory(join(app.getPath('userData'), 'notices.json')),
  replyLabel: () => currentHostText().noticeReply,
})

/** Rutas que el Engine aprobó para verse dentro de la app, tras un token. */
const media = createMediaRegistry({ origin: APP_ORIGIN })

/** Lo que el Engine sabe de un archivo autorizado, sin leer su contenido. */
interface ResolvedFile {
  path: string
  name: string
  size: number
  kind: 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'binary'
  mime: string
}

/**
 * Pide al Engine la ruta autorizada (raíz, procedencia del turno, rutas
 * privadas) sin leer el archivo como texto: sirve igual para un PNG de 1 MB o
 * un video de 30 MB. Nunca se usa la ruta que diga el renderer.
 */
async function resolveWorkspaceFile(request: { session_id: string; path: string; turn_id?: string }): Promise<ResolvedFile> {
  // Con el Engine de un servidor, su Gateway sirve el archivo que el Engine
  // autoriza; se baja a una caché de este equipo y desde ahí se abre.
  const owner = engineRoutes.sessionOwner(request.session_id)
  const remote = remoteFor(owner)
  if (remote) {
    try {
      return await remoteFiles.download(remote, request)
    } catch (error) {
      throw remoteError(error)
    }
  }
  // Un artefacto lo resuelve el Artifact Store del Engine; React nunca
  // deduce dónde están sus bytes.
  const call = request.path.startsWith('artifact://')
    ? translateCommand('artifact_resolve', { uri: request.path })
    : translateCommand('workspace_file_resolve', {
      session_id: request.session_id,
      path: request.path,
      turn_id: request.turn_id,
    })
  const resolved = (await engine.request(call.method, call.params)) as Partial<ResolvedFile> | null
  if (!resolved || typeof resolved.path !== 'string' || !resolved.path) {
    throw new EngineCommandError('ENGINE_ERROR', 'Engine returned no file path')
  }
  return resolved as ResolvedFile
}

/**
 * Sirve el renderer construido desde el esquema propio y, en cualquier modo,
 * los medios aprobados (`/__media/<token>`). En desarrollo la UI viene de
 * Vite (`root` nulo) y el esquema solo entrega medios.
 */
function registerAppScheme(root: string | null): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const token = mediaToken(request.url)
    if (token) {
      const grant = media.lookup(token)
      return grant ? serveMedia(request, grant) : new Response('Not found', { status: 404 })
    }
    if (!root) return new Response('Not found', { status: 404 })
    const resolved = resolveAppUrl(request.url, root)
    if (!resolved.ok) return new Response('Not found', { status: 404 })
    try {
      const body = await readFile(resolved.path)
      return new Response(body, { headers: { 'Content-Type': contentTypeFor(resolved.path) } })
    } catch {
      // Una ruta de la SPA que no existe como fichero ya cayó en index.html;
      // lo que llegue aquí sin fichero es un 404 honesto.
      return new Response('Not found', { status: 404 })
    }
  })
}

/**
 * Avisa al renderer de que el contexto de una sesión cambió.
 *
 * Se empuja en vez de sondear: el §10 limita el poll al visor de capturas, y
 * el nativo no necesita ninguno.
 */
function publishBrowserContext(sessionId: string): void {
  const context = browserRegistry?.contextForSession(sessionId)
  if (keptKind(context, sessionId)) {
    void keptView(sessionId)
      .then((view) => view && send(PUSH.browserContextChanged, view))
      .catch(() => undefined)
    return
  }
  void engine
    .request('browser.context.get', { session_id: sessionId })
    .then((view) => {
      send(PUSH.browserContextChanged, withHostState(sessionId, view))
      // El de un uso directo lo ve también la conversación de Presencia en el servidor.
      const keptFor = context?.sessionId === sessionId ? context.keptFor : undefined
      if (keptFor) send(PUSH.browserContextChanged, { ...(withHostState(sessionId, view) as object), session_id: keptFor })
    })
    .catch(() => {
      // Un Engine que aún no responde no puede tumbar la UI.
    })
}

/** El contexto del Engine con lo que solo sabe el host: carga e historial de cada pestaña. */
function withHostState(sessionId: string, view: unknown): unknown {
  const context = browserRegistry?.contextForSession(sessionId)
  return context ? withTargetStates(view, browserRegistry!.targetStates(context)) : view
}

/** Las intenciones del navegador, para que los atajos de la página usen las mismas. */
let browserIntents: HostServices['browser'] | null = null

/**
 * Un atajo pulsado con el foco en la página (la barra no ve esas teclas).
 * Hace lo mismo que el botón de la barra, con el mismo arbitraje: tomar el
 * navegador antes de cambiar la pestaña activa o navegar.
 */
async function runBrowserShortcut(context: ContextEntry, action: BrowserShortcut): Promise<void> {
  const intents = browserIntents
  if (!intents) return
  const sessionId = context.sessionId
  const active = context.activeTargetId
  switch (action) {
    case 'new-tab':
      await intents.newTab(sessionId, undefined)
      return
    case 'close-tab':
      if (active) await intents.closeTab(sessionId, active)
      return
    case 'next-tab':
    case 'previous-tab': {
      if (!active || context.order.length < 2) return
      const index = context.order.indexOf(active)
      const step = action === 'next-tab' ? 1 : -1
      await intents.selectTarget(sessionId, context.order[(index + step + context.order.length) % context.order.length])
      return
    }
    case 'reload':
    case 'back':
    case 'forward':
      await intents.history(sessionId, action)
      return
    case 'focus-address':
      mainWindow?.webContents.focus()
      send(PUSH.browserShortcut, { session_id: sessionId, action })
  }
}

/**
 * Esconde la vista nativa de una sesión. El contexto sigue vivo (§8.3).
 *
 * Se llama desde los dos sitios donde el panel deja de estar: cuando el
 * renderer suelta su slot, y cuando el renderer entero desaparece sin llegar a
 * soltarlo.
 */
function retirePresentation(sessionId: string): void {
  const context = browserRegistry?.contextForSession(sessionId)
  if (context) browserRegistry?.hidePresentation(context)
}

/**
 * Flujos (`project_flow_v1`).
 *
 * El renderer manda un alcance; main lo traduce al método del Engine. No hay
 * forma de nombrar el método desde el otro lado: si la hubiera, `command()`
 * volvería a ser un `invoke` con otro nombre.
 */
function flowServices(): HostServices['flow'] {
  return {
    get: (scope) =>
      engines.get((scope.session_id && engineRoutes.sessionOwner(scope.session_id)) || LOCAL_ENGINE).request('flow.get', {
        project_id: scope.project_id ?? null,
        session_id: scope.session_id ?? null,
        ...(scope.before ? { before: scope.before } : {}),
      }),
  }
}

/**
 * Servicios del browser nativo (documento 03 §6.1).
 *
 * Todo lo que el renderer puede pedir está aquí, y es intención: metadata,
 * presentación, pestaña, control y navegación. El broker, el debugger y los
 * identificadores del host no cruzan el puente.
 */
function browserServices(): HostServices['browser'] {
  /**
   * Una acción manual sobre la página sólo vale si manda el usuario (§7).
   *
   * Se comprueba **en main** y no sólo en React. El renderer deshabilita los
   * controles, pero eso es presentación: la autoridad no puede estar en el
   * lado que se puede modificar. El estado que se mira es el que el Engine
   * confirmó, que es el mismo que hace cumplir el arbitraje del otro lado.
   */
  // Usar la barra del navegador es tomarlo (plan 0.4.0 #46): ya no hay un
  // botón «Tomar control» antes. Se pide al Engine y se espera a que lo
  // confirme —termina lo que el agente tuviera en vuelo—; solo entonces se
  // toca la página.
  const takeUserControl = async (context: { control: string; sessionId: string }, what: string) => {
    if (context.control === 'user') return
    if (!browserHost) throw new Error('the browser host is not ready')
    await browserHost.setControl(context.sessionId, 'user')
    const deadline = Date.now() + 12_000
    while (context.control !== 'user') {
      if (Date.now() > deadline) {
        throw Object.assign(new Error(`${what} has to wait: Rinari is finishing a step on this page`), {
          code: 'BROWSER_CONTROL_REQUIRED',
        })
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  const requireContext = (sessionId: string) => {
    const context = browserRegistry?.contextForSession(sessionId)
    if (!context) throw Object.assign(new Error('this session has no browser context'), {
      code: 'BROWSER_ABSENT',
    })
    return context
  }

  const prepareContext = prepareBrowserContext

  return {
    // Consulta sin efectos: mirar el estado desde la UI no abre un navegador.
    // Una conversación que el Engine de aquí no tiene (la de un servidor) no
    // tiene navegador en este equipo: se dice así, no con su «Session not found».
    // El que este equipo guarda para Presencia en otro entorno lo describe el host.
    context: async (sessionId) =>
      (await keptView(sessionId)) ??
      withHostState(sessionId, await nativeContextView(sessionId, () => engine.request('browser.context.get', { session_id: sessionId }))),

    prepare: async (sessionId) => withHostState(sessionId, await prepareContext(sessionId)),

    attachSlot: async (sessionId) => {
      if (!layoutCoordinator) throw new Error('the window is not ready')
      const lease = layoutCoordinator.attach(sessionId)
      return { slot_id: lease.slotId, session_id: lease.sessionId }
    },

    updateSlot: async (request) => {
      if (!layoutCoordinator || !browserRegistry) return
      const outcome = layoutCoordinator.update(request.slot_id, {
        logicalBounds: request.logical_bounds,
        visibleBounds: request.visible_bounds,
        shown: request.shown,
        layoutRevision: request.layout_revision,
        overlayDepth: request.overlay_depth,
        occlusions: request.occlusions,
        cornerRadius: request.corner_radius,
      })
      // Una geometría rechazada —atrasada, fuera de la ventana, imposible— se
      // descarta en silencio: es una actualización perdida, no un error que
      // deba romper el render del panel.
      if (!outcome.ok) return
      const context = browserRegistry.contextForSession(outcome.lease.sessionId)
      if (context) browserRegistry.setGeometry(context, outcome.resolved)
    },

    // Retirar el slot **sólo** quita la presentación: ni cierra el contexto,
    // ni el browser, ni cancela el turno (§8.3).
    //
    // Y quitarla de verdad: antes esto sólo soltaba el lease, así que cerrar el
    // panel o cambiar a Archivos dejaba la vista nativa pintada encima de la
    // aplicación, tapando lo que hubiera debajo y comiéndose su input.
    detachSlot: async (slotId) => {
      const lease = layoutCoordinator?.detach(slotId)
      if (lease) retirePresentation(lease.sessionId)
    },

    // La elección del usuario la aplica main y se publica al Engine, para que
    // su target por defecto sea el que se ve.
    selectTarget: async (sessionId, targetId) => {
      const context = requireContext(sessionId)
      // Y exige el control, aunque no toque el DOM. Antes no lo hacía —«elegir
      // pestaña es del usuario»—, pero una operación del agente sin
      // `target_id` va a la **activa**: cambiarla mientras manda el agente le
      // redirige la siguiente herramienta a otra página sin que nadie lo
      // arbitre. Eso es una mutación concurrente aunque no lo parezca.
      await takeUserControl(context, 'switching tabs')
      if (!browserRegistry!.setActiveTarget(context, targetId)) {
        throw Object.assign(new Error('no such page in this context'), { code: 'NOT_FOUND' })
      }
      await browserHost?.publishTargets(context.contextId)
      publishBrowserContext(sessionId)
      return { active_target_id: targetId }
    },

    setControl: (sessionId, owner, expectedRevision, automatic) => {
      const context = browserRegistry?.contextForSession(sessionId)
      // En el que este equipo guarda para Presencia no hay agente: manda el dueño.
      if (context?.hostOnly) {
        return Promise.resolve({ control: 'user', control_state: 'user', control_revision: 0 })
      }
      if (!browserHost) throw new Error('the browser host is not ready')
      // El que adoptó su uso directo lo arbitra el Engine de aquí, por esa conversación.
      const engineSession = keptKind(context, sessionId) === 'direct' ? context!.sessionId : sessionId
      return browserHost.setControl(engineSession, owner, expectedRevision, automatic)
    },

    // Navegación de la toolbar: es del usuario sobre su propia página, no una
    // herramienta del agente. Se cierra el esquema igual que para el contenido
    // remoto (§9) y se opera sobre la pestaña visible.
    navigate: async (sessionId, url) => {
      if (!isNavigableUrl(url)) {
        throw Object.assign(new Error(`the desktop browser will not navigate to ${url}`), {
          code: 'INVALID_ARGUMENT',
        })
      }
      // Desde la página de inicio (una dirección o un reciente) puede no haber
      // contexto todavía: navegar lo prepara primero, en vez de fallar con
      // «this session has no browser context» (plan 0.4.0 #99.2).
      if (!browserRegistry?.contextForSession(sessionId)) await prepareContext(sessionId)
      const context = requireContext(sessionId)
      // Navegar la página que el agente está usando es la mutación más grande
      // que hay: se lleva por delante el DOM entero. Requiere el control.
      await takeUserControl(context, 'navigating')
      // Un contexto recién preparado no tiene página (nace en blanco hasta
      // la primera navegación): escribir una dirección la crea.
      let entry = browserRegistry!.target(context.contextId, null)
      if (!entry) {
        entry = browserRegistry!.createTarget(context)
        await entry.view.webContents.loadURL('about:blank')
      }
      await browserRegistry!.attach(entry)
      await loadPage(entry.view.webContents, url)
      await browserHost?.publishTargets(context.contextId)
      publishBrowserContext(sessionId)
      return { url }
    },

    // Atrás, adelante, recargar y detener de la toolbar: como navegar, son del
    // usuario sobre la pestaña visible y requieren que tenga el control.
    history: async (sessionId, action) => {
      const context = requireContext(sessionId)
      await takeUserControl(context, 'navigating')
      const entry = browserRegistry!.target(context.contextId, null)
      if (!entry) return { url: '' }
      const contents = entry.view.webContents
      const history = contents.navigationHistory
      if (action === 'back' && history.canGoBack()) history.goBack()
      else if (action === 'forward' && history.canGoForward()) history.goForward()
      else if (action === 'reload') contents.reload()
      else if (action === 'stop') contents.stop()
      await browserHost?.publishTargets(context.contextId)
      publishBrowserContext(sessionId)
      return { url: contents.getURL() }
    },

    // Pestaña nueva del usuario (botón «+» o Ctrl+T). En blanco enseña la
    // página de inicio. Cambia la pestaña activa, que es a la que va una
    // operación del agente sin `target_id`: como elegir pestaña, requiere el
    // control.
    newTab: async (sessionId, url) => {
      const fresh = !browserRegistry?.contextForSession(sessionId)
      // Sin navegador todavía, prepararlo ya deja su primera pestaña en blanco.
      if (fresh) await prepareContext(sessionId)
      const context = requireContext(sessionId)
      await takeUserControl(context, 'opening a tab')
      let entry = fresh ? browserRegistry!.target(context.contextId, null) : undefined
      if (!entry) {
        entry = browserRegistry!.createTarget(context)
        await entry.view.webContents.loadURL('about:blank')
      }
      try {
        if (url) {
          await browserRegistry!.attach(entry)
          await loadPage(entry.view.webContents, url)
        }
      } finally {
        // La pestaña existe aunque la carga falle.
        await browserHost?.publishTargets(context.contextId)
        publishBrowserContext(sessionId)
      }
      return { target_id: entry.targetId }
    },

    // Cerrar una pestaña (su «×» o Ctrl+W). La última también: entonces se ve
    // la página de inicio, y escribir una dirección abre otra.
    closeTab: async (sessionId, targetId) => {
      const context = requireContext(sessionId)
      await takeUserControl(context, 'closing a tab')
      if (!browserRegistry!.closeTarget(context, targetId)) {
        throw Object.assign(new Error('no such page in this context'), { code: 'NOT_FOUND' })
      }
      await browserHost?.publishTargets(context.contextId)
      publishBrowserContext(sessionId)
      return { closed: targetId }
    },

    // «Borrar datos del navegador»: el perfil de las conversaciones es uno
    // para todas, así que se borra entero. El de Presencia no se toca.
    clearData: async () => {
      if (!browserRegistry) throw new Error('the browser host is not ready')
      await browserRegistry.clearProfile()
    },
    preview: (sessionId) => browserHost?.preview(sessionId) ?? Promise.resolve(null),
    diagnostics: () => ({ layoutSlots: layoutCoordinator?.size ?? 0 }),
  }
}

/**
 * El orbe de Presencia (idea-orbe.md §3). Vive aparte de la ventana principal:
 * si esta se oculta en la bandeja, el orbe sigue. Pregunta al Engine de este
 * equipo si una app llena la pantalla, para esconderse en ese monitor.
 */
function installOrb(): void {
  orb = createOrbController({
    preloadPath: join(__dirname, 'orb-preload.cjs'),
    url: DEV_SERVER ? new URL('/orb.html', DEV_SERVER).toString() : `${APP_ORIGIN}/orb.html`,
    harden: (window) => hardenAppContents(window.webContents, [...new Set([APP_ORIGIN, TRUSTED_ORIGIN])]),
    settingsPath: join(app.getPath('userData'), 'orb.json'),
    trust: (id) => orbRegistry.trust(id),
    revoke: () => orbRegistry.revoke(),
    onAction: (action) => send(PUSH.orbAction, action),
    openMain: showMainWindow,
    menuText: () => {
      const text = currentHostText()
      return { hide: text.orbHideForNow, settings: text.orbSettings }
    },
    openSettings: () => {
      showMainWindow()
      send(PUSH.menuAction, 'presence-settings')
    },
    fullscreen: async () => {
      const status = engine.status()
      if (status.state !== 'ready' || status.capabilities.desktop_v1 !== true) return null
      const result = (await engine.request('desktop.screen', {}, 2_000)) as { screen?: { fullscreen?: Rect | null } } | null
      return result?.screen?.fullscreen ?? null
    },
    onVisibilityChanged: () => tray.refresh(),
    summonInApp: () => {
      if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isFocused()) return false
      send(PUSH.menuAction, 'presence-panel')
      return true
    },
  })
  unregisterOrbIpc = registerOrbIpc(orbRegistry, orb)
  handsFrame = createHandsFrame({
    preloadPath: join(__dirname, 'hands-preload.cjs'),
    url: DEV_SERVER ? new URL('/hands.html', DEV_SERVER).toString() : `${APP_ORIGIN}/hands.html`,
    harden: (window) => hardenAppContents(window.webContents, [...new Set([APP_ORIGIN, TRUSTED_ORIGIN])]),
    trust: (id) => handsRegistry.trust(id),
    revoke: () => handsRegistry.revoke(),
  })
  unregisterHandsIpc = registerHandsIpc(handsRegistry, {
    ready: () => handsFrame?.ready(),
    stop: () => send(PUSH.handsStop, null),
    passthrough: (through) => handsFrame?.passthrough(through),
  })
  const moved = () => {
    orb?.displaysChanged()
    handsFrame?.displaysChanged()
  }
  screen.on('display-added', moved)
  screen.on('display-removed', moved)
  screen.on('display-metrics-changed', moved)
}

function requireBackground(): Background {
  if (!background) throw new EngineCommandError('HOST_ERROR', 'background settings are not ready')
  return background
}

function buildServices(): HostServices {
  const getWindow = () => mainWindow
  return {
    browser: (browserIntents = browserServices()),
    flow: flowServices(),
    engine: {
      status: () => engine.status(),
      start: () => engine.start(),
      shutdown: () => engine.shutdown(),
      restart: () => engine.restart(),
      // El renderer llama por nombre de comando; el Engine habla por método
      // del protocolo y con otras claves. Sin traducir, ninguna llamada de
      // dominio llegaría a su destino.
      request: async (name, params, engineId) => {
        const started = performance.now()
        try {
          const call = translateCommand(name, params ?? {})
          // Su entorno: el que nombra el renderer, o el de la conversación,
          // aprobación o pregunta que lleva; sin nada de eso, este equipo.
          const owner = engineId ?? engineRoutes.ownerOf(call.params) ?? engineRoutes.ownerOf(params) ?? LOCAL_ENGINE
          const target = engines.get(owner)
          if (engineId) engineRoutes.learnParams(owner, call.params)
          const remote = remoteFor(owner)
          // Con un servidor, las rutas de este equipo (adjuntos, almas, la
          // fuente de una skill) se suben antes: su Engine no las vería.
          const engineParams =
            remote && call.params && typeof call.params === 'object'
              ? await uploadLocalPaths(
                call.method,
                call.params as Record<string, unknown>,
                (path) => remoteFiles.upload(remote, path),
                (path) => remoteFiles.discardDownload(path),
              ).catch((error: unknown) => {
                throw remoteError(error)
              })
              : call.params
          const result = await target.request(call.method, engineParams)
          engineRoutes.learnResult(owner, result)
          if (owner === LOCAL_ENGINE) directConversations.learnResult(result)
          diagnostics.commandDone(name, performance.now() - started)
          return result
        } catch (error) {
          diagnostics.commandFailed(name, error instanceof EngineCommandError ? error.code : 'HOST_ERROR')
          if (error instanceof EngineCommandError && error.code === 'INVALID_PARAMS') {
            const said = commandParamText(name, error.message)
            if (said !== error.message) throw new EngineCommandError(error.code, said, error.retryable, error.details)
          }
          throw error
        }
      },
    },
    window: {
      minimize: () => getWindow()?.minimize(),
      toggleMaximize: () => {
        const window = getWindow()
        if (!window) return
        if (window.isMaximized()) window.unmaximize()
        else window.maximize()
      },
      requestClose: () => getWindow()?.close(),
      clampToWorkArea: async () => {
        const window = getWindow()
        if (window) clampToWorkArea(window)
      },
    },
    engines: {
      list: () => ({ ...engineTargets.view(), pcs: pcEnvironments.views(), upload_limits: pcEnvironments.uploadLimits(), statuses: engines.statuses() }),
      pair: async (request) => {
        let remote
        try {
          remote = await engineTargets.pair(request)
        } catch (error) {
          throw remoteError(error)
        }
        // Un entorno más en el grupo: se conecta ya, junto a los demás.
        diagnostics.log('info', 'environment paired: connecting')
        await syncPool()
        applyOutside() // vinculado: ya puede entregar a sus chats (D11)
        return remote
      },
      use: async (id) => {
        let view: EnginesView
        try {
          view = engineTargets.use(id, pcEnvironments.engineIds())
        } catch (error) {
          throw remoteError(error)
        }
        // Solo el entorno propuesto para conversaciones nuevas: nadie se desconecta.
        // Sin ofrecer el equipo, se entrega por el servidor activo (D11).
        applyOutside()
        return { ...view, pcs: pcEnvironments.views(), upload_limits: pcEnvironments.uploadLimits(), statuses: engines.statuses() }
      },
      forget: async (id) => {
        let view: EnginesView
        try {
          view = engineTargets.forget(id)
        } catch (error) {
          throw remoteError(error)
        }
        // Sus PCs se van con él, y deja de ofrecerse este equipo por él.
        const pcs = pcEnvironments.views().filter((pc) => pc.remote === id).map((pc) => pc.id)
        pcEnvironments.forgetRemote(id)
        await syncPool()
        for (const engineId of [id, ...pcs]) {
          engineRoutes.forget(engineId)
          signInRelay.forget(engineId)
        }
        applyOutside()
        return { ...view, pcs: pcEnvironments.views(), upload_limits: pcEnvironments.uploadLimits(), statuses: engines.statuses() }
      },
      outside: () => outsideView(),
      setOutside: async (patch) => {
        try {
          engineTargets.setOutside(patch)
        } catch (error) {
          throw remoteError(error)
        }
        diagnostics.log('info', `outside: ${engineTargets.outside().remote ? 'offered' : 'off'}`)
        applyOutside()
        return outsideView()
      },
      // La clave pública sale del hello del destino, nunca de la ventana (D30).
      copySecret: (request) => copySecret(engines, request),
      signInRelayStart: (request) => signInRelay.start(request),
      signInRelayCancel: (request) => signInRelay.cancel(request),
    },
    dialog: createDialogs(getWindow),
    opener: createOpener(),
    files: {
      /**
       * Port de `workspace_file_open` (documento 02 §6.2): **primero** el
       * Engine valida la raíz y la procedencia del turno, y solo se abre la
       * ruta que devuelve. Nunca `shell.openPath(rutaDelRenderer)`.
       */
      async openExternal(request) {
        const { path } = await resolveWorkspaceFile(request)
        const failure = await shell.openPath(path)
        if (failure) throw new EngineCommandError('HOST_ERROR', failure)
      },
      /** Muestra el archivo seleccionado en el Explorador (Finder, gestor de archivos). */
      async revealInFolder(request) {
        const { path } = await resolveWorkspaceFile(request)
        shell.showItemInFolder(path)
      },
      /**
       * URL de la app para ver una imagen, un video o un audio aprobados; para
       * cualquier otro tipo devuelve sus datos sin URL.
       */
      async media(request) {
        const file = await resolveWorkspaceFile(request)
        const playable = file.kind === 'image' || file.kind === 'video' || file.kind === 'audio'
        return {
          path: file.path,
          name: file.name,
          size: file.size,
          kind: file.kind,
          mime: file.mime,
          url: playable ? media.grant({ path: file.path, mime: file.mime }) : null,
        }
      },
      keep: (request) => remoteFiles.keepDownload(request.path, request.slot),
    },
    clipboard: {
      writeText: (text) => clipboard.writeText(text),
    },
    images: createImages({
      resolve: resolveWorkspaceFile,
      imageFromPath: (path) => nativeImage.createFromPath(path),
      writePng: (png) => clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]),
      showSaveDialog: (options) => {
        const window = getWindow()
        return window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options)
      },
      copyFile: (from, to) => copyFile(from, to),
      downloadsDir: () => app.getPath('downloads'),
      saveTitle: () => currentHostText().imageSaveTitle,
      join,
    }),
    diagnostics: {
      preview: () => diagnostics.preview(),
      /** La persona elige dónde guardarlo; después se muestra en su carpeta. */
      async export() {
        const window = getWindow()
        const options = {
          title: currentHostText().diagnosticsSaveTitle,
          defaultPath: join(app.getPath('downloads'), bundleFileName()),
          filters: [{ name: 'ZIP', extensions: ['zip'] }],
        }
        const choice = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
        if (choice.canceled || !choice.filePath) return { saved: false }
        await writeFile(choice.filePath, await diagnostics.bundle())
        shell.showItemInFolder(choice.filePath)
        return { saved: true }
      },
      /** «Exportar para revisión» (#79): la parte del Engine y los registros de esas horas. */
      async exportReview(request) {
        const window = getWindow()
        const options = {
          title: currentHostText().diagnosticsSaveTitle,
          defaultPath: join(app.getPath('downloads'), request.suggestedName),
          filters: [{ name: 'ZIP', extensions: ['zip'] }],
        }
        const choice = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
        if (choice.canceled || !choice.filePath) return { saved: false }
        await diagnostics.app.flush()
        await diagnostics.engine.flush()
        const logs = [...diagnostics.app.files(), ...diagnostics.engine.files()]
        await writeFile(choice.filePath, await buildReviewZip(request, logs))
        shell.showItemInFolder(choice.filePath)
        return { saved: true }
      },
    },
    orb: {
      publish: (view) => orb?.update(view),
      transcript: (reply) => orb?.transcript(reply),
      settings: () => orb?.settings() ?? { shown: true, shortcut: ORB_SHORTCUT, shortcutReady: false },
      setShown: (shown) => orb?.setShown(shown) ?? { shown, shortcut: ORB_SHORTCUT, shortcutReady: false },
    },
    hands: {
      publish: (view) => handsFrame?.update(view),
    },
    wake: {
      start: (threshold) => wakeWord.start(threshold),
      stop: () => wakeWord.stop(),
      frame: (pcm) => wakeWord.frame(pcm),
    },
    app: {
      background: () => requireBackground().settings(),
      setBackground: (patch) => requireBackground().update(patch),
      setLanguage: (language) => {
        // Sólo si cambió: el renderer lo repite en cada arranque.
        if (requireBackground().setLanguage(language)) {
          installApplicationMenu()
          tray.refresh()
          installJumpList()
        }
      },
      setIndicators: (state) => {
        indicators.apply(state)
      },
      openFolder: async (place) => {
        // Solo lugares conocidos: la carpeta de Rinari, los registros de la
        // app o el RINARI.md global (que se crea vacío si no existe).
        // Siempre las de este equipo: las de un servidor están allí (el
        // renderer no las ofrece para un entorno remoto).
        const home = rinariHome()
        if (place === 'logs') {
          const failure = await shell.openPath(logsDirFor(app.getPath('userData')))
          if (failure) throw new Error(failure)
          return
        }
        if (place === 'instructions') {
          const file = join(home, 'RINARI.md')
          await mkdir(home, { recursive: true })
          await writeFile(file, '', { flag: 'a' })
          const failure = await shell.openPath(file)
          if (failure) throw new Error(failure)
          return
        }
        const failure = await shell.openPath(home)
        if (failure) throw new Error(failure)
      },
      hostSettings: () => currentHostSettings(),
      setHostSettings: (patch) => {
        hostSettings = applyHostSettingsPatch(hostSettings, patch)
        persistHostSettings()
        diagnostics.log('info', `host settings changed: ${Object.keys(patch).join(', ')}`)
        return currentHostSettings()
      },
      relaunch: async () => {
        app.relaunch()
        await quitCoordinator.requestQuit('menu')
      },
      stableReturnPreview: async () => {
        if (!IS_NIGHTLY) return { available: false, backup: null, stableInstalled: false }
        const backup = pickBackup(listBackups(rinariHome()), statSync(app.getPath('userData')).birthtime)
        return {
          available: true,
          backup: backup && { name: backup.name, createdAt: backup.createdAt.toISOString(), from: backup.from, to: backup.to },
          stableInstalled: stableExecutable() !== null,
        }
      },
      stableReturnApply: async (name) => {
        if (!IS_NIGHTLY) throw new Error('Only the Nightly can go back to the normal version')
        const backup = listBackups(rinariHome()).find((item) => item.name === name)
        if (!backup) throw new Error(`Backup not found: ${name}`)
        // La base no se toca con el Engine abierto.
        await engine.shutdown()
        const kept = await restoreBackup(rinariHome(), backup)
        diagnostics.log('warn', `back to the normal version: restored ${backup.name}; the Nightly state is kept in ${kept}`)
        const stable = stableExecutable()
        if (stable) spawn(stable, [], { detached: true, stdio: 'ignore', windowsHide: false }).unref()
        else await shell.openExternal('https://github.com/Xainner/Rinari-Agent/releases/latest')
        await quitCoordinator.requestQuit('menu')
      },
    },
    contextMenu: createContextMenu(getWindow, (id) => send(PUSH.contextMenuAction, id)),
    notifications,
    updates,
    migration,
    handoff: { initial: () => parseOpenRequest(process.argv, app.isPackaged ? 1 : 2) },
  }
}

/** La carpeta de Rinari que usa el Engine (`~/.rinari`, o `RINARI_HOME`). */
function rinariHome(): string {
  return process.env.RINARI_HOME?.trim() || join(homedir(), '.rinari')
}

/**
 * Salida de la aplicación (§4.3 y documento 04 §3.3).
 *
 * Una sola autoridad para el botón X, el menú Salir, `Cmd+Q`/`Alt+F4` y
 * `app.quit()`: todas detienen el Engine de forma coordinada antes de
 * terminar. Cerrar solo pregunta con turnos en curso (con «Seguir en la
 * bandeja» si fue la X) o al aplicar una actualización, **antes** de detener
 * nada, y cancelar no toca el Engine. Antes había dos rutas y la de
 * `before-quit` cerraba el Engine antes del diálogo.
 */
/** Los turnos que corren ahora en el Engine local; ante cualquier duda, ninguno. */
async function activeTurnCount(): Promise<number> {
  if (engine.status().state !== 'ready') return 0
  try {
    const result = (await engine.request('runtime.snapshot.get', {}, 3_000)) as { snapshot?: { active_turns?: unknown[] } } | null
    return Array.isArray(result?.snapshot?.active_turns) ? result.snapshot.active_turns.length : 0
  } catch {
    return 0
  }
}

/**
 * Al salir del todo se detiene lo que el modelo dejó corriendo (#90),
 * salvo lo que pidió mantener (`persist`): eso se pregunta, una vez, con la
 * lista. Sin Engine o si la consulta falla, se sale sin preguntar.
 */
async function askAboutPersistentProcesses(): Promise<void> {
  if (engine.status().state !== 'ready') return
  let processes: Array<{ name?: string | null; command?: string; port?: number | null }> = []
  try {
    const result = (await engine.request('process.persistent.list', {}, 3_000)) as { processes?: typeof processes } | null
    processes = Array.isArray(result?.processes) ? result.processes : []
  } catch {
    return
  }
  if (processes.length === 0) return
  const text = currentHostText()
  const list = processes
    .map((item) => `• ${item.name || item.command || '?'}${typeof item.port === 'number' ? ` · :${item.port}` : ''}`)
    .join('\n')
  const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
  const options = {
    type: 'question' as const,
    buttons: [text.keepRunningKeep, text.keepRunningStop],
    defaultId: 0,
    cancelId: 0,
    message: text.keepRunningQuestion,
    detail: text.keepRunningDetail.replace('{list}', list),
  }
  const { response } = target ? await dialog.showMessageBox(target, options) : await dialog.showMessageBox(options)
  if (response !== 1) return
  try {
    await engine.request('process.persistent.stop', {}, 10_000)
  } catch (error) {
    console.error('[rinari] no se pudieron detener los procesos persistentes:', error)
  }
}

const quitCoordinator = new QuitCoordinator({
  shouldConfirm: (reason) => confirmsQuit(reason, engine.status().state === 'ready'),
  async confirm(reason) {
    const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
    const text = currentHostText()
    const turns = reason === 'update' ? 0 : await activeTurnCount()
    const question = quitQuestion(reason, turns)
    if (question === null) return true
    if (question === 'turns') {
      // Salir corta los turnos en curso (auditoría 2026-11 D5). Desde la X se
      // ofrece seguir en la bandeja, que deja la bandeja encendida.
      const toTray = reason === 'window-close'
      const buttons = toTray ? [text.quitTurnsTray, text.quitTurnsQuit, text.updateCancel] : [text.quitTurnsQuit, text.updateCancel]
      const schedules = await engine.request('schedule.list', {}, 3_000).catch(() => null)
      const turnsOptions = {
        type: 'question' as const,
        buttons,
        defaultId: 0,
        cancelId: buttons.length - 1,
        message: (turns === 1 ? text.quitTurnsQuestionOne : text.quitTurnsQuestion).replace('{n}', String(turns)),
        detail: quitStops(text, toTray, schedules),
      }
      const { response } = target ? await dialog.showMessageBox(target, turnsOptions) : await dialog.showMessageBox(turnsOptions)
      if (toTray && response === 0) {
        background?.update({ backgroundMode: true })
        // The tray may have been off until now: its icon first, then the window.
        await tray.show()
        if (target && !target.isDestroyed() && tray.putAway(target)) sayItIsInTheTray()
        return false
      }
      return response === (toTray ? 1 : 0)
    }
    const options = {
      type: 'question' as const,
      buttons: [text.updateRestart, text.updateCancel],
      defaultId: 1,
      cancelId: 1,
      message: text.updateQuestion,
      detail: text.updateDetail,
    }
    const { response } = target
      ? await dialog.showMessageBox(target, options)
      : await dialog.showMessageBox(options)
    return response === 0
  },
  async shutdown() {
    await askAboutPersistentProcesses()
    // Fuera se ve «sin conexión» antes de que se vaya el Engine.
    hostLink?.disable()
    signInRelay.closeAll()
    if (awakeBlocker !== null) powerSaveBlocker.stop(awakeBlocker)
    awakeBlocker = null
    await engines.shutdownAll()
  },
  commit(reason) {
    // La ventana se va antes que los canales: viva, seguía pidiendo, y cada
    // pedido sin canal quedaba como ERROR en app.log (#91).
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.destroy()
    }
    orb?.dispose()
    wakeWord.stop()
    unregisterIpc?.()
    unregisterIpc = null
    unregisterOrbIpc?.()
    unregisterOrbIpc = null
    handsFrame?.dispose()
    handsFrame = null
    unregisterHandsIpc?.()
    unregisterHandsIpc = null
    if (reason !== 'update') {
      app.quit()
      return
    }
    // El Engine ya está apagado: pase lo que pase, la app no se queda abierta
    // sin él. Si el instalador no se pudo lanzar, se reinicia tal cual.
    try {
      if (updates.commitInstall() === 'launched') app.exit(0)
    } catch (error) {
      console.error('[rinari] no se pudo lanzar la actualización:', error)
      app.relaunch()
      app.exit(0)
    }
  },
  onShutdownError(error, reason) {
    // Ni se fuerza la salida ni se oculta: queda registrado y se puede
    // reintentar, en vez de terminar con el Engine a medio cerrar.
    console.error(`[rinari] el cierre del Engine falló (${reason}):`, error)
  },
})

const updates = createUpdates({
  requestApply: async (confirmed) => {
    // Un turno pedido desde fuera termina antes de reiniciar (plan «Entornos», §10).
    if (hostLink.outsideTurns() > 0) {
      updates.waiting(updates.waitsOutsideText())
      await hostLink.outsideTurnsDone()
      updates.waiting(null)
    }
    return quitCoordinator.requestQuit('update', { confirmed })
  },
  onState: (state) => send(PUSH.updateState, state),
  text: currentHostText,
})

/** Lo que ve Avanzado → Motor y Diagnóstico (#70, #91, #96). */
function currentHostSettings(): HostSettings {
  const detailed = detailedLogsActive(hostSettings)
  return {
    startupLimit: hostSettings.startupLimit,
    startupLimitS: Math.round(handshakeLimitMs(hostSettings) / 1000),
    lastStartupMs: hostSettings.lastStartupMs,
    startupTimeline: [...startupTimeline],
    hardwareAcceleration: hostSettings.hardwareAcceleration,
    restartRequired: hostSettings.hardwareAcceleration !== hardwareAccelerationAtStart,
    detailedLogs: detailed,
    detailedLogsUntil: detailed && hostSettings.detailedLogsUntil ? new Date(hostSettings.detailedLogsUntil).toISOString() : null,
    environment: activeEnvironment(process.env),
    channel: IS_NIGHTLY ? 'nightly' : 'stable',
    packaged: app.isPackaged,
  }
}

/** Ensayo instalado y sin UI del canal local 0.2.0 → 0.2.1. */
async function runUpdateE2E(resultPath: string): Promise<void> {
  const expected = process.env.RINARI_UPDATE_E2E_EXPECTED
  const expectFailure = process.env.RINARI_UPDATE_E2E_EXPECT_FAILURE === '1'
  const current = app.getVersion()
  const finish = async (body: Record<string, unknown>, code: number) => {
    await writeFile(resultPath, JSON.stringify(body, null, 2), 'utf8')
    app.exit(code)
  }
  if (!expected) {
    await finish({ ok: false, current, error: 'RINARI_UPDATE_E2E_EXPECTED is missing' }, 1)
    return
  }
  if (!expectFailure && current === expected) {
    await finish({ ok: true, current, expected, stage: 'relaunched' }, 0)
    return
  }
  try {
    const available = await updates.check()
    if (!available || available.version !== expected) {
      throw new Error(`expected update ${expected}, got ${available?.version ?? 'none'}`)
    }
    await updates.download()
    if (expectFailure) {
      await finish({ ok: false, current, expected, error: 'the altered update was accepted' }, 1)
      return
    }
    await updates.apply()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (expectFailure) await finish({ ok: true, current, expected, stage: 'rejected', error: message }, 0)
    else await finish({ ok: false, current, expected, stage: 'failed', error: message }, 1)
  }
}

/** Where the app went and how to really quit it. Said once it is in the tray, not before. */
function sayItIsInTheTray(): void {
  const text = currentHostText()
  void background?.sayTrayNotice(() => notifications.send({ title: text.trayNoticeTitle, body: text.trayNoticeBody }))
}

function openWindow(): void {
  const preloadPath = join(__dirname, 'preload.cjs')
  const startUrl = DEV_SERVER ?? `${APP_ORIGIN}/index.html`
  // Solo la primera ventana: el sistema la abrió al iniciar sesión.
  const startHidden = !mainWindow && (background?.startsHidden(process.argv) ?? false)

  mainWindow = createMainWindow({
    preloadPath,
    startUrl,
    trustedOrigin: TRUSTED_ORIGIN,
    cspMode: isDev ? 'development' : 'production',
    onState: (state) => send(PUSH.windowState, state),
    onCloseRequested: (window) => {
      // Con la bandeja activa, la X oculta: el Engine y los turnos siguen.
      // La primera vez se dice dónde quedó la app y cómo salir de verdad.
      const decision = background?.onCloseRequested() ?? { action: 'quit' as const, notice: false }
      if (decision.action === 'hide') {
        if (tray.putAway(window) && decision.notice) sayItIsInTheTray()
        return
      }
      // El manejador de ventana no detiene el Engine por su cuenta: delega.
      void quitCoordinator.requestQuit('window-close')
    },
    isQuitCommitted: () => quitCoordinator.isCommitted(),
    onRevealed: () => markStartup('window'),
    startHidden,
  })
  if (startHidden) {
    // Already hidden, but only the icon brings it back: without one it goes to the taskbar.
    const window = mainWindow
    void tray.show().then(() => {
      if (!window.isDestroyed() && !window.isVisible()) tray.putAway(window)
    })
  }

  registry.trust(mainWindow.webContents.id)
  const spellWindow = mainWindow
  installSpellMenu(spellWindow, currentHostText, (template) => {
    Menu.buildFromTemplate(template).popup({ window: spellWindow })
  })
  handoff.open((request: OpenRequest) => send(PUSH.openRequest, request))
  // Ventana nueva: el overlay vive en su botón de la barra; se repone lo último.
  mainWindow.once('ready-to-show', () => indicators.reapply())
  mainWindow.on('show', () => indicators.reapply())

  // El browser nativo cuelga de esta ventana: sus vistas son hijas de su
  // contenido, así que nace y muere con ella (§6.2, [E8]).
  // El coordinador acota la geometría al contenido de **esta** ventana: el
  // renderer pide un slot para su sesión, no coordenadas arbitrarias.
  layoutCoordinator = new ViewLayoutCoordinator(() => {
    const size = mainWindow?.getContentBounds() ?? { width: 0, height: 0 }
    return { width: size.width, height: size.height }
  })
  const hiddenWake = new HiddenWake(mainWindow)
  browserRegistry = new BrowserRegistry({
    window: mainWindow,
    onPageNeedsFrame: () => hiddenWake.wake(),
    // Las bandejas de Presencia, en su perfil (plan 0.4.6 §11.2), y lo que
    // abre en esta PC cuando la usa desde un servidor (su uso directo).
    partitionFor: (sessionId) =>
      sessionId === inboxWatcher.presenceSessionId || directConversations.sourceOf(sessionId) !== null
        ? PRESENCE_PARTITION
        : BROWSER_PARTITION,
    keptBrowserFor: (sessionId) => directConversations.sourceOf(sessionId),
    onEvent: (event) =>
      browserHost?.notify(event.kind, event.contextId, event.targetId, event.detail),
    onInput: (context, entry, kind) => browserHost?.ownerInput(context, entry, kind),
    // Una carga, un título o un enlace de la propia página: la barra y el
    // Engine se enteran sin que nadie lo pida.
    onTargetsChanged: (context) => void publishTargetsOf(context),
    onShortcut: (context, _entry, input) => {
      const action = browserShortcut(input, process.platform === 'darwin')
      // Las teclas que despacha el agente pasan por el mismo sitio: un Ctrl+W
      // suyo es una tecla para la página, no cerrar la pestaña.
      if (!action || browserHost?.agentInputActive(context.contextId)) return false
      if (!input.isAutoRepeat) {
        void runBrowserShortcut(context, action).catch((error) =>
          console.error('[rinari-browser] shortcut failed', error),
        )
      }
      return true
    },
  })
  browserRegistry.keepPainting(engineTargets.outside().remote !== null)
  browserHost = new NativeBrowserHost({
    registry: browserRegistry,
    request: (method, params) => engine.request(method, params),
    onError: (message, detail) => console.error(`[rinari-browser] ${message}`, detail ?? ''),
    onContextChanged: (sessionId) => publishBrowserContext(sessionId),
    focusTrustedRenderer: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      mainWindow.webContents.focus()
    },
    windowFocused: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
  })

  // La autorización es del contenido: si navega fuera, se revoca hasta que
  // vuelva a cargarse el origen propio.
  mainWindow.webContents.on('did-navigate', (_event, url) => {
    // La autorización es del contenido: se conserva solo mientras siga en el
    // origen de confianza, sea el esquema propio o el dev server.
    // `originOf` resuelve también el esquema propio, cuyo `URL.origin` es
    // la cadena "null" por no ser un esquema especial.
    if (originOf(url) === TRUSTED_ORIGIN) registry.trust(mainWindow!.webContents.id)
    else registry.revoke()
    // A click on a notice waits until this page says it can open it.
    notifications.pageGone()

    // El renderer que reservó los slots ya no es el de antes. Una recarga no
    // ejecuta la limpieza de React, así que nadie soltaría esos leases y las
    // vistas nativas se quedarían compuestas sobre una página que ya no las
    // reserva. Se retiran aquí; si el panel vuelve a montarse pedirá su slot y
    // publicará geometría nueva.
    for (const lease of layoutCoordinator?.detachAll() ?? []) retirePresentation(lease.sessionId)
  })

  mainWindow.webContents.on('render-process-gone', () => notifications.pageGone())

  mainWindow.on('closed', () => {
    registry.revoke()
    handoff.close()
    notifications.pageGone()
    // Cerrar la ventana no libera las vistas agregadas por sí solo (§6.2,
    // [E8]): se desmontan aquí, y el Engine se entera de que su host se fue.
    inboxWatcher.stop()
    browserRegistry?.disposeAll()
    void browserHost?.unregister()
    browserHost = null
    browserRegistry = null
    layoutCoordinator = null
    mainWindow = null
  })

  if (process.env.RINARI_SMOKE) attachSmoke(mainWindow)
  if (process.env.RINARI_PARITY) attachParityProbe(mainWindow)
  if (process.env.RINARI_BROWSER_VERTICAL) attachVerticalProof()
}

/**
 * Prueba vertical del browser (documento 03 §3). Corre en main porque cada
 * paso se comprueba mirando la vista nativa, no el resultado de la
 * herramienta: que una tool devuelva `ok` no demuestra que cambiara la página
 * que el usuario tiene delante.
 */
function attachVerticalProof(): void {
  const fixtureUrl = process.env.RINARI_BROWSER_FIXTURE
  const modelOrigin = process.env.RINARI_BROWSER_MODEL
  const window = mainWindow
  if (!fixtureUrl || !modelOrigin || !browserRegistry || !browserHost || !window) {
    console.log(
      `RINARI_BROWSER_VERTICAL ${JSON.stringify({
        steps: [],
        fatal: 'faltan el fixture, el modelo falso o el host del browser',
      })}`,
    )
    void finishProbe(1)
    return
  }

  void import('./browser/verticalProbe')
    .then(({ runVerticalProof }) =>
      runVerticalProof({
        engine,
        registry: browserRegistry!,
        host: browserHost!,
        onEngineEvent: (listener) => {
          engineEventTaps.add(listener)
          return () => engineEventTaps.delete(listener)
        },
        fixtureUrl,
        modelOrigin,
        window,
        inboxWatcher,
        // Los mismos servicios que invoca el IPC del renderer, no una copia de
        // su lógica: la presentación se reserva y se retira por donde la pide
        // el panel de verdad.
        services: browserServices(),
        physicalClick: physicalClicker(),
        physicalType: physicalTyper(),
        renderer: {
          evaluate: <T>(code: string) => window.webContents.executeJavaScript(code, true) as Promise<T>,
        },
      }),
    )
    .then((report) => {
      console.log(`RINARI_BROWSER_VERTICAL ${JSON.stringify(report)}`)
      endVerticalProof(report.summary.failed === 0 ? 0 : 1)
    })
    .catch((error: unknown) => {
      console.log(`RINARI_BROWSER_VERTICAL ${JSON.stringify({ steps: [], fatal: String(error) })}`)
      endVerticalProof(1)
    })
}

/**
 * Click real del sistema para la prueba de click-through, cuando la
 * plataforma lo permite. El script lo aporta el runner.
 */
function physicalClicker(): ((x: number, y: number, text?: string) => Promise<void>) | undefined {
  const script = process.env.RINARI_PROBE_PS1
  if (process.platform !== 'win32' || !script) return undefined
  return (x, y, text) =>
    new Promise<void>((resolve, reject) => {
      void import('node:child_process').then(({ execFile }) => {
        execFile(
          'powershell.exe',
          [
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
            '-X', `${x}`, '-Y', `${y}`,
            ...(text ? ['-Text', text] : []),
          ],
          (error) => (error ? reject(error) : resolve()),
        )
      })
    })
}

/** Tecleo real sobre el foco actual, sin introducir un click que lo cambie. */
function physicalTyper(): ((text: string) => Promise<void>) | undefined {
  const script = process.env.RINARI_PROBE_PS1
  if (process.platform !== 'win32' || !script) return undefined
  return (text) =>
    new Promise<void>((resolve, reject) => {
      void import('node:child_process').then(({ execFile }) => {
        execFile(
          'powershell.exe',
          [
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
            '-NoClick', '-Text', text,
          ],
          (error) => (error ? reject(error) : resolve()),
        )
      })
    })
}

/**
 * Termina la prueba vertical sin quedarse colgada **y sin mentir**.
 *
 * Antes el plazo forzaba `app.exit(code)` con el mismo código, así que una
 * limpieza que no terminaba salía igualmente con éxito: el contrato de
 * lifecycle del PR #9 quedaba sin comprobar justo en el caso que importa. Si
 * hay que forzar, se sale con fallo y se dice.
 */
function endVerticalProof(code: number): void {
  browserRegistry?.disposeAll()
  const forced = setTimeout(() => {
    console.error('RINARI_BROWSER_VERTICAL_CLEANUP timeout')
    app.exit(1)
  }, 15_000)
  void finishProbe(code).finally(() => clearTimeout(forced))
}

/**
 * Cierra el Engine antes de terminar una sonda.
 *
 * `app.exit()` salta el ciclo de vida normal: el host muere y su hijo se
 * queda vivo con el home temporal sujeto. Por eso el cierre es explícito,
 * sin diálogo, y solo después se sale.
 */
async function finishProbe(code: number): Promise<void> {
  const ok = await quitCoordinator.shutdownWithoutPrompt('parity')
  app.exit(ok ? code : 1)
}

/**
 * Sonda de paridad (documento 02 §8): arranca el Engine **real** desde el host
 * y ejercita un corte transversal de los doce módulos de comandos por el
 * camino completo —renderer, preload, IPC validado, traducción y protocolo—.
 *
 * Es lo que distingue «la app abre» de «la app habla con el Engine». Lo
 * ejecuta el renderer, no el main, para que ningún atajo se salte el puente.
 */
function attachParityProbe(window: BrowserWindow): void {
  window.webContents.on('did-finish-load', () => {
    void window.webContents
      // La sonda vive en el renderer y usa `engineApi`/`desktopApi`: así
      // recorre `src/services` y `src/platform`, que es justo el tramo que
      // una llamada directa a `window.rinariDesktop` se saltaba. El bootstrap
      // valida primero una posible migración, así que `did-finish-load` no
      // implica que el módulo de la sonda ya esté registrado.
      .executeJavaScript(`
        new Promise((resolve) => {
          const deadline = Date.now() + 15_000
          const run = () => {
            if (window.__rinariParityProbe) {
              Promise.resolve(window.__rinariParityProbe()).then(resolve)
              return
            }
            if (Date.now() >= deadline) {
              resolve({ error: 'probe not registered before deadline' })
              return
            }
            setTimeout(run, 50)
          }
          run()
        })
      `)
      .then((report: Record<string, unknown>) => {
        console.log(`RINARI_PARITY ${JSON.stringify(report)}`)
        void finishProbe(0)
      })
      .catch((error: unknown) => {
        console.log(`RINARI_PARITY ${JSON.stringify({ error: String(error) })}`)
        void finishProbe(1)
      })
  })
}

/**
 * Copia por el camino del producto: renderer → `window.rinariDesktop` →
 * preload → IPC validado → `electron.clipboard`. En la app instalada (el smoke
 * del CI) esto prueba la copia en el paquete, no sólo en desarrollo (M03 §8).
 *
 * Sólo se hace si se pide con `RINARI_SMOKE_CLIPBOARD=1`, y lo pide el CI,
 * cuyo portapapeles es desechable. En la máquina de alguien no se toca porque
 * no se puede devolver entero: `clipboard.read()` no ve todos los formatos (en
 * Windows, el «HTML Format» de otra aplicación no aparece), así que guardar lo
 * visible y restaurarlo perdía el resto en silencio.
 */
async function smokeClipboard(
  window: BrowserWindow,
): Promise<{ ok: boolean; skipped?: string; error?: string }> {
  if (process.env.RINARI_SMOKE_CLIPBOARD !== '1') {
    return { ok: true, skipped: 'RINARI_SMOKE_CLIPBOARD is not 1; clipboard left untouched' }
  }
  const marker = `rinari-smoke-${process.pid}-${Date.now()}`
  try {
    await window.webContents.executeJavaScript(
      `window.rinariDesktop.clipboard.writeText(${JSON.stringify(marker)})`,
    )
    return { ok: (await clipboard.readText()) === marker }
  } catch (error) {
    return { ok: false, error: String(error) }
  } finally {
    clipboard.clear()
  }
}

/**
 * Smoke de arranque (documento 02 §8): comprueba que el host abre de verdad y
 * que el renderer carga por el esquema propio con el puente puesto, y termina.
 * No sustituye a la matriz de paridad; solo evita declarar «Electron funciona»
 * porque el proceso no se cayó.
 */
/** El estado del Engine una vez que deja de arrancar (o a los 120 s), si el humo lo pide. */
async function smokeEngine(): Promise<ReturnType<typeof engine.status>> {
  if (process.env.RINARI_SMOKE_ENGINE !== '1') return engine.status()
  const settled = new Set(['ready', 'degraded', 'failed'])
  const deadline = Date.now() + 120_000
  while (!settled.has(engine.status().state) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return engine.status()
}

function attachSmoke(window: BrowserWindow): void {
  const report = (ok: boolean, detail: Record<string, unknown>) => {
    console.log(`RINARI_SMOKE ${JSON.stringify({ ok, ...detail })}`)
    void finishProbe(ok ? 0 : 1)
  }
  window.webContents.on('did-fail-load', (_event, code, description, url) => {
    report(false, { stage: 'load', code, description, url })
  })
  window.webContents.on('did-finish-load', () => {
    void (async () => {
      const deadline = Date.now() + 5_000
      while (!window.isVisible() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      return window.webContents
      .executeJavaScript(
        `({
           bridge: typeof window.rinariDesktop,
           commands: typeof window.rinariDesktop?.command,
           leaked: typeof window.require !== 'undefined' || typeof window.process !== 'undefined',
           origin: window.location.origin,
           root: Boolean(document.getElementById('root')),
         })`,
      ) as Promise<Record<string, unknown>>
    })()
      .then(async (probe: Record<string, unknown>) => {
        const visible = window.isVisible()
        const maximized = window.isMaximized()
        // En Linux bajo xvfb no hay gestor de ventanas: maximizar no deja estado
        // y `isMaximized()` da false aunque todo esté bien. Se exige donde el
        // sistema lo garantiza y en Linux sólo se informa.
        const maximizeRequired = process.platform !== 'linux'
        const copy = await smokeClipboard(window)
        const engineStatus = await smokeEngine()
        // Con `RINARI_SMOKE_ENGINE=1` (el instalador del CI) el Engine tiene que
        // arrancar: la 0.4.1 salió con el humo en verde y sin `rinari` dentro.
        const engineOk = process.env.RINARI_SMOKE_ENGINE !== '1' || engineStatus.state === 'ready'
        const ok = probe.bridge === 'object' && probe.commands === 'function' && probe.leaked === false
          && visible && (maximized || !maximizeRequired) && copy.ok && engineOk
        report(ok, { stage: 'renderer', ...probe, visible, maximized, maximizeRequired, clipboard: copy, engine: engineStatus.state, engineDetail: engineStatus.detail ?? null })
      })
      .catch((error: unknown) => report(false, { stage: 'probe', error: String(error) }))
  })
}

/**
 * Espera a que la otra (normal o Nightly) esté cerrada antes de arrancar el
 * Engine sobre el mismo `~/.rinari`. `false` si la persona prefiere salir.
 */
/**
 * Abierta mientras el instalador la actualiza (la abrió el usuario o un
 * acceso en ese minuto): avisa y sale sin arrancar nada. La versión vieja
 * abierta bloquearía la carpeta que el instalador tiene que mover, y antes
 * encontraba la actualización otra vez y lanzaba un segundo instalador.
 *
 * It answers the click that opened the app, and nothing else would: this one
 * notice does not follow the switch of «Notificaciones del sistema».
 */
function announceUpdateRunning(): void {
  logUpdate('info', 'an update is being installed (the installer holds its lock); this launch exits')
  const text = currentHostText()
  if (Notification.isSupported()) {
    new Notification({ title: text.updateRunningTitle, body: text.updateRunningBody, silent: true }).show()
  }
  // Lo justo para entregar el aviso; el instalador reintenta mover la carpeta.
  setTimeout(() => app.exit(0), 1500)
}

async function otherChannelClosed(): Promise<boolean> {
  while (await isImageRunning(OTHER_EXECUTABLE)) {
    const text = currentHostText()
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: PRODUCT_NAME,
      message: text.otherChannelTitle,
      detail: text.otherChannelBody,
      buttons: [text.otherChannelRetry, text.trayQuit],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    // Nada arrancó todavía: se sale sin pasar por la confirmación de cierre.
    if (response === 1) {
      app.exit(0)
      return false
    }
  }
  return true
}

// Una sola instancia: la segunda entrega su handoff y enfoca a la primera.
// La segunda lo manda ya leído: el argv que recibe `second-instance` llega
// reordenado por Chromium (ver `openRequestFromData`).
const launchRequest = parseOpenRequest(process.argv, app.isPackaged ? 1 : 2)
// `rinari update` con la app abierta la arranca con `--update`: esa segunda
// instancia se lo entrega a esta, que se actualiza con su propio diálogo.
const launchUpdate = wantsUpdate(process.argv, app.isPackaged ? 1 : 2)
const launchMarkAllRead = wantsMarkAllRead(process.argv, app.isPackaged ? 1 : 2)
if (!app.requestSingleInstanceLock({ handoff: launchRequest, update: launchUpdate, markAllRead: launchMarkAllRead })) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv, _workingDirectory, additionalData) => {
    // «Marcar todo como leído» desde la barra de tareas: sin traer la ventana.
    if (markAllReadFromData(additionalData)) {
      send(PUSH.menuAction, 'mark-all-read')
      return
    }
    handoff.push(openRequestFromData(additionalData) ?? parseOpenRequest(argv, app.isPackaged ? 1 : 2))
    if (mainWindow) presentWindow(mainWindow)
    if (updateRequestFromData(additionalData)) void runRequestedUpdate(updates)
  })

  void app.whenReady().then(async () => {
    const updateE2EResult = UPDATE_E2E_ENABLED ? process.env.RINARI_UPDATE_E2E_RESULT : undefined
    if (updateE2EResult) {
      void runUpdateE2E(updateE2EResult)
      return
    }
    if (app.isPackaged && updateInProgress(updateLockPath(APP_USER_MODEL_ID))) {
      announceUpdateRunning()
      return
    }
    registerAppScheme(isDev ? null : rendererRoot())
    if (app.isPackaged && !(await otherChannelClosed())) return
    background = createBackground({
      settingsPath: join(app.getPath('userData'), 'desktop-settings.json'),
      // En desarrollo se registraría el electron.exe de la worktree.
      loginItems: app.isPackaged
        ? {
            get: () => app.getLoginItemSettings({ args: [HIDDEN_START_ARG] }).openAtLogin,
            set: (openAtLogin) => app.setLoginItemSettings({ openAtLogin, args: [HIDDEN_START_ARG] }),
          }
        : null,
      onModeChanged: (enabled) => (enabled ? void tray.show() : tray.hide()),
    })
    // Después de los ajustes: el menú sale ya en el idioma guardado.
    installApplicationMenu()
    installJumpList()
    if (background.backgroundMode) void tray.show()
    installOrb()
    unregisterIpc = registerIpc(registry, buildServices())
    handoff.push(launchRequest)
    markStartup('ready')
    // El Engine arranca a la vez que carga la ventana (#91): antes esperaba a
    // que el renderer montara y lo pidiera. `engine_start` del renderer se
    // une a este arranque (el supervisor los serializa).
    markStartup('engine-spawn')
    // Las copias de archivos de un servidor son de la sesión anterior: fuera.
    void rm(remoteFilesDir, { recursive: true, force: true }).catch(() => undefined)
    void engine.start().catch(() => {
      // El estado «failed» llega al renderer, que muestra el error y reintenta.
    })
    // Los servidores emparejados, a la vez (plan «Entornos», E2).
    void syncPool()
    // «Usar este equipo desde fuera» (E3): se registra cuando el Engine esté listo.
    loadOutsideLog()
    applyOutside()
    void hostFiles.cleanup()
    setInterval(() => void hostFiles.cleanup(), 60 * 60 * 1000).unref()
    powerMonitor.on('on-ac', () => {
      updateKeepAwake()
      pushOutside()
    })
    powerMonitor.on('on-battery', () => {
      updateKeepAwake()
      pushOutside()
    })
    // «Oye Rinari» no escucha con la pantalla bloqueada ni al suspender.
    powerMonitor.on('lock-screen', () => wakeWord.pause())
    powerMonitor.on('suspend', () => wakeWord.pause())
    powerMonitor.on('unlock-screen', () => wakeWord.resume())
    powerMonitor.on('resume', () => wakeWord.resume())
    openWindow()
    // Behind the window: the click that started Rinari brings that one forward.
    notifications.start()
    if (launchUpdate) void runRequestedUpdate(updates)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) openWindow()
      else showMainWindow()
    })
  })

  // En macOS cerrar la última ventana no termina la aplicación: se conserva
  // esa semántica y `activate` vuelve a abrirla.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') void quitCoordinator.requestQuit('window-all-closed')
  })

  app.on('before-quit', (event) => {
    // Ya confirmado: se deja pasar, o habría un bucle salir → cerrar → salir.
    if (quitCoordinator.isCommitted()) return
    event.preventDefault()
    void quitCoordinator.requestQuit('app')
  })
}
