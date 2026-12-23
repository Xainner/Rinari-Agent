/**
 * Contrato de plataforma del renderer (documento 02 §3.1).
 *
 * Todo lo que el frontend necesita del host vive aquí, tipado y estrecho. Los
 * componentes y servicios consumen este contrato, nunca `@tauri-apps/*` ni,
 * más adelante, `ipcRenderer`: por eso el cambio de host (entrega D) es
 * cambiar de implementación, no reescribir React.
 *
 * Dos reglas del documento 02 que explican la forma de este archivo:
 *
 * 1. **No se expone `invoke(channel: string)`.** `command()` acepta solo los
 *    nombres del inventario de paridad (`DesktopCommand`, generado). En
 *    tiempo de ejecución TypeScript no valida nada; la allowlist efectiva y
 *    sus validadores son trabajo del main de Electron en la entrega D.
 * 2. **Se expone la intención, no la primitiva del host.** `window` ofrece
 *    `clampToWorkArea()` y no `PhysicalSize`/`currentMonitor`, porque la API
 *    equivalente de Electron tiene otra forma y filtrarla aquí obligaría a
 *    reescribir los consumidores otra vez.
 */

import type { AttentionIndicators } from '../../electron/shared/indicators'
import type { EngineBackedCommand } from './commands.generated'
import type { BackgroundPatch, BackgroundSettings, HostSettings, HostSettingsPatch, ReviewExportRequest, DiagnosticsExportResult, DiagnosticsPreview, EnginesView, FlowScopeRequest, OutsidePatch, OutsideView, OpenJsonRequest, OpenJsonResult, PairServerRequest, RemoteEngine, SaveJsonRequest, SaveJsonResult, SecretCopyRequest, SecretCopyResult, SignInRelayRequest, SignInRelayStart, WorkspaceMedia } from '../../electron/shared/contracts'
import type { FlowResult } from '../types/protocol.generated'
import type { EngineStatus } from './engineStatus'
import type { Language } from '../types'
import type { MigrationStatus } from '../../electron/shared/migration'
import type { OrbAction, OrbSettings, OrbTranscript, OrbView } from '../../electron/shared/orb'
import type { WakeEvent } from '../../electron/shared/wake'
import type { HandsView } from '../../electron/shared/hands'

export type {
  DesktopCommand,
  EngineBackedCommand,
  HostOnlyCommand,
} from './commands.generated'
export {
  DESKTOP_COMMANDS,
  ENGINE_BACKED_COMMANDS,
  HOST_ONLY_COMMANDS,
} from './commands.generated'
export type { BackgroundPatch, BackgroundSettings, HostSettings, HostSettingsPatch, ReviewExportRequest, StartupLimit, DiagnosticsExportResult, DiagnosticsPreview, FlowScopeRequest, OpenJsonRequest, OpenJsonResult, SaveJsonRequest, SaveJsonResult, WorkspaceMedia } from '../../electron/shared/contracts'
export { JSON_FILE_MAX_BYTES } from '../../electron/shared/contracts'
export type { EngineStatus, EngineState } from './engineStatus'
export type { MigrationState, MigrationStatus } from '../../electron/shared/migration'

/** Cancela una suscripción. Idempotente: llamarla dos veces no es un error. */
export type Unsubscribe = () => void

/** Evento asíncrono del Engine. Llega por un solo canal, no uno por panel. */
export interface EngineEventMessage {
  type: string
  event: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>
  /** De qué entorno viene (plan «Entornos», E2): `local` o el id del servidor. */
  engine?: string
}

/** A qué entorno va una llamada; sin `engine`, el de su conversación o el de contexto. */
export interface CommandOptions {
  engine?: string
}

/** Handoff de `rinari desktop [ruta] [--session id]`. */
export interface OpenRequest {
  project: string | null
  session: string | null
}

export interface UpdateAvailable {
  version: string
  body?: string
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
  /** Una sola vez: preguntar ya si aplicar (lo pidió `rinari update`). */
  prompt?: boolean
}

/** Un elemento del menú contextual nativo. */
export type ContextMenuItem =
  /** Operación de edición que el sistema implementa (portapapeles, selección). */
  | { kind: 'role'; role: 'cut' | 'copy' | 'paste' | 'selectAll'; text: string }
  /** Acción propia de Rinari; `run` se ejecuta en el renderer. */
  | { kind: 'action'; text: string; run: () => void }

export interface NotificationSupport {
  canSend: boolean
  /** Un clic puede llevar a un destino concreto. */
  canActivateTarget: boolean
}

/** The place a click opens by itself; without one, whoever sent the notice answers. */
export type NotificationPlace = 'session' | 'schedules' | 'connector' | 'replies' | 'bell'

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
  /** Said by the host: it went out before this window loaded, and whoever sent it no longer remembers it. */
  earlier?: boolean
  /** Botón pulsado (#64); sin él, fue un clic. */
  action?: NotificationActionId
}

/**
 * Botones de una notificación: abrir, o abrir en el plan. Aprobar un permiso,
 * nunca (#64). `send-reply` envía la respuesta que Presencia propuso, cuyo
 * texto entero es el cuerpo del aviso.
 */
export type NotificationActionId = 'open' | 'review-plan' | 'send-reply'

/** Lo escrito en «Responder» de una notificación (#64). */
export interface NotificationReply {
  target: NotificationTarget
  text: string
}

export interface SystemNotification {
  title: string
  body: string
  /** Qué abrir al pulsarla. Es una referencia, no una acción. */
  target?: NotificationTarget
  /** Botones (Windows y macOS), en orden; como mucho dos. */
  actions?: Array<{ id: NotificationActionId; label: string }>
  /** Caja «Responder» (Windows y macOS). */
  reply?: { placeholder: string }
  /** Sin sonido del sistema: la app reproduce su propio tono. */
  silent?: boolean
}

export interface OpenFilesOptions {
  multiple?: boolean
  directory?: boolean
  title?: string
}

export interface DesktopBridge {
  /**
   * Llamada al Engine. Solo acepta comandos **respaldados por el protocolo**:
   * el ciclo de vida del proceso y el handoff no son métodos del Engine y
   * tienen su propia sección, porque tratarlos como si lo fueran es
   * exactamente lo que rompía el host nuevo.
   */
  command<T>(name: EngineBackedCommand, args?: Record<string, unknown>, options?: CommandOptions): Promise<T>

  /**
   * Ciclo de vida del proceso del Engine. Es del host: no viaja por el
   * protocolo, y cada implementación lo resuelve con su propia maquinaria.
   */
  engine: {
    status(): Promise<EngineStatus>
    start(): Promise<EngineStatus>
    shutdown(): Promise<EngineStatus>
    restart(): Promise<EngineStatus>
  }

  /**
   * Los entornos: este equipo y cada servidor emparejado, todos a la vez
   * (plan «Entornos», E2). `use` elige el propuesto para conversaciones
   * nuevas; `forget` saca uno. El token de cada servidor nunca llega aquí.
   */
  engines: {
    list(): Promise<EnginesView>
    pair(request: PairServerRequest): Promise<RemoteEngine>
    use(id: string): Promise<EnginesView>
    forget(id: string): Promise<EnginesView>
    /** «Usar este equipo desde fuera» (E3): por qué servidor, despierto y el registro. */
    outside(): Promise<OutsideView>
    setOutside(patch: OutsidePatch): Promise<OutsideView>
    onOutside(callback: (view: OutsideView) => void): Promise<Unsubscribe>
    /**
     * Tu biblioteca (E7c, D30): la clave de un proveedor o conector pasa
     * sellada de un entorno a otro. Aquí solo vuelve qué se llenó.
     */
    copySecret(request: SecretCopyRequest): Promise<SecretCopyResult>
    /** Iniciar sesión en un conector de otro entorno con el navegador de este equipo (D31). */
    signInRelayStart(request: SignInRelayRequest): Promise<SignInRelayStart>
    signInRelayCancel(request: SignInRelayRequest): Promise<void>
  }

  handoff: {
    /** `rinari desktop [ruta] [--session id]` del arranque en frío. */
    initial(): Promise<OpenRequest>
  }

  files: {
    /**
     * Ruta real de un archivo arrastrado o elegido en la página (plan 0.4.0
     * #57): así viaja por ruta y no entero dentro del mensaje. `null` si no
     * tiene (una captura pegada del portapapeles).
     */
    pathFor(file: File): string | null
    /**
     * Abre un archivo del workspace con la aplicación del sistema. La ruta la
     * valida el Engine (raíz y procedencia del turno) **antes** de abrirla:
     * no se abre lo que diga el renderer sin pasar por ahí.
     */
    openExternal(input: { session_id: string; path: string; turn_id?: string }): Promise<void>
    /** Muestra el archivo en su carpeta, seleccionado. Misma autorización del Engine. */
    revealInFolder(input: { session_id: string; path: string; turn_id?: string }): Promise<void>
    /**
     * Qué es el archivo (tipo, tamaño) sin leerlo como texto y, si es imagen,
     * video o audio, una URL de la app que lo sirve por tramos.
     */
    media(input: { session_id: string; path: string; turn_id?: string }): Promise<WorkspaceMedia>
    /**
     * Guarda en esta PC un archivo bajado de un servidor (`media`), en un hueco
     * propio que sobrevive al cierre de la app: la copia de Rinari.
     */
    keep(input: { path: string; slot: string }): Promise<{ path: string; size: number }>
  }

  clipboard: {
    /** Escribe texto mediante el host nativo; nunca pide permisos web. */
    writeText(text: string): Promise<void>
  }

  /**
   * «Copiar» y «Descargar» del visor de imágenes (#77). `path` es un
   * `artifact://` o una ruta del workspace: el Engine la resuelve y valida
   * antes de que el host lea nada.
   */
  images: {
    /** La imagen entera al portapapeles del sistema. */
    copy(input: { session_id: string; path: string; turn_id?: string }): Promise<void>
    /** Diálogo de guardar; `saved: false` si la persona cancela. */
    save(input: { session_id: string; path: string; turn_id?: string }): Promise<{ saved: boolean }>
  }

  /**
   * «Exportar diagnóstico»: registros del host, volcados de fallo y un resumen
   * del Engine (tamaños y estado, nunca contenido) en un ZIP que la persona
   * guarda donde quiera. Nada se envía desde aquí.
   */
  diagnostics: {
    preview(): Promise<DiagnosticsPreview>
    export(): Promise<DiagnosticsExportResult>
    /** «Exportar para revisión» (#79): elige dónde guardar el .zip. */
    exportReview(request: ReviewExportRequest): Promise<DiagnosticsExportResult>
  }

  /**
   * El orbe de Presencia en el escritorio (idea-orbe.md §3). El renderer
   * publica en qué anda ella; lo que el dueño hace en el orbe vuelve por
   * `events.onOrbAction` y se hace aquí, con la misma lógica que el chat.
   */
  orb: {
    publish(view: OrbView): Promise<void>
    /** La respuesta del dictado de la burbuja. */
    transcript(reply: OrbTranscript): Promise<void>
    /** Ajustes → Presencia: mostrar el orbe y el estado del atajo global. */
    settings(): Promise<OrbSettings>
    setShown(shown: boolean): Promise<OrbSettings>
  }

  /**
   * «Rinari está usando tu PC» (idea-orbe.md §4.5): el renderer publica qué
   * chats usan las manos; el marco y la píldora los dibuja main. «Detener»
   * vuelve por `events.onHandsStop`.
   */
  hands: {
    publish(view: HandsView): Promise<void>
  }

  /**
   * «Oye Rinari» (idea-conversacion.md §6): el detector local de la frase.
   * El audio no sale del equipo; lo que oye vuelve por `events.onWake`.
   */
  wake: {
    start(threshold: number): Promise<void>
    stop(): Promise<void>
    /** Un bloque de 80 ms: 1280 muestras PCM16 a 16 kHz. */
    frame(pcm: ArrayBuffer): Promise<void>
  }

  app: {
    /** Seguir en la bandeja al cerrar e iniciar con el sistema. */
    backgroundSettings(): Promise<BackgroundSettings>
    setBackgroundSettings(patch: BackgroundPatch): Promise<BackgroundSettings>
    /** Idioma de la interfaz para el menú nativo, la bandeja y los diálogos del host. */
    setLanguage(language: Language): Promise<void>
    /** Número de chats pendientes en la barra de tareas y marca en la bandeja. */
    setIndicators(state: AttentionIndicators): Promise<void>
    /** Abre un lugar conocido con el sistema: la carpeta de Rinari, los registros o el RINARI.md global. */
    openFolder(place: 'home' | 'logs' | 'instructions'): Promise<void>
    /** Avanzado → Motor y Diagnóstico: límite de arranque, aceleración, registros detallados, entorno (#70, #91, #96). */
    hostSettings(): Promise<HostSettings>
    setHostSettings(patch: HostSettingsPatch): Promise<HostSettings>
    /** Cierra y vuelve a abrir la app (para aplicar la aceleración por hardware). */
    relaunch(): Promise<void>
    /** Nightly → «Volver a la versión normal» (#96): la copia de la base a la que se vuelve. */
    stableReturnPreview(): Promise<import('../../electron/shared/contracts').StableReturnPreview>
    /** Restaura esa copia, abre la versión normal y cierra la Nightly. */
    stableReturnApply(name: string): Promise<void>
  }

  events: {
    /** Todos los eventos del Engine, por un único canal. */
    onEngineEvent(callback: (event: EngineEventMessage) => void): Promise<Unsubscribe>
    /**
     * Cada cambio de estado del Engine, también los que el renderer no pidió:
     * cambiar de servidor, una reconexión o un Engine que se cae.
     */
    onEngineStatus(callback: (status: EngineStatus) => void): Promise<Unsubscribe>
    /**
     * El estado de cualquier Engine del grupo (este equipo y cada servidor),
     * con su `engine`. `onEngineStatus` solo da el de este equipo.
     */
    onEnvironmentStatus(callback: (status: EngineStatus) => void): Promise<Unsubscribe>
    /** Acción del menú nativo, por id. */
    onMenuAction(callback: (action: string) => void): Promise<Unsubscribe>
    /** Una segunda instancia entregó un proyecto/sesión. */
    onOpenRequest(callback: (request: OpenRequest) => void): Promise<Unsubscribe>
    /** Lo que el dueño hizo en el orbe: escribir, detener, aprobar, abrir. */
    onOrbAction(callback: (action: OrbAction) => void): Promise<Unsubscribe>
    /** «Detener» en la píldora de las manos. */
    onHandsStop(callback: () => void): Promise<Unsubscribe>
    /** «Oye Rinari»: listo, la oyó, se cayó, o pausa con la pantalla bloqueada. */
    onWake(callback: (event: WakeEvent) => void): Promise<Unsubscribe>
  }

  window: {
    /**
     * Encaja la ventana dentro del área de trabajo del monitor actual si
     * quedó más grande o fuera de él. No hace nada si está maximizada.
     * Es una intención, no una secuencia de primitivas del host.
     */
    clampToWorkArea(): Promise<void>
  }

  /**
   * Browser nativo del dock (documento 03 §6.1).
   *
   * Intenciones, no primitivas: React reserva el hueco y pide transiciones;
   * dónde se pinta una superficie nativa, qué método CDP la mueve y qué
   * `webContents` la sostiene son de main y no cruzan.
   *
   * Un host sin browser nativo lo dice —`supported: false`— en vez de fingir
   * soporte: la superficie cae al visor de capturas y se rotula como tal.
   */
  /**
   * Flujos de un proyecto o de una sesión (`project_flow_v1`).
   *
   * Es una **intención** y no un `DesktopCommand` porque main valida su
   * alcance campo a campo (exactamente un id, sin cadenas vacías ni claves
   * ajenas), y la vía de comandos sólo valida nombre y forma. Por la regla de
   * AGENTS.md es una llamada al Engine: puede pasar al inventario cuando el
   * schema declare los parámetros de cada método.
   */
  flow: {
    get(scope: FlowScopeRequest): Promise<FlowResult>
  }
  browser: {
    /** Consulta sin efectos. Mirar el estado no abre un navegador. */
    context(sessionId: string): Promise<NativeBrowserContext>
    /** Creación explícita del contexto y su página en blanco. */
    prepare(sessionId: string): Promise<NativeBrowserContext>
    /** Reserva el hueco del panel; el identificador lo acuña el host. */
    attachSlot(sessionId: string): Promise<{ slotId: string }>
    /** Geometría del hueco. El host valida y decide. */
    updateSlot(layout: NativeBrowserSlotLayout): Promise<void>
    /** Retira la presentación. No cierra nada ni cancela el turno. */
    detachSlot(slotId: string): Promise<void>
    /** Pestaña visible; también es la que opera sin target explícito. */
    selectTarget(sessionId: string, targetId: string): Promise<void>
    /**
     * Tomar o devolver el control. La confirmación puede llegar después.
     * `automatic`: lo da la interfaz sola (vista en vivo entre turnos), no el
     * usuario; el Engine lo recupera en la primera acción del agente.
     */
    setControl(
      sessionId: string,
      owner: 'agent' | 'user',
      expectedRevision?: number,
      automatic?: boolean,
    ): Promise<NativeBrowserControl>
    /** Navegación pedida por el usuario desde la toolbar. */
    navigate(sessionId: string, url: string): Promise<void>
    /** Atrás, adelante, recargar o detener la pestaña visible (requiere el control). */
    history(sessionId: string, action: 'back' | 'forward' | 'reload' | 'stop'): Promise<void>
    /** Pestaña nueva del usuario: en blanco (la página de inicio) o con una dirección. */
    newTab(sessionId: string, url?: string): Promise<void>
    /** Cerrar una pestaña. La última también: se ve la página de inicio. */
    closeTab(sessionId: string, targetId: string): Promise<void>
    /** Borra el perfil del navegador (uno para todo): sesiones iniciadas, cookies y caché. */
    clearData(): Promise<void>
    /** Captura del mismo target mientras la superficie física está retirada. */
    preview(sessionId: string): Promise<NativeBrowserPreview | null>
    /** Cambios de pestañas, control o estado. Sin sondeo. */
    onContextChanged(
      callback: (view: NativeBrowserContext) => void,
    ): Promise<Unsubscribe>
    /** Un atajo pulsado con el foco en la página que atiende la barra (Ctrl+L). */
    onShortcut(
      callback: (event: { session_id: string; action: 'focus-address' }) => void,
    ): Promise<Unsubscribe>
  }

  dialog: {
    /** Selección explícita del usuario. Devuelve `null` si cancela. */
    openFiles(options?: OpenFilesOptions): Promise<string[] | null>
    /**
     * Guarda un JSON que prepara el renderer donde lo elija la persona.
     * `saved: false` si cancela. El renderer no nombra rutas, solo sugiere
     * un nombre de archivo `.json`.
     */
    saveJson(request: SaveJsonRequest): Promise<SaveJsonResult>
    /**
     * La persona elige un `.json`; main comprueba extensión, tamaño
     * (`JSON_FILE_MAX_BYTES`) y que sea JSON. `null` si cancela.
     */
    openJson(request?: OpenJsonRequest): Promise<OpenJsonResult | null>
  }

  opener: {
    /** Abre una URL en el navegador del sistema, fuera de la app. */
    openUrl(url: string): Promise<void>
  }

  contextMenu: {
    /** Muestra el menú nativo en coordenadas lógicas del renderer. */
    show(items: ContextMenuItem[], position: { x: number; y: number }): Promise<void>
  }

  notifications: {
    /**
     * Lo que el host puede hacer de verdad. Un permiso ausente se reporta
     * como no disponible, nunca como éxito simulado (documento 02 §7).
     */
    support(): Promise<NotificationSupport>
    /**
     * `true` solo si el sistema dijo que la mostró. Apagadas, sin soporte,
     * repetida, fallida o sin respuesta del sistema: `false`.
     */
    send(notification: SystemNotification): Promise<boolean>
    /** The owner's switch for system notices. The host's own ones follow it too. */
    setEnabled(enabled: boolean): Promise<void>
    /**
     * Whether the app can open what a notice talks about. Until it can, the
     * host keeps the clicks: also the one that started Rinari.
     */
    setListening(listening: boolean): Promise<void>
    /** Clic del usuario: el renderer resuelve el destino y no envía nada. */
    onActivated(callback: (target: NotificationTarget) => void): Promise<Unsubscribe>
    /** «Responder» desde la notificación: el texto va a esa conversación (#64). */
    onReplied(callback: (reply: NotificationReply) => void): Promise<Unsubscribe>
  }

  updates: {
    /** `null` si no hay actualización. Lanza si el canal no está disponible. */
    check(): Promise<UpdateAvailable | null>
    /** Descarga y valida el SHA-512; no interrumpe el trabajo activo. */
    download(): Promise<UpdateState>
    /**
     * Estado actual del actualizador. `onState` solo trae lo que pasa desde
     * que uno se suscribe: un renderer recargado o montado tarde lo recupera
     * con esto (versión ofrecida, descarga en curso o terminada).
     */
    snapshot(): Promise<UpdateState>
    /** Pide confirmación, cierra el Engine y aplica lo ya descargado. */
    apply(): Promise<void>
    onState(callback: (state: UpdateState) => void): Promise<Unsubscribe>
  }

  migration: {
    status(): Promise<MigrationStatus>
    /** Importa y verifica antes de inicializar los stores del renderer. */
    importPending(): Promise<MigrationStatus>
    retry(): Promise<MigrationStatus>
  }

  /**
   * `false` en un navegador sin host (dev con `vite` a secas, tests). Los
   * consumidores lo usan para no ofrecer lo que no existe, nunca para
   * simular un Engine conectado (documento 02 §3.2).
   */
  isDesktop(): boolean
}

// -- browser nativo (documento 03 §6.1) --------------------------------------

/** Una pestaña del contexto, tal como la ve la UI. */
export interface NativeBrowserTarget {
  target_id: string
  url: string
  title: string
  active: boolean
  /** Lo añade el host (el Engine no lo guarda): la página está cargando. */
  loading?: boolean
  can_go_back?: boolean
  can_go_forward?: boolean
}

/**
 * Lo que la UI sabe del browser de una sesión.
 *
 * Los tres primeros campos son distintos a propósito: el protocolo puede
 * soportarlo, el host puede estar registrado, y aun así no haber contexto
 * listo (§5.2). Enseñar «nativo» antes de tiempo es prometer una superficie
 * que todavía no puede mostrar nada.
 */
export interface NativeBrowserContext {
  session_id: string
  supported: boolean
  host_registered: boolean
  context_state: 'absent' | 'creating' | 'ready' | 'disconnected' | 'disposed'
  available: boolean
  backend: string | null
  control?: 'agent' | 'user'
  control_state?: 'agent' | 'taking-user-control' | 'user' | 'uncertain'
  control_revision?: number
  /** Rinari necesita la página y espera a que dejes de usarla (plan 0.4.0 #46). */
  agent_waiting?: boolean
  /** La sesión sigue en un Chrome/Edge de verdad, en otra ventana (#45). */
  external?: boolean
  /** Ancho de página que pidió el agente; `null`: ajustarla al panel (#44b). */
  viewport_width?: number | null
  active_target_id?: string | null
  targets?: NativeBrowserTarget[]
}

export interface NativeBrowserControl {
  control: 'agent' | 'user'
  control_state: string
  control_revision: number
}

export interface NativeBrowserPreview {
  target_id: string
  url: string
  image: string
  width: number
  height: number
}

/**
 * Geometría del hueco reservado.
 *
 * `logicalBounds` es dónde estaría el panel entero y `visibleBounds` lo que se
 * ve. Hacen falta los dos: con uno solo no se puede representar un scroll que
 * recorta por la izquierda, y reducir el ancho desde el origen enseñaría otra
 * vez el principio de la página (§8.2).
 */
export interface NativeBrowserSlotLayout {
  slotId: string
  logicalBounds: { x: number; y: number; width: number; height: number }
  visibleBounds: { x: number; y: number; width: number; height: number }
  shown: boolean
  layoutRevision: number
  /** Overlays encima ahora mismo; >0 esconde la superficie nativa (§8.3). */
  overlayDepth: number
  /** Regiones DOM temporales que una vista nativa no puede tapar. */
  occlusions?: Array<{ x: number; y: number; width: number; height: number }>
  /** Radio de las esquinas del hueco (su `border-radius`): main redondea la vista nativa igual. */
  cornerRadius?: number
}

export type { AttentionCategory, AttentionIndicators } from '../../electron/shared/indicators'
export { browserShortcut, type BrowserShortcut } from '../../electron/shared/browserShortcuts'
