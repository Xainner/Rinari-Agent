/**
 * Preload del renderer de confianza (documento 02 §3.1 y §6.1).
 *
 * Publica funciones estrechas por `contextBridge` y **nada más**: no se expone
 * `ipcRenderer`, ni `invoke(channel)`, ni `require`. Un canal que no esté aquí
 * no existe para la página.
 *
 * Reglas que cumplen estas funciones:
 * - Al callback de una suscripción le llega solo la carga saneada, nunca el
 *   `IpcRendererEvent`: ese objeto lleva el `sender` y abriría un camino de
 *   vuelta al main.
 * - Las bajas son idempotentes: llamarlas dos veces no es un error ni quita
 *   la suscripción de otro.
 * - Los errores del main vuelven como datos con su código de máquina y aquí
 *   se convierten en excepción, para que el código del renderer no tenga que
 *   distinguir entre un fallo del puente y uno del Engine.
 *
 * Se empaqueta a CommonJS: con `sandbox: true` el preload no admite ESM.
 */

import type { AttentionIndicators } from '../shared/indicators'
import type { OrbAction, OrbSettings, OrbTranscript, OrbView } from '../shared/orb'
import type { WakeEvent } from '../shared/wake'
import type { HandsView } from '../shared/hands'
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'

import {
  CHANNEL,
  PUSH,
  type BackgroundPatch,
  type BackgroundSettings,
  type HostSettings,
  type ReviewExportRequest,
  type HostSettingsPatch,
  type BridgeResult,
  type BrowserContextView,
  type BrowserPreviewView,
  type BrowserControlView,
  type BrowserSlotLayoutRequest,
  type BrowserSlotLease,
  type ContextMenuRequest,
  type DiagnosticsExportResult,
  type DiagnosticsPreview,
  type EngineStatus,
  type EnginesView,
  type OutsidePatch,
  type OutsideView,
  type PairServerRequest,
  type RemoteEngine,
  type SecretCopyRequest,
  type SecretCopyResult,
  type SignInRelayRequest,
  type SignInRelayStart,
  type NotificationSupport,
  type NotificationReply,
  type NotificationTarget,
  type KeepFileRequest,
  type KeptFile,
  type OpenExternalFileRequest,
  type WorkspaceMedia,
  type OpenFilesRequest,
  type OpenJsonRequest,
  type OpenJsonResult,
  type OpenRequest,
  type SaveJsonRequest,
  type SaveJsonResult,
  type SystemNotificationRequest,
  type UpdateAvailable,
  type UpdateState,
  type WindowState,
  type FlowScopeRequest,
} from '../shared/contracts'
import type { FlowResult } from '../../src/types/protocol.generated'
import type { MigrationStage, MigrationStatus } from '../shared/migration'
import type { EngineEvent as EngineEventMessage } from '../shared/protocol'

/**
 * Un fallo del host como objeto plano. `contextBridge` copia un `Error` solo
 * con su mensaje (se perdían `code`, `retryable` y `details`); un objeto
 * plano llega entero, y `src/platform/electron.ts` lo vuelve a convertir en
 * un `Error` con esos campos.
 */
function bridgeError(code: string, message: string, extra: { retryable?: boolean; details?: Record<string, unknown> } = {}) {
  return { name: 'BridgeError', rinariBridgeError: true, code, message, ...extra }
}

/** Desenvuelve el resultado del main; un fallo conserva su código. */
async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as BridgeResult<T>
  if (!result || typeof result !== 'object' || !('ok' in result)) {
    throw bridgeError('BRIDGE_MALFORMED', `malformed reply from ${channel}`)
  }
  if (result.ok) return result.value
  throw bridgeError(result.error.code, result.error.message, {
    ...(result.error.retryable !== undefined ? { retryable: result.error.retryable } : {}),
    ...(result.error.details ? { details: result.error.details } : {}),
  })
}

/**
 * Un solo `ipcRenderer.on` por canal, que reparte a los suscriptores de la
 * app (plan 0.4.0 #58): unas 20 partes escuchan `engineEvent` y cada una
 * sumaba su oyente (MaxListenersExceededWarning). El oyente se quita cuando
 * se va el último suscriptor.
 */
const fanouts = new Map<string, Set<(payload: unknown) => void>>()
const fanoutListeners = new Map<string, (event: IpcRendererEvent, payload: unknown) => void>()

/** Suscripción que entrega solo la carga y cuya baja es idempotente. */
function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  let callbacks = fanouts.get(channel)
  if (!callbacks) {
    const set = new Set<(payload: unknown) => void>()
    callbacks = set
    fanouts.set(channel, set)
    const listener = (_event: IpcRendererEvent, payload: unknown) => {
      // Una copia: un suscriptor que se da de baja al recibir no salta a otro.
      for (const each of [...set]) {
        try {
          each(payload)
        } catch (error) {
          console.error(`[rinari] ${channel} subscriber failed`, error)
        }
      }
    }
    fanoutListeners.set(channel, listener)
    ipcRenderer.on(channel, listener)
  }
  const entry = (payload: unknown) => callback(payload as T)
  callbacks.add(entry)
  let removed = false
  return () => {
    if (removed) return
    removed = true
    const set = fanouts.get(channel)
    if (!set) return
    set.delete(entry)
    if (set.size === 0) {
      fanouts.delete(channel)
      const listener = fanoutListeners.get(channel)
      fanoutListeners.delete(channel)
      if (listener) ipcRenderer.removeListener(channel, listener)
    }
  }
}

/** Acciones del menú contextual: el main devuelve el id que el usuario eligió. */
const menuActions = new Map<string, () => void>()
let menuSequence = 0

ipcRenderer.on(PUSH.contextMenuAction, (_event: IpcRendererEvent, id: unknown) => {
  if (typeof id !== 'string') return
  const run = menuActions.get(id)
  menuActions.delete(id)
  run?.()
})

const api = {
  engine: {
    status: () => call<EngineStatus>(CHANNEL.engineStatus),
    start: () => call<EngineStatus>(CHANNEL.engineStart),
    shutdown: () => call<EngineStatus>(CHANNEL.engineShutdown),
    restart: () => call<EngineStatus>(CHANNEL.engineRestart),
    onEvent: (callback: (event: EngineEventMessage) => void) =>
      subscribe<EngineEventMessage>(PUSH.engineEvent, callback),
    onStatus: (callback: (status: EngineStatus) => void) => subscribe<EngineStatus>(PUSH.engineStatus, callback),
  },

  /** «Conectar a mi servidor»: el token de cada servidor se queda en main. */
  engines: {
    list: () => call<EnginesView>(CHANNEL.enginesList),
    pair: (request: PairServerRequest) => call<RemoteEngine>(CHANNEL.enginesPair, request),
    use: (id: string) => call<EnginesView>(CHANNEL.enginesUse, id),
    forget: (id: string) => call<EnginesView>(CHANNEL.enginesForget, id),
    outside: () => call<OutsideView>(CHANNEL.enginesOutsideGet),
    setOutside: (patch: OutsidePatch) => call<OutsideView>(CHANNEL.enginesOutsideSet, patch),
    copySecret: (request: SecretCopyRequest) => call<SecretCopyResult>(CHANNEL.enginesCopySecret, request),
    signInRelayStart: (request: SignInRelayRequest) => call<SignInRelayStart>(CHANNEL.enginesSignInRelayStart, request),
    signInRelayCancel: (request: SignInRelayRequest) => call<void>(CHANNEL.enginesSignInRelayCancel, request),
    onOutside: (callback: (view: OutsideView) => void) => subscribe<OutsideView>(PUSH.outsideChanged, callback),
  },

  /**
   * Comando de dominio. El nombre se valida contra la allowlist **en el main**;
   * aquí no se filtra para no mantener dos listas que puedan divergir.
   */
  command: <T>(name: string, params?: Record<string, unknown>, engine?: string) =>
    call<T>(CHANNEL.command, name, params, engine),

  window: {
    minimize: () => call<void>(CHANNEL.windowMinimize),
    toggleMaximize: () => call<void>(CHANNEL.windowToggleMaximize),
    requestClose: () => call<void>(CHANNEL.windowRequestClose),
    clampToWorkArea: () => call<void>(CHANNEL.windowClampToWorkArea),
    onState: (callback: (state: WindowState) => void) => subscribe<WindowState>(PUSH.windowState, callback),
  },

  dialog: {
    openFiles: (options?: OpenFilesRequest) => call<string[] | null>(CHANNEL.dialogOpenFiles, options ?? {}),
    saveJson: (request: SaveJsonRequest) => call<SaveJsonResult>(CHANNEL.dialogSaveJson, request),
    openJson: (request?: OpenJsonRequest) => call<OpenJsonResult | null>(CHANNEL.dialogOpenJson, request ?? {}),
  },

  opener: {
    openUrl: (url: string) => call<void>(CHANNEL.openerOpenUrl, url),
  },

  files: {
    /** Ruta real de un `File` de la página (arrastrado o elegido); `null` sin ruta (#57). */
    pathFor: (file: File): string | null => {
      try {
        return webUtils.getPathForFile(file) || null
      } catch {
        return null
      }
    },
    /** El Engine valida raíz y procedencia; el host solo abre lo que aprobó. */
    openExternal: (request: OpenExternalFileRequest) => call<void>(CHANNEL.filesOpenExternal, request),
    revealInFolder: (request: OpenExternalFileRequest) => call<void>(CHANNEL.filesRevealInFolder, request),
    media: (request: OpenExternalFileRequest) => call<WorkspaceMedia>(CHANNEL.filesMedia, request),
    keep: (request: KeepFileRequest) => call<KeptFile>(CHANNEL.filesKeep, request),
  },

  clipboard: {
    writeText: (text: string) => call<void>(CHANNEL.clipboardWriteText, text),
  },

  /** La imagen la resuelve el Engine; el host copia o guarda ese archivo. */
  images: {
    copy: (request: OpenExternalFileRequest) => call<void>(CHANNEL.imagesCopy, request),
    save: (request: OpenExternalFileRequest) => call<{ saved: boolean }>(CHANNEL.imagesSave, request),
  },

  diagnostics: {
    preview: () => call<DiagnosticsPreview>(CHANNEL.diagnosticsPreview),
    export: () => call<DiagnosticsExportResult>(CHANNEL.diagnosticsExport),
    exportReview: (request: ReviewExportRequest) => call<DiagnosticsExportResult>(CHANNEL.diagnosticsExportReview, request),
  },

  app: {
    background: () => call<BackgroundSettings>(CHANNEL.appBackgroundGet),
    setBackground: (patch: BackgroundPatch) => call<BackgroundSettings>(CHANNEL.appBackgroundSet, patch),
    setLanguage: (language: 'es' | 'en') => call<void>(CHANNEL.appLanguageSet, language),
    setIndicators: (state: AttentionIndicators) => call<void>(CHANNEL.appIndicatorsSet, state),
    openFolder: (place: 'home' | 'logs' | 'instructions') => call<void>(CHANNEL.appOpenFolder, place),
    hostSettings: () => call<HostSettings>(CHANNEL.appHostSettingsGet),
    setHostSettings: (patch: HostSettingsPatch) => call<HostSettings>(CHANNEL.appHostSettingsSet, patch),
    relaunch: () => call<void>(CHANNEL.appRelaunch),
    stableReturnPreview: () => call<import('../shared/contracts').StableReturnPreview>(CHANNEL.appStableReturnPreview),
    stableReturnApply: (name: string) => call<void>(CHANNEL.appStableReturnApply, name),
  },

  contextMenu: {
    /**
     * Muestra el menú nativo. Las acciones propias no son serializables, así
     * que se quedan aquí indexadas por id y se ejecutan cuando el main dice
     * cuál se eligió.
     */
    show: async (
      items: Array<
        | { kind: 'role'; role: 'cut' | 'copy' | 'paste' | 'selectAll'; text: string }
        | { kind: 'action'; text: string; run: () => void }
      >,
      position: { x: number; y: number },
    ): Promise<void> => {
      const ids: string[] = []
      const wire: ContextMenuRequest['items'] = items.map((item) => {
        if (item.kind === 'role') return { kind: 'role', role: item.role, text: item.text }
        const id = `menu_${++menuSequence}`
        ids.push(id)
        menuActions.set(id, item.run)
        return { kind: 'action', text: item.text, id }
      })
      try {
        await call<void>(CHANNEL.contextMenuShow, { items: wire, x: position.x, y: position.y })
      } finally {
        // El menú se cerró: lo que no se eligió no debe quedarse vivo.
        for (const id of ids) menuActions.delete(id)
      }
    },
  },

  notifications: {
    support: () => call<NotificationSupport>(CHANNEL.notificationsSupport),
    /** `true` solo si el sistema dijo que la mostró. */
    send: (notification: SystemNotificationRequest) => call<boolean>(CHANNEL.notificationsSend, notification),
    setEnabled: (enabled: boolean) => call<void>(CHANNEL.notificationsSetEnabled, enabled),
    /** La app ya puede abrir lo que dice un aviso: los clics que esperaban llegan. */
    setListening: (listening: boolean) => call<void>(CHANNEL.notificationsSetListening, listening),
    /** Clic en una notificación: solo el destino, nunca una acción. */
    onActivated: (callback: (target: NotificationTarget) => void) =>
      subscribe<NotificationTarget>(PUSH.notificationActivated, callback),
    /** «Responder» desde la notificación (#64). */
    onReplied: (callback: (reply: NotificationReply) => void) =>
      subscribe<NotificationReply>(PUSH.notificationReplied, callback),
  },

  updates: {
    check: () => call<UpdateAvailable | null>(CHANNEL.updatesCheck),
    download: () => call<UpdateState>(CHANNEL.updatesDownload),
    snapshot: () => call<UpdateState>(CHANNEL.updatesSnapshot),
    apply: () => call<void>(CHANNEL.updatesApply),
    onState: (callback: (state: UpdateState) => void) =>
      subscribe<UpdateState>(PUSH.updateState, callback),
  },

  migration: {
    status: () => call<MigrationStatus>(CHANNEL.migrationStatus),
    stage: () => call<MigrationStage | null>(CHANNEL.migrationStage),
    commit: (token: string, preferences: Record<string, string>) =>
      call<MigrationStatus>(CHANNEL.migrationCommit, token, preferences),
    verify: (token: string) => call<MigrationStatus>(CHANNEL.migrationVerify, token),
    fail: (token: string | undefined, message: string) =>
      call<MigrationStatus>(CHANNEL.migrationFail, token, message),
    retry: () => call<MigrationStatus>(CHANNEL.migrationRetry),
  },

  handoff: {
    /** Handoff del arranque en frío; el de una segunda instancia llega por evento. */
    initial: () => call<OpenRequest>(CHANNEL.initialOpenRequest),
    onOpenRequest: (callback: (request: OpenRequest) => void) =>
      subscribe<OpenRequest>(PUSH.openRequest, callback),
  },

  menu: {
    onAction: (callback: (action: string) => void) => subscribe<string>(PUSH.menuAction, callback),
  },

  /** El orbe de Presencia (idea-orbe.md §3): vista, dictado, Ajustes y lo que el dueño hizo en él. */
  orb: {
    publish: (view: OrbView) => call<void>(CHANNEL.orbPublish, view),
    transcript: (reply: OrbTranscript) => call<void>(CHANNEL.orbTranscript, reply),
    settings: () => call<OrbSettings>(CHANNEL.orbSettingsGet),
    setShown: (shown: boolean) => call<OrbSettings>(CHANNEL.orbSettingsSetShown, shown),
    onAction: (callback: (action: OrbAction) => void) => subscribe<OrbAction>(PUSH.orbAction, callback),
  },

  /** «Oye Rinari»: el audio va al detector local; los avisos vuelven por `onEvent`. */
  wake: {
    start: (threshold: number) => call<void>(CHANNEL.wakeStart, threshold),
    stop: () => call<void>(CHANNEL.wakeStop),
    frame: (pcm: ArrayBuffer) => call<void>(CHANNEL.wakeFrame, pcm),
    onEvent: (callback: (event: WakeEvent) => void) => subscribe<WakeEvent>(PUSH.wake, callback),
  },

  /** «Rinari está usando tu PC» (idea-orbe.md §4.5): el marco y «Detener». */
  hands: {
    publish: (view: HandsView) => call<void>(CHANNEL.handsPublish, view),
    onStop: (callback: () => void) => subscribe<null>(PUSH.handsStop, () => callback()),
  },

  /**
   * Browser nativo (documento 03 §6.1).
   *
   * Intenciones, no primitivas. Aquí **no** hay nada de `host.browser.*`, ni
   * `debugger.sendCommand`, ni forma de nombrar un `webContentsId`: el broker
   * es de main, y una respuesta suya no es un permiso que la página pueda
   * guardar o reproducir (§5.2).
   */
  flow: {
    /**
     * Etapas de un proyecto o de una sesión. Exactamente un id, y el cursor
     * opcional para pedir el tramo anterior cuando la respuesta truncó.
     */
    get: (scope: FlowScopeRequest) => call<FlowResult>(CHANNEL.flowGet, scope),
  },
  browser: {
    /** Consulta sin efectos: mirar el estado no abre un navegador. */
    context: (sessionId: string) => call<BrowserContextView>(CHANNEL.browserContext, sessionId),
    /** Creación explícita del contexto y su primera página en blanco. */
    prepare: (sessionId: string) => call<BrowserContextView>(CHANNEL.browserPrepare, sessionId),
    /** Reserva el hueco del panel. El identificador lo acuña main. */
    attachSlot: (sessionId: string) => call<BrowserSlotLease>(CHANNEL.browserAttachSlot, sessionId),
    /** Geometría del hueco. Main valida y decide dónde se pinta. */
    updateSlot: (layout: BrowserSlotLayoutRequest) => call<void>(CHANNEL.browserUpdateSlot, layout),
    /** Retira la presentación. No cierra el contexto ni cancela el turno. */
    detachSlot: (slotId: string) => call<void>(CHANNEL.browserDetachSlot, slotId),
    selectTarget: (sessionId: string, targetId: string) =>
      call<{ active_target_id: string }>(CHANNEL.browserSelectTarget, sessionId, targetId),
    setControl: (sessionId: string, owner: 'agent' | 'user', expectedRevision?: number, automatic?: boolean) =>
      call<BrowserControlView>(CHANNEL.browserSetControl, sessionId, owner, expectedRevision, automatic),
    navigate: (sessionId: string, url: string) =>
      call<{ url: string }>(CHANNEL.browserNavigate, sessionId, url),
    history: (sessionId: string, action: 'back' | 'forward' | 'reload' | 'stop') =>
      call<{ url: string }>(CHANNEL.browserHistory, sessionId, action),
    /** Pestaña nueva del usuario, en blanco (la página de inicio) o con una dirección. */
    newTab: (sessionId: string, url?: string) =>
      call<{ target_id: string }>(CHANNEL.browserNewTab, sessionId, url),
    closeTab: (sessionId: string, targetId: string) =>
      call<{ closed: string }>(CHANNEL.browserCloseTab, sessionId, targetId),
    /** Borra el perfil del navegador: sesiones iniciadas, cookies y caché. */
    clearData: () => call<void>(CHANNEL.browserClearData),
    preview: (sessionId: string) =>
      call<BrowserPreviewView | null>(CHANNEL.browserPreview, sessionId),
    /** Cambios de pestañas, control o estado, empujados por main. */
    onContextChanged: (callback: (view: BrowserContextView) => void) =>
      subscribe<BrowserContextView>(PUSH.browserContextChanged, callback),
    /** Un atajo pulsado en la página que atiende la barra (Ctrl+L). */
    onShortcut: (callback: (event: { session_id: string; action: 'focus-address' }) => void) =>
      subscribe<{ session_id: string; action: 'focus-address' }>(PUSH.browserShortcut, callback),
  },

  /**
   * El host corre en modo paridad. Lo decide main por su entorno, no la
   * página: el renderer solo registra su sonda cuando esto es cierto.
   */
  parityMode: process.env.RINARI_PARITY === '1',
  /** Habilita únicamente el adaptador de aceptación UI del browser. */
  browserVerticalMode: process.env.RINARI_BROWSER_VERTICAL === '1',
} as const

export type RinariDesktopApi = typeof api

contextBridge.exposeInMainWorld('rinariDesktop', api)
