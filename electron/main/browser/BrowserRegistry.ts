/**
 * Contextos y targets del browser nativo (documento 03 §6.1, §6.2, §8.1).
 *
 * Aquí viven las vistas y **aquí se acuñan sus identificadores**. El §5.3 lo
 * pide explícito: «crear ids en los componentes confiables y mapearlos a
 * objetos internos; nunca usar `webContents.fromId` con un id suministrado
 * libremente desde el modelo». Por eso un `target_id` es una cadena opaca de
 * este mapa y no el id numérico de Electron: aunque se filtrara, no nombra
 * nada fuera de su contexto.
 *
 * La geometría sigue lo que midió la sonda de viabilidad
 * (`docs/architecture/browser-native.md`): una `View` contenedora con el
 * rectángulo **visible** y la `WebContentsView` dentro con los bounds
 * **lógicos**. El contenedor recorta, así que desplazar el board no encoge el
 * viewport del documento, que es lo que exige el §8.2.
 */

import {
  View,
  WebContentsView,
  session as electronSession,
  type BaseWindow,
  type DownloadItem,
  type Input,
  type WebContents,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { isAbsolute, resolve, sep } from 'node:path'

import { adoptKept, directToShare, keptToAdopt } from './keptContext'
import { isNavigableUrl, safeDownloadName } from './operations'
import type { OwnerInputKind } from './ownerActivity'
import { openedTabPlacement, windowOpenDecision, type TargetState } from './tabs'
import { plainChromeUserAgent } from './userAgent'
import type { ResolvedLayout } from './ViewLayoutCoordinator'

/**
 * El perfil del navegador: **uno solo y guardado** para todas las
 * conversaciones (decisión del dueño, Planka Ideas-2 «Que el navegador guarde
 * sesiones de login»). Entras una vez en un sitio y sigues dentro en otra
 * conversación y tras reiniciar Rinari. Sigue aparte del almacenamiento del
 * renderer de Rinari (§6.2), y se borra con «Borrar datos del navegador».
 *
 * Lo que no se comparte entre sesiones son las pestañas: un `target_id` sigue
 * siendo de su contexto (§5.3).
 */
export const BROWSER_PARTITION = 'persist:rinari-browser'
/**
 * El perfil de Presencia (plan 0.4.6 §11.2): las bandejas del dueño (su
 * WhatsApp Web, su correo) viven aquí y no en el de los chats, así que un
 * chat con herramientas de navegador no ve las sesiones que ella vigila.
 */
export const PRESENCE_PARTITION = 'persist:rinari-presence'
/** La barrera no guarda nada: es una página vacía que solo recibe clics. */
const BARRIER_PARTITION = 'rinari-browser-barrier'
/** Varios cambios de carga, título o dirección seguidos se avisan como uno. */
const CHANGE_COALESCE_MS = 60

/** Quién puede mutar la página ahora mismo (§7). */
export type ControlOwner = 'agent' | 'user'

/**
 * Tamaño lógico de una página que todavía no tiene slot, en DIP.
 *
 * Un turno puede usar el browser antes de que el usuario abra el panel. Sin
 * esto la vista nace en 0×0 y todo lo que dependa de la maquetación —click,
 * snapshot, captura— describe una página que no existe.
 */
const DEFAULT_LOGICAL_SIZE = { width: 1280, height: 800 }

/**
 * Lo mínimo que el contenedor ocupa cuando no hay nada que presentar.
 *
 * No es cosmética: una `WebContentsView` que **nunca se compone** no maqueta.
 * Medido, con la jerarquía del §8.2 y la página cargada:
 *
 * | contenedor            | `innerWidth` | `capturePage` |
 * |-----------------------|--------------|---------------|
 * | 0×0                   | 0            | 0 bytes       |
 * | con tamaño, escondido | 0            | 0 bytes       |
 * | 0×0 + emulación       | 1280         | 0 bytes       |
 * | **1×1 visible**       | 1280         | 4714 bytes    |
 * | escondido **después** | 799          | 5556 bytes    |
 *
 * O sea: la vista toma su viewport de sus propios bounds aunque el contenedor
 * la recorte a un píxel, pero si nunca llegó a componerse no tiene viewport
 * ninguno y todo lo que dependa de la maquetación —coordenadas de un click,
 * `loading="lazy"`, la captura— describe una página que no existe. La
 * emulación de dispositivo arregla la maquetación pero no la composición, así
 * que tampoco basta.
 *
 * El §8.3 pide que ocultar el panel no rompa una herramienta que esté usando
 * ese target, así que el contenedor no se esconde del todo: baja a este suelo.
 */
const LAYOUT_FLOOR = { x: 0, y: 0, width: 1, height: 1 }


/** Métodos CDP que se bufferizan para consola y red (§6.3). */
const CONSOLE_METHODS = new Set(['Runtime.consoleAPICalled', 'Runtime.exceptionThrown'])
/**
 * Tope del buffer por clase y target.
 *
 * Una página que registra en bucle no puede crecer sin límite en el host: el
 * §6.3 pide «buffers limitados». Al llenarse se descartan los más viejos, que
 * es lo que una herramienta que consulta lo reciente quiere de todos modos.
 */
const MAX_BUFFERED = 500
const MAX_BUFFERED_BYTES = 512 * 1024
const MAX_OBSERVED_TEXT = 2_000

interface ObservedBuffer {
  items: Array<Record<string, unknown>>
  bytes: number
}

const boundedText = (value: unknown, limit = MAX_OBSERVED_TEXT): string =>
  String(value ?? '').slice(0, limit)

function observedBytes(value: Record<string, unknown>): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function pushObserved(bucket: ObservedBuffer, value: Record<string, unknown>): void {
  bucket.items.push(value)
  bucket.bytes += observedBytes(value)
  while (bucket.items.length > MAX_BUFFERED || bucket.bytes > MAX_BUFFERED_BYTES) {
    const removed = bucket.items.shift()
    if (!removed) break
    bucket.bytes -= observedBytes(removed)
  }
}

/** Sólo conserva los campos que consumen las herramientas públicas. */
function sanitizeObserved(
  method: string,
  params: Record<string, unknown>,
): Record<string, unknown> | null {
  if (method === 'Runtime.consoleAPICalled') {
    const args = Array.isArray(params.args) ? params.args : []
    return {
      method,
      params: {
        type: boundedText(params.type, 40),
        args: args.slice(0, 50).map((raw) => {
          const arg = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
          return {
            type: boundedText(arg.type, 40),
            ...(arg.value === undefined ? {} : { value: boundedText(arg.value) }),
            ...(arg.description === undefined ? {} : { description: boundedText(arg.description) }),
          }
        }),
      },
    }
  }
  if (method === 'Runtime.exceptionThrown') {
    const details =
      params.exceptionDetails && typeof params.exceptionDetails === 'object'
        ? (params.exceptionDetails as Record<string, unknown>)
        : {}
    const exception =
      details.exception && typeof details.exception === 'object'
        ? (details.exception as Record<string, unknown>)
        : {}
    return {
      method,
      params: {
        exceptionDetails: {
          text: boundedText(details.text),
          exception: { description: boundedText(exception.description) },
        },
      },
    }
  }
  const requestId = boundedText(params.requestId, 256)
  if (method === 'Network.requestWillBeSent') {
    const request =
      params.request && typeof params.request === 'object'
        ? (params.request as Record<string, unknown>)
        : {}
    return {
      method,
      params: {
        requestId,
        type: boundedText(params.type, 80),
        request: { url: boundedText(request.url, 8_192), method: boundedText(request.method, 40) },
      },
    }
  }
  if (method === 'Network.responseReceived') {
    const response =
      params.response && typeof params.response === 'object'
        ? (params.response as Record<string, unknown>)
        : {}
    return {
      method,
      params: {
        requestId,
        response: {
          status: typeof response.status === 'number' ? response.status : 0,
          mimeType: boundedText(response.mimeType, 256),
        },
      },
    }
  }
  if (method === 'Network.loadingFailed') {
    return { method, params: { requestId, errorText: boundedText(params.errorText) } }
  }
  return null
}

export interface TargetEntry {
  targetId: string
  view: WebContentsView
  /** Lo que hay que deshacer al cerrar; el §6.2 avisa de que quitar un nodo
   *  de React no libera una vista nativa [E8]. */
  dispose: Array<() => void>
  /**
   * Eventos observados de esta página, por clase.
   *
   * El backend externo los toma del buffer de su `CdpSession`; aquí no hay
   * ninguna, así que los recoge el host desde el debugger. Se guardan sólo los
   * métodos de la allowlist: escuchar todo sería observar la aplicación
   * entera, no esta página (§6.3).
   */
  console: ObservedBuffer
  network: ObservedBuffer
  /** La página está cargando (entre `did-start-loading` y `did-stop-loading`). */
  loading: boolean
  /** Cuándo la usó el dueño por última vez (no el agente); 0 si nunca. */
  ownerUsedAt: number
  /** Un solo listener por vida del target, aunque el debugger se reenganche. */
  debugListenerInstalled: boolean
  debugEnabled: boolean
  /** Comparte el intento de attach/enable entre callers concurrentes. */
  debugReady: Promise<void> | null
  /** Cuenta como visible aunque la ventana esté oculta (`keepPainting`). */
  painting?: boolean
  /**
   * Una bandeja que Presencia vigila (plan 0.4.6 §11.2): sin el freno de
   * fondo, para que con la ventana en la bandeja siga recibiendo y cambie su
   * título como una pestaña a la vista.
   */
  watched?: boolean
}

export interface ContextEntry {
  contextId: string
  /**
   * El id que el Engine acuñó para este contexto. Los dos lados acuñan el
   * suyo, así que el host recuerda el ajeno para rechazar una solicitud que
   * traiga otro: un `context_id` de otra sesión no alcanza esta vista (§5.3).
   */
  engineContextId: string | null
  /**
   * Generación del contexto según el Engine. No retrocede: una solicitud de
   * una generación anterior describe un contexto que ya no existe.
   */
  generation: number
  sessionId: string
  partition: string
  container: View
  targets: Map<string, TargetEntry>
  /** Orden de creación, para elegir superviviente al cerrar una pestaña. */
  order: string[]
  /**
   * La pestaña que se ve y sobre la que opera una solicitud sin `target_id`.
   *
   * Antes no existía: todas las vistas se apilaban en el mismo rectángulo y la
   * operación por defecto iba a la primera creada, que no tiene por qué ser la
   * que el usuario está mirando. Eso hace que «el Engine opera exactamente la
   * página visible» deje de ser cierto en cuanto hay dos pestañas.
   */
  activeTargetId: string | null
  control: ControlOwner
  /** Superposición nativa que bloquea al usuario mientras muta el agente. */
  barrier: WebContentsView | null
  /**
   * Qué hace esta partición con una descarga. `directory` nulo es el estado de
   * reposo: se cancelan, para que ninguna página abra el diálogo de guardado
   * del sistema por su cuenta.
   */
  downloads: { directory: string | null; handle: (item: DownloadItem) => void; dispose: () => void } | null
  geometry: ResolvedLayout | null
  /** Qué target se presentó a tamaño real la última vez (`null`: ninguno). */
  presentedTarget?: string | null
  /**
   * Ancho de página que pidió el agente (plan 0.4.0 #44b), o `null` para
   * ajustarla al panel. Con el panel abierto lo aplica el renderer (el slot
   * mide ese ancho y se recorre en horizontal); sin panel, `applyGeometry`.
   */
  viewportWidth?: number | null
  /** El cursor del agente, una vista aparte encima de la página (plan 0.4.0 #46). */
  cursor?: { raise(): void; hide(): void; dispose(): void } | null
  /**
   * Lo guarda este equipo para una conversación que su Engine no tiene: las
   * bandejas de Presencia cuando vive en otro entorno (plan 0.4.6 §11.2). Ni
   * el Engine ni su broker saben de él, no hay agente que lo use aquí y manda
   * siempre el usuario.
   */
  hostOnly?: boolean
  /**
   * La conversación de otro entorno que también lo ve (Presencia en un
   * servidor), cuando es de su uso directo de aquí (`keptContext.ts`). El
   * contexto es de `sessionId` y su Engine; esta es otra llave para
   * encontrarlo.
   */
  keptFor?: string
}

export interface RegistryDeps {
  window: BaseWindow
  /** Se avisa al broker de pérdidas de control y crashes (§5.2). */
  onEvent: (event: { kind: string; contextId: string; targetId?: string; detail?: unknown }) => void
  /**
   * Entrada que llega a una página: el dueño puede estar usándola (plan
   * 0.4.0 #46). Quien escucha separa la suya de la que despacha el agente.
   */
  onInput?: (context: ContextEntry, entry: TargetEntry, kind: OwnerInputKind) => boolean | void
  /**
   * Cambió algo que enseña la barra sin que nadie lo pidiera: la página
   * empezó o terminó de cargar, cambió de título o de dirección (un enlace),
   * se abrió una pestaña desde la página o una se cerró sola.
   */
  onTargetsChanged?: (context: ContextEntry) => void
  /**
   * Una tecla en la página: `true` si era un atajo del navegador y ya se
   * atendió (entonces no llega a la página). Con el foco en la página, la
   * barra del renderer no se entera de las teclas.
   */
  onShortcut?: (context: ContextEntry, entry: TargetEntry, input: Input) => boolean
  /**
   * Con `keepPainting`, una página navegó o hay páginas que quizá nacieron con
   * la ventana oculta: necesitan un primer cuadro (`hiddenWake.ts`).
   */
  onPageNeedsFrame?: () => void
  /** El perfil de una sesión; sin esto, el compartido de los chats. */
  partitionFor?: (sessionId: string) => string
  /**
   * La conversación de Presencia en otro entorno para la que corre esta de uso
   * directo de aquí, o `null`. Su navegador es el que este equipo le guarda.
   */
  keptBrowserFor?: (sessionId: string) => string | null
}

/**
 * Nombre libre dentro del directorio.
 *
 * Dos descargas del mismo fichero no se pisan: la segunda es un fichero nuevo,
 * no una versión del primero, y sobrescribir perdería el anterior sin decirlo.
 */
function uniqueName(directory: string, name: string): string {
  if (!existsSync(resolve(directory, name)) && !existsSync(resolve(directory, `${name}.part`))) {
    return name
  }
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''
  for (let n = 1; n < 1000; n += 1) {
    const candidate = `${stem} (${n})${extension}`
    if (
      !existsSync(resolve(directory, candidate)) &&
      !existsSync(resolve(directory, `${candidate}.part`))
    ) {
      return candidate
    }
  }
  // Mil colisiones es un directorio que ya no describe nada; se desempata con
  // algo que no puede chocar en vez de sobrescribir.
  return `${stem}-${randomUUID()}${extension}`
}

export class BrowserRegistry {
  private readonly contexts = new Map<string, ContextEntry>()
  /** Un contexto por sesión: el §6.2 no contempla dos para la misma. */
  private readonly bySession = new Map<string, string>()
  private readonly pendingChanges = new Map<string, ReturnType<typeof setTimeout>>()
  /** Quita el único oyente de descargas del perfil (`routeDownloads`). */
  private stopDownloadRouting: (() => void) | null = null
  /** Las páginas siguen pintando con la ventana oculta (`keepPainting`). */
  private painting = false
  /** Perfiles que ya se presentan como Chrome (`presentAsChrome`). */
  private readonly plainAgents = new Set<string>()

  constructor(private readonly deps: RegistryDeps) {}

  /**
   * El perfil se presenta a los sitios como el Chrome que es, antes de su
   * primera página (ver `plainChromeUserAgent`): con el agente de Electron,
   * WhatsApp Web no abre y una bandeja de Presencia no se puede ni iniciar.
   */
  private presentAsChrome(partition: string): void {
    if (this.plainAgents.has(partition)) return
    this.plainAgents.add(partition)
    const profile = electronSession.fromPartition(partition)
    profile.setUserAgent(plainChromeUserAgent(profile.getUserAgent()))
  }

  /**
   * Con la ventana oculta, las páginas siguen pintando y recibiendo clics
   * (plan «Entornos», E3, R10): cuando este equipo se usa desde fuera, el
   * navegador tiene que funcionar aunque nadie lo vea aquí. Sin el freno de
   * fondo, Electron no da la página por oculta al esconder la ventana: sigue
   * componiéndose, y los clics y las capturas llegan. No la muestra en
   * pantalla; solo cuesta lo que cuesta una página abierta.
   */
  keepPainting(on: boolean): void {
    if (this.painting === on) return
    this.painting = on
    let pages = 0
    for (const context of this.contexts.values()) {
      for (const entry of context.targets.values()) {
        this.applyPainting(entry)
        pages++
      }
    }
    if (on && pages > 0) this.deps.onPageNeedsFrame?.()
  }

  private applyPainting(entry: TargetEntry): void {
    const contents = entry.view.webContents
    if (contents.isDestroyed() || Boolean(entry.painting) === this.painting) return
    contents.setBackgroundThrottling(!(this.painting || entry.watched))
    entry.painting = this.painting
  }

  /**
   * Una página que Presencia vigila (plan 0.4.6 §11.2): sin freno de fondo
   * mientras viva, haga lo que haga `keepPainting`.
   */
  watchPage(entry: TargetEntry): void {
    const contents = entry.view.webContents
    if (contents.isDestroyed() || entry.watched) return
    entry.watched = true
    contents.setBackgroundThrottling(false)
  }

  /** Crea el contexto de una sesión, o devuelve el que ya tenga. */
  ensureContext(sessionId: string, profile?: string): ContextEntry {
    const known = this.bySession.get(sessionId)
    if (known) {
      const existing = this.contexts.get(known)
      if (existing) return existing
    }
    // El uso directo de una Presencia que vive en otro entorno: el navegador
    // que este equipo le guarda (con sus bandejas) es el suyo.
    const kept = keptToAdopt(this.deps.keptBrowserFor?.(sessionId) ?? null, (id) => this.contextForSession(id))
    if (kept) {
      adoptKept(kept, sessionId)
      this.bySession.set(sessionId, kept.contextId)
      // Como cualquier contexto nuevo de un Engine: el agente hasta que el
      // dueño lo use (#46).
      this.setControl(kept, 'agent')
      return kept
    }

    const contextId = randomUUID()
    const partition = profile ?? this.deps.partitionFor?.(sessionId) ?? BROWSER_PARTITION
    this.presentAsChrome(partition)
    const container = new View()
    // En el suelo, no a cero: ver `LAYOUT_FLOOR`. Un contexto que se usa antes
    // de que el usuario abra el panel tiene que maquetar igual.
    container.setBounds({ ...LAYOUT_FLOOR })
    this.deps.window.contentView.addChildView(container)

    const entry: ContextEntry = {
      contextId,
      engineContextId: null,
      generation: 0,
      sessionId,
      partition,
      container,
      targets: new Map(),
      order: [],
      activeTargetId: null,
      control: 'agent',
      barrier: null,
      downloads: null,
      geometry: null,
    }
    this.contexts.set(contextId, entry)
    this.bySession.set(sessionId, contextId)
    this.hardenPartition(entry)
    // Descargas cerradas mientras nadie las pida con un destino.
    this.installDownloadHandler(entry, null)
    // El contexto nace **sin** barrera aunque el control sea del agente.
    //
    // La prueba vertical midió que, en la ventana de la aplicación, una
    // superposición nativa bloquea también el input que el broker despacha por
    // CDP: con la barrera puesta el click del agente no llega, y sin ella sí.
    // Montarla por defecto dejaba al agente sin manos. La medición aislada de
    // la sonda decía lo contrario, y esa discrepancia está sin resolver
    // (`docs/architecture/browser-native.md`), así que mientras tanto la
    // barrera es explícita y no un estado de reposo.
    return entry
  }

  /**
   * El contexto que este equipo guarda para una conversación de otro entorno
   * (`hostOnly`), en `profile`. Uno que ya tuviera en otro perfil se rehace.
   */
  ensureHostContext(sessionId: string, profile: string, directSessionId: string | null = null): ContextEntry {
    const existing = this.contextForSession(sessionId)
    // Ya lo adoptó su uso directo de aquí: es ese.
    if (existing && existing.keptFor === sessionId) return existing
    if (!existing) {
      // Su uso directo de aquí ya tiene navegador en su perfil: ese es el suyo.
      const direct = directToShare(directSessionId, profile, (id) => this.contextForSession(id))
      if (direct) {
        direct.keptFor = sessionId
        this.bySession.set(sessionId, direct.contextId)
        return direct
      }
    }
    if (existing && existing.partition !== profile) this.disposeContext(existing.contextId)
    const context = this.ensureContext(sessionId, profile)
    context.hostOnly = true
    if (context.control !== 'user') this.setControl(context, 'user')
    return context
  }

  /**
   * La conversación de otro entorno deja de ver el contexto de su uso directo
   * (ella se fue de allí). El contexto sigue siendo de esa conversación.
   */
  releaseKept(context: ContextEntry): void {
    if (!context.keptFor) return
    if (this.bySession.get(context.keptFor) === context.contextId) this.bySession.delete(context.keptFor)
    context.keptFor = undefined
  }

  context(contextId: string): ContextEntry | undefined {
    return this.contexts.get(contextId)
  }

  /** El contexto de una sesión, sin crearlo si no existe. */
  contextForSession(sessionId: string): ContextEntry | undefined {
    const contextId = this.bySession.get(sessionId)
    return contextId ? this.contexts.get(contextId) : undefined
  }

  /**
   * Resuelve un target dentro de **su** contexto.
   *
   * Un `target_id` válido de otra sesión es inválido para esta (§5.3), y aquí
   * es que ni siquiera se encuentra: el mapa es por contexto.
   */
  target(contextId: string, targetId: string | null): TargetEntry | undefined {
    const context = this.contexts.get(contextId)
    if (!context) return undefined
    if (targetId === null) {
      // La pestaña **activa**, no la primera creada. Usar la primera hacía que
      // una operación sin target fuera a una página que el usuario ya no está
      // viendo, mientras la captura y el click describían páginas distintas.
      const active = context.activeTargetId
      return active ? context.targets.get(active) : undefined
    }
    return context.targets.get(targetId)
  }

  /**
   * Elige la pestaña visible del contexto.
   *
   * Sólo una se muestra: el contenedor recorta un rectángulo y dos vistas
   * superpuestas ahí compiten por el mismo espacio y por el input.
   */
  setActiveTarget(context: ContextEntry, targetId: string): boolean {
    if (!context.targets.has(targetId)) return false
    context.activeTargetId = targetId
    this.applyGeometry(context)
    return true
  }

  /**
   * Crea una página en el contexto. La vista nace oculta hasta tener slot.
   *
   * `webContents`: la que Electron ya creó para una ventana que pidió la
   * página (`window.open`, `target=_blank`); se adopta para no perder
   * `window.opener`. `background`: la pestaña nueva no pasa a ser la visible.
   */
  createTarget(context: ContextEntry, options: { webContents?: WebContents; background?: boolean } = {}): TargetEntry {
    const view = new WebContentsView({
      // Una `webContents` adoptada ya trae sus preferencias: las hereda de la
      // pestaña que la abrió, que se creó con estas mismas.
      ...(options.webContents ? { webContents: options.webContents } : {}),
      webPreferences: {
        partition: context.partition,
        // §9: cada vista remota va con sandbox, aislamiento, sin Node y sin
        // preload privilegiado. No hay puente que exponer.
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
      },
    })

    const targetId = randomUUID()
    const entry: TargetEntry = {
      targetId,
      view,
      dispose: [],
      console: { items: [], bytes: 0 },
      network: { items: [], bytes: 0 },
      loading: false,
      ownerUsedAt: 0,
      debugListenerInstalled: false,
      debugEnabled: false,
      debugReady: null,
    }
    const contents = view.webContents
    this.applyPainting(entry)

    // Una ventana que pide la página es una pestaña más de este contexto,
    // nunca una ventana suelta (`tabs.ts`). Hereda el contexto, no
    // privilegios (§6.3): la crea `createTarget` con las mismas preferencias.
    contents.setWindowOpenHandler((details) => {
      // Al frente solo si fue el dueño; con tope de pestañas (`tabs.ts`).
      const decision = openedTabPlacement({
        decision: windowOpenDecision(details),
        ownerControls: context.control === 'user',
        ownerUsedAt: entry.ownerUsedAt,
        now: Date.now(),
        openTabs: context.targets.size,
      })
      if (decision === 'deny') return { action: 'deny' }
      return {
        action: 'allow',
        createWindow: (created) => {
          const opened = this.createTarget(context, {
            webContents: (created as { webContents?: WebContents }).webContents,
            background: decision === 'background',
          })
          this.changed(context)
          return opened.view.webContents
        },
      }
    })

    // Lo que enseña la barra sin que nadie lo pida: si carga, su título y su
    // dirección cuando la cambia un enlace de la propia página.
    const onStartLoading = () => {
      entry.loading = true
      this.changed(context)
    }
    const onStopLoading = () => {
      entry.loading = false
      this.changed(context)
    }
    const onPageChanged = () => this.changed(context)
    // Una navegación puede estrenar proceso: con la ventana oculta, esa página
    // necesita su primer cuadro para recibir clics y capturas (R10).
    const onNavigated = () => {
      this.changed(context)
      if (this.painting) this.deps.onPageNeedsFrame?.()
    }
    contents.on('did-start-loading', onStartLoading)
    contents.on('did-stop-loading', onStopLoading)
    contents.on('page-title-updated', onPageChanged)
    contents.on('did-navigate', onNavigated)
    contents.on('did-navigate-in-page', onPageChanged)
    // Una ventana emergente que se cierra sola (`window.close()` al terminar
    // un inicio de sesión) deja de existir sin pasar por `closeTarget`.
    const onDestroyed = () => {
      if (this.closeTarget(context, targetId)) this.changed(context)
    }
    contents.once('destroyed', onDestroyed)

    // El esquema interno de Rinari y el renderer de confianza no son destinos
    // navegables para contenido remoto (§9).
    const guardNavigation = (event: { preventDefault(): void }, url: string) => {
      if (!isNavigableUrl(url)) event.preventDefault()
    }
    contents.on('will-navigate', guardNavigation)
    contents.on('will-redirect', guardNavigation)

    // Permisos: deny por defecto (§9). Una UX propia los concederá, no la
    // petición de una página.
    contents.session.setPermissionRequestHandler((_c, _p, callback) => callback(false))
    contents.session.setPermissionCheckHandler(() => false)

    // Pérdida de control: la sonda midió que en 44.4.1 abrir DevTools no
    // desengancha el debugger, pero el evento sigue siendo la señal correcta y
    // la versión puede cambiarlo. Se observa y se informa (§3 [E5]).
    const onDetach = (_event: unknown, reason: string) => {
      entry.debugEnabled = false
      this.deps.onEvent({ kind: 'detached', contextId: context.contextId, targetId, detail: reason })
    }
    contents.debugger.on('detach', onDetach)
    const onCrash = (_event: unknown, details: unknown) => {
      this.deps.onEvent({ kind: 'crashed', contextId: context.contextId, targetId, detail: details })
    }
    contents.on('render-process-gone', onCrash)

    // El dueño toma el navegador con solo usarlo (#46): se escucha sin
    // interceptar nada. Cortar aquí la entrada cortaría también la del agente,
    // que la sonda midió que pasa por el mismo camino.
    const onKey = (event: { preventDefault(): void }, input: Input) => {
      if (this.deps.onInput?.(context, entry, input.type === 'keyDown' || input.type === 'rawKeyDown' ? 'keyDown' : 'other') === true) {
        entry.ownerUsedAt = Date.now()
      }
      if (this.deps.onShortcut?.(context, entry, input)) event.preventDefault()
    }
    const onMouse = (_event: unknown, mouse: { type: OwnerInputKind }) => {
      if (this.deps.onInput?.(context, entry, mouse.type) === true) entry.ownerUsedAt = Date.now()
    }
    // Al irse el foco de la página puede soltarse un campo a medio rellenar.
    const onBlur = () => this.deps.onInput?.(context, entry, 'blur')
    contents.on('before-input-event', onKey)
    contents.on('before-mouse-event', onMouse)
    contents.on('blur', onBlur)

    entry.dispose.push(() => {
      contents.off('before-input-event', onKey)
      contents.off('before-mouse-event', onMouse)
      contents.off('blur', onBlur)
      contents.debugger.off('detach', onDetach)
      contents.off('render-process-gone', onCrash)
      contents.off('will-navigate', guardNavigation)
      contents.off('will-redirect', guardNavigation)
      contents.off('did-start-loading', onStartLoading)
      contents.off('did-stop-loading', onStopLoading)
      contents.off('page-title-updated', onPageChanged)
      contents.off('did-navigate', onPageChanged)
      contents.off('did-navigate-in-page', onPageChanged)
      contents.off('destroyed', onDestroyed)
    })

    context.targets.set(targetId, entry)
    // Junto a la que la abrió, como en un navegador; las demás, al final.
    const opener = context.activeTargetId ? context.order.indexOf(context.activeTargetId) : -1
    if (options.webContents && opener >= 0) context.order.splice(opener + 1, 0, targetId)
    else context.order.push(targetId)
    context.container.addChildView(view)
    // El tamaño se lo da `applyGeometry`, que ahora también atiende al contexto
    // sin slot. Darlo aquí no bastaba: la vista tenía bounds, pero el
    // contenedor estaba a 0×0 y la recortaba a nada, así que no se componía y
    // la página se quedaba sin viewport igual.
    // Una pestaña nueva pasa a ser la visible, como en cualquier navegador,
    // salvo la que se pidió en segundo plano (Ctrl+clic).
    if (!options.background || !context.activeTargetId) context.activeTargetId = targetId
    // La barrera vuelve arriba: el orden de hijos decide quién recibe el
    // click, así que una página creada después se pondría delante de ella.
    this.raiseBarrier(context)
    this.applyGeometry(context)
    return entry
  }

  /**
   * Adjunta el debugger y habilita observación antes de navegar.
   *
   * El listener se instala una sola vez por target. Un detach sólo obliga a
   * repetir attach + enable; no añade otro listener que duplicaría eventos.
   */
  attach(entry: TargetEntry): Promise<void> {
    const debug = entry.view.webContents.debugger
    if (!entry.debugListenerInstalled) {
      const onMessage = (_event: unknown, method: string, params: Record<string, unknown>) => {
        const observed = sanitizeObserved(method, params)
        if (!observed) return
        const bucket = CONSOLE_METHODS.has(method) ? entry.console : entry.network
        pushObserved(bucket, observed)
      }
      debug.on('message', onMessage)
      entry.dispose.push(() => debug.off('message', onMessage))
      entry.debugListenerInstalled = true
    }
    if (debug.isAttached() && entry.debugEnabled && entry.debugReady === null) {
      return Promise.resolve()
    }
    if (entry.debugReady) return entry.debugReady

    const pending = (async () => {
      if (!debug.isAttached()) debug.attach('1.3')
      await Promise.all([
        debug.sendCommand('Runtime.enable', {}),
        debug.sendCommand('Network.enable', {}),
      ])
      entry.debugEnabled = true
    })()
    entry.debugReady = pending
    void pending.then(
      () => {
        if (entry.debugReady === pending) entry.debugReady = null
      },
      () => {
        entry.debugEnabled = false
        if (entry.debugReady === pending) entry.debugReady = null
      },
    )
    return pending
  }

  /**
   * Vacía y devuelve lo observado de una clase.
   *
   * Drenar en vez de copiar: cada consulta ve lo nuevo desde la anterior, que
   * es el contrato del backend externo.
   */
  drainObserved(entry: TargetEntry, kind: 'console' | 'network', limit: number): unknown[] {
    const bucket = entry[kind]
    const taken = bucket.items.splice(0, Math.max(0, limit))
    bucket.bytes = bucket.items.reduce((total, item) => total + observedBytes(item), 0)
    return taken
  }

  /**
   * Cookies de **esta** partición (§6.3).
   *
   * Por la API de `session` y no por CDP: las cookies pertenecen a la
   * partición, no a una página, y `Network.getCookies` sobre un debugger
   * page-level no es la misma pregunta. La partición es el perfil único del
   * navegador (`BROWSER_PARTITION`), así que son las de todas las sesiones:
   * las sesiones iniciadas se comparten por decisión del dueño.
   *
   * El valor **no sale de aquí**. El contrato de la herramienta ya lo redacta,
   * pero mandarlo por el broker sería pasear una credencial sin necesidad.
   */
  async cookies(context: ContextEntry): Promise<Array<Record<string, unknown>>> {
    const jar = electronSession.fromPartition(context.partition).cookies
    const cookies = await jar.get({})
    return cookies.map((cookie) => ({
      name: cookie.name,
      domain: cookie.domain,
      path: cookie.path,
      httpOnly: Boolean(cookie.httpOnly),
      secure: Boolean(cookie.secure),
    }))
  }

  /**
   * Acepta descargas de esta partición y las deja en `directory` (§6.3).
   *
   * Por la API de `session` y no por `Browser.setDownloadBehavior`: la sonda
   * midió que el dominio `Browser` responde desde una sesión page-level y que
   * su ámbito **cruza particiones**, así que reenviarlo daría a una página
   * mando sobre las descargas de las demás sesiones. Esto sólo alcanza a la
   * partición de este contexto.
   *
   * El fichero se escribe con sufijo `.part` y se renombra al terminar. El
   * Engine vigila el directorio para saber cuándo hay algo nuevo, y sin eso
   * recogería un fichero a medio bajar y calcularía su sha256 sobre bytes
   * incompletos.
   */
  beginDownload(context: ContextEntry, directory: string): { directory: string } {
    if (!isAbsolute(directory)) {
      throw new Error('the download directory has to be an absolute path')
    }
    const target = resolve(directory)
    mkdirSync(target, { recursive: true })
    this.installDownloadHandler(context, target)
    return { directory: target }
  }

  /**
   * Qué hace esta partición con una descarga.
   *
   * Con `directory`, se guarda ahí. Sin él, **se cancela**: es el estado de
   * reposo, y no por prudencia abstracta. Sin ningún manejador, Electron abre
   * el diálogo de guardado del sistema, así que la primera página que el
   * agente visite con una descarga automática le plantaría al usuario un
   * cuadro modal que no pidió, sobre una ruta que nadie acotó. El §9 pide deny
   * por defecto y aquí eso además evita una UI sorpresa.
   */
  private installDownloadHandler(context: ContextEntry, directory: string | null): void {
    // Un solo manejador por contexto: reenganchar sustituye, porque dos
    // guardarían dos veces. Quien lo llama es `routeDownloads`.
    context.downloads?.dispose()
    this.routeDownloads()

    const handle = (item: DownloadItem) => {
      if (directory === null) {
        item.cancel()
        this.deps.onEvent({
          kind: 'download-blocked',
          contextId: context.contextId,
          detail: { suggested: item.getFilename() },
        })
        return
      }
      const target = directory
      // El nombre lo propone la página. Se sanea y se comprueba **después**
      // de resolver: un nombre que pase el filtro pero acabe fuera del
      // directorio no se escribe, se cancela.
      const name = uniqueName(target, safeDownloadName(item.getFilename()))
      const finalPath = resolve(target, name)
      if (!finalPath.startsWith(target + sep)) {
        item.cancel()
        this.deps.onEvent({
          kind: 'download-rejected',
          contextId: context.contextId,
          detail: { suggested: item.getFilename() },
        })
        return
      }
      const partPath = `${finalPath}.part`
      item.setSavePath(partPath)
      item.once('done', (_doneEvent: unknown, state: string) => {
        if (state !== 'completed') {
          rmSync(partPath, { force: true })
          return
        }
        try {
          renameSync(partPath, finalPath)
        } catch {
          // Si no se puede renombrar, el `.part` se queda y el Engine no lo
          // recoge: mejor que publicar un fichero cuyo nombre no controlamos.
        }
      })
    }

    context.downloads = {
      directory,
      handle,
      dispose: () => {
        context.downloads = null
      },
    }
  }

  /**
   * Un solo oyente de descargas para el perfil, que es uno para todas las
   * sesiones: cada descarga va al contexto de la pestaña que la pidió, o una
   * de la sesión A acabaría en el directorio que pidió la B. La que no es de
   * ninguna pestaña viva (se cerró al empezar, la pidió un service worker) se
   * cancela: sin nadie que la atienda, Electron abriría el diálogo de
   * guardado del sistema (revisión del #120).
   */
  private routeDownloads(): void {
    if (this.stopDownloadRouting) return
    // También el de Presencia: sin oyente, una descarga allí abriría el
    // diálogo de guardado del sistema.
    const profiles = [BROWSER_PARTITION, PRESENCE_PARTITION].map((name) => electronSession.fromPartition(name))
    const onWillDownload = (_event: unknown, item: DownloadItem, contents: WebContents) => {
      const owner = [...this.contexts.values()].find((context) => this.owns(context, contents))
      if (owner?.downloads) {
        owner.downloads.handle(item)
        return
      }
      item.cancel()
      if (owner) {
        this.deps.onEvent({ kind: 'download-blocked', contextId: owner.contextId, detail: { suggested: item.getFilename() } })
      }
    }
    for (const profile of profiles) profile.on('will-download', onWillDownload)
    this.stopDownloadRouting = () => {
      for (const profile of profiles) profile.off('will-download', onWillDownload)
      this.stopDownloadRouting = null
    }
  }

  async setCookie(
    context: ContextEntry,
    input: { name: string; value: string; url?: string },
  ): Promise<void> {
    // `cookies.set` exige una URL; CDP la infería de la página. Se toma la de
    // la pestaña activa para conservar ese comportamiento.
    const active = this.target(context.contextId, null)
    const url = input.url || active?.view.webContents.getURL() || ''
    if (!isNavigableUrl(url)) {
      throw new Error('setting a cookie needs an http(s) url or a page to take it from')
    }
    await electronSession
      .fromPartition(context.partition)
      .cookies.set({ url, name: input.name, value: input.value })
  }

  closeTarget(context: ContextEntry, targetId: string): boolean {
    const entry = context.targets.get(targetId)
    if (!entry) return false
    const wasActive = context.activeTargetId === targetId
    // El superviviente se elige **antes** de borrar, para poder tomar el
    // vecino en el orden y no siempre el primero.
    const index = context.order.indexOf(targetId)
    this.disposeTarget(context, entry)
    context.targets.delete(targetId)
    context.order = context.order.filter((id) => id !== targetId)
    if (wasActive) {
      context.activeTargetId = context.order[Math.min(index, context.order.length - 1)] ?? null
      this.applyGeometry(context)
    }
    return true
  }

  /**
   * ¿Se está componiendo este contexto?
   *
   * Lo pregunta la captura antes de pedirla. No es una comprobación de cortesía:
   * con el contenedor a cero, `capturePage` sobre una vista con el debugger
   * enganchado **bloquea el proceso principal** —medido: ni los temporizadores
   * de main vuelven a correr—, así que un plazo en JavaScript no salvaría nada
   * porque no llegaría a dispararse. La única salida es no llamarla.
   *
   * Con `LAYOUT_FLOOR` esto siempre es cierto; queda como cierre por si alguien
   * vuelve a bajar el contenedor a cero.
   */
  isComposited(context: ContextEntry): boolean {
    const bounds = context.container.getBounds()
    return bounds.width > 0 && bounds.height > 0
  }

  /** El ancho de página del agente (#44b); se aplica ya si no hay panel. */
  setViewportWidth(context: ContextEntry, width: number | null): void {
    context.viewportWidth = width
    this.applyGeometry(context)
  }

  /** Geometría del slot (§8.1): main coloca, React sólo reserva el espacio. */
  setGeometry(context: ContextEntry, layout: ResolvedLayout): void {
    context.geometry = layout
    this.applyGeometry(context)
  }

  /**
   * Retira la presentación sin cerrar nada (§8.3).
   *
   * Hacía falta y no existía. Soltar el lease del slot sólo hace que main deje
   * de admitir geometría; el contenedor seguía compuesto sobre la ventana con
   * sus últimos bounds, así que cerrar el panel o cambiar a Archivos dejaba la
   * vista nativa encima de lo que el renderer pintara —tapándolo y quedándose
   * además con el input de ese rectángulo, porque una vista nativa no la tapa
   * ningún `z-index`—.
   *
   * El tamaño lógico se conserva y sólo se marca no presentado: el §8.3 pide
   * que ocultar no cambie la página, y reescribir los bounds le cambiaría el
   * viewport al documento. El contenedor baja al suelo de `LAYOUT_FLOOR` en vez
   * de esconderse, porque una vista que deja de componerse del todo se lleva la
   * maquetación por delante y con ella la captura.
   */
  hidePresentation(context: ContextEntry): void {
    if (!context.geometry || !context.geometry.visible) return
    context.geometry = { ...context.geometry, visible: false }
    this.applyGeometry(context)
  }

  private applyGeometry(context: ContextEntry): void {
    const geometry = context.geometry
    // Se aplica también sin geometría: antes esto volvía sin hacer nada, así
    // que un contexto que nadie había presentado dejaba sus vistas sin bounds
    // y la página sin viewport.
    // La página se ve en vivo mande quien mande (plan 0.4.0 #46). Antes, con
    // el agente al mando, bajaba al suelo 1×1 y la UI enseñaba una captura
    // cada ~1 s: se veía a saltos, y codificar esas capturas en el proceso
    // principal trababa la ventana entera. Ahora el dueño la toma con solo
    // usarla, y main lo detecta (`onInput`).
    const presented = geometry !== null && geometry.visible
    const container = presented ? geometry.container : LAYOUT_FLOOR
    // El tamaño lógico se conserva escondido: el §8.3 pide que ocultar el panel
    // no le cambie el viewport al documento, y reescribirlo lo cambiaría.
    const page = geometry
      ? geometry.page
      : { x: 0, y: 0, ...DEFAULT_LOGICAL_SIZE, width: context.viewportWidth ?? DEFAULT_LOGICAL_SIZE.width }
    context.container.setBounds({ ...container })
    // Las esquinas del hueco (ronda 1434, D): el CSS no recorta una vista
    // nativa, así que el contenedor se redondea igual que su tarjeta.
    const radius = presented ? geometry.cornerRadius ?? 0 : 0
    if (typeof context.container.setBorderRadius === 'function') context.container.setBorderRadius(radius)
    // Nunca `setVisible(false)`: una vista que no se compone no maqueta, y en
    // el suelo ya no ocupa nada que se vea.
    context.container.setVisible(true)

    // La página va **desplazada** dentro del contenedor, que es quien recorta:
    // `page.x` es negativo cuando el scroll recortó por la izquierda, y el
    // tamaño sigue siendo el lógico para que el viewport no se entere (§8.2).
    // En DIP: la sonda midió que `setBounds` no lleva `devicePixelRatio`.
    //
    // Sólo la activa se muestra. Las demás siguen vivas —su página conserva
    // DOM, historial y almacenamiento— pero ocultas: apiladas en el mismo
    // rectángulo competirían por el espacio y por el input.
    for (const targetId of context.order) {
      const entry = context.targets.get(targetId)
      if (!entry) continue
      const active = targetId === context.activeTargetId
      entry.view.setVisible(active)
      if (active) {
        entry.view.setBounds({ ...page })
        // La página también, cuando llena el contenedor (sin desplazamiento): así queda redonda aunque el contenedor no recorte a sus hijas.
        if (typeof entry.view.setBorderRadius === 'function') entry.view.setBorderRadius(page.x === 0 && page.y === 0 ? radius : 0)
      }
    }
    // Al pasar del suelo 1×1 a tamaño real (fin de turno, «tomar el control»)
    // la página no cambia de tamaño —el viewport lógico se conserva—, así que
    // Chromium no produce un cuadro nuevo y el contenedor enseñaba el último
    // que tenía: uno de 1×1, o sea negro, hasta que la página se repintaba
    // por su cuenta. Se pide el repintado al presentarla.
    const shown = presented ? context.activeTargetId : null
    if (shown && shown !== context.presentedTarget) {
      const entry = context.targets.get(shown)
      if (entry && !entry.view.webContents.isDestroyed()) entry.view.webContents.invalidate()
    }
    context.presentedTarget = shown
    if (context.barrier) {
      context.barrier.setBounds({ x: 0, y: 0, width: container.width, height: container.height })
    }
  }

  /**
   * Arbitraje del §7. La barrera es una vista nativa por encima, no
   * `pointer-events` ni intercepción de eventos: la sonda midió que
   * `before-input-event`, `before-mouse-event` e `Input.setIgnoreInputEvents`
   * bloquean también el input que el broker despacha por CDP, así que
   * cerrarlos dejaría al agente sin manos.
   */
  setControl(context: ContextEntry, owner: ControlOwner, barrier = false): void {
    context.control = owner
    // La barrera es explícita: sólo se monta cuando quien llama la pide, y hoy
    // eso es la prueba de overlays. Ver `ensureContext` para por qué no es el
    // estado de reposo del control del agente.
    if (owner === 'agent' && barrier) {
      if (!context.barrier) {
        const barrier = new WebContentsView({
          webPreferences: {
            partition: BARRIER_PARTITION,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        })
        // Página vacía y propia: no carga nada remoto y sólo existe para
        // recibir el click que no debe llegar a la página del agente.
        void barrier.webContents.loadURL('data:text/html,<body style="background:transparent">')
        context.barrier = barrier
        context.container.addChildView(barrier)
        this.applyGeometry(context)
      }
      return
    }
    // El usuario toma el control: se retira la barrera.
    if (context.barrier) {
      context.container.removeChildView(context.barrier)
      context.barrier.webContents.close()
      context.barrier = null
    }
    this.applyGeometry(context)
  }

  /** Devuelve el cursor del agente y la barrera al frente del contenedor. */
  private raiseBarrier(context: ContextEntry): void {
    context.cursor?.raise()
    const barrier = context.barrier
    if (!barrier) return
    context.container.removeChildView(barrier)
    context.container.addChildView(barrier)
  }

  disposeContext(contextId: string): void {
    const context = this.contexts.get(contextId)
    if (!context) return
    for (const entry of context.targets.values()) this.disposeTarget(context, entry)
    context.targets.clear()
    context.order = []
    context.cursor?.dispose()
    context.cursor = null
    if (context.barrier) {
      if (!context.barrier.webContents.isDestroyed()) context.barrier.webContents.close()
      context.barrier = null
    }
    // El oyente de descargas vive en la partición, no en la vista: quitar las
    // vistas no lo suelta.
    context.downloads?.dispose()
    // Al salir, `disposeAll` corre en `closed`: la ventana ya está destruida y
    // tocar su contentView lanza «Object has been destroyed» (salir desde la
    // bandeja lo mostraba como error del proceso principal).
    if (!this.deps.window.isDestroyed()) this.deps.window.contentView.removeChildView(context.container)
    const pending = this.pendingChanges.get(contextId)
    if (pending) clearTimeout(pending)
    this.pendingChanges.delete(contextId)
    this.contexts.delete(contextId)
    // Con todas sus llaves: la de su conversación y la de otro entorno que lo veía.
    for (const [key, id] of [...this.bySession]) if (id === contextId) this.bySession.delete(key)
  }

  /**
   * Borra el perfil del navegador de las conversaciones: sesiones iniciadas,
   * cookies, almacenamiento y caché de todas. Sus pestañas abiertas siguen
   * ahí; se recargan para que enseñen la página ya sin sesión. El perfil de
   * Presencia (sus bandejas) es otro y no se toca: ni se borra ni se recargan
   * sus pestañas.
   */
  async clearProfile(): Promise<void> {
    const profile = electronSession.fromPartition(BROWSER_PARTITION)
    await profile.clearStorageData()
    await profile.clearCache()
    await profile.clearAuthCache()
    for (const context of this.contexts.values()) {
      if (context.partition !== BROWSER_PARTITION) continue
      for (const entry of context.targets.values()) {
        const contents = entry.view.webContents
        if (contents.isDestroyed()) continue
        const url = contents.getURL()
        if (url && url !== 'about:blank' && isNavigableUrl(url)) contents.reload()
      }
    }
  }

  /** Estado de cada pestaña que solo conoce el host (carga e historial), para la barra. */
  targetStates(context: ContextEntry): Map<string, TargetState> {
    const states = new Map<string, TargetState>()
    for (const [targetId, entry] of context.targets) {
      const contents = entry.view.webContents
      if (contents.isDestroyed()) continue
      states.set(targetId, {
        loading: entry.loading,
        can_go_back: contents.navigationHistory.canGoBack(),
        can_go_forward: contents.navigationHistory.canGoForward(),
      })
    }
    return states
  }

  /** ¿Es esta `webContents` una pestaña de este contexto? */
  private owns(context: ContextEntry, contents: WebContents | undefined): boolean {
    if (!contents) return false
    for (const entry of context.targets.values()) {
      if (entry.view.webContents === contents) return true
    }
    return false
  }

  /** Avisa de un cambio de las pestañas, agrupando los que llegan seguidos. */
  private changed(context: ContextEntry): void {
    if (!this.deps.onTargetsChanged || this.pendingChanges.has(context.contextId)) return
    this.pendingChanges.set(
      context.contextId,
      setTimeout(() => {
        this.pendingChanges.delete(context.contextId)
        if (this.contexts.get(context.contextId) === context) this.deps.onTargetsChanged?.(context)
      }, CHANGE_COALESCE_MS),
    )
  }

  disposeAll(): void {
    for (const contextId of [...this.contexts.keys()]) this.disposeContext(contextId)
    this.stopDownloadRouting?.()
  }

  diagnostics(): {
    contexts: number
    targets: number
    liveWebContents: number
    attachedDebuggers: number
    debugMessageListeners: number
    downloadListeners: number
    barriers: number
    bufferedEvents: number
    bufferedBytes: number
  } {
    const targets = [...this.contexts.values()].flatMap((context) => [...context.targets.values()])
    return {
      contexts: this.contexts.size,
      targets: targets.length,
      liveWebContents: targets.filter((entry) => !entry.view.webContents.isDestroyed()).length,
      attachedDebuggers: targets.filter((entry) => entry.view.webContents.debugger.isAttached()).length,
      debugMessageListeners: targets.filter((entry) => entry.debugListenerInstalled).length,
      downloadListeners: [...this.contexts.values()].filter((context) => context.downloads !== null).length,
      barriers: [...this.contexts.values()].filter((context) => context.barrier !== null).length,
      bufferedEvents: targets.reduce(
        (sum, entry) => sum + entry.console.items.length + entry.network.items.length,
        0,
      ),
      bufferedBytes: targets.reduce(
        (sum, entry) => sum + entry.console.bytes + entry.network.bytes,
        0,
      ),
    }
  }

  /**
   * Olvida a qué instancia del Engine pertenecían los contextos vivos.
   *
   * Se llama cuando se pierde el Engine. El `engineContextId` es la
   * comprobación de que una solicitud trae el contexto que este host asoció a
   * esa sesión, y sirve mientras la instancia sea la misma. Tras un reinicio
   * deja de servir y pasa a estorbar: el Engine nuevo acuña su propio
   * `context_id`, no coincide con el recordado, y **la vista viva queda
   * inalcanzable para siempre** con `TARGET_NOT_FOUND`.
   *
   * No se cierra nada. La `WebContentsView`, su DOM, su historial, su
   * almacenamiento, los `target_id` del host y el slot siguen donde estaban:
   * lo único que se retira es la identidad de la instancia anterior, para que
   * la primera solicitud de la nueva vuelva a enlazar sobre la misma página.
   *
   * Sigue sin ser una puerta abierta: quién puede pedir algo lo deciden el
   * `binding_id` y el `engine_instance_id`, que se comprueban antes, y el
   * contexto lo resuelve la sesión, no el id que venga.
   */
  resetForEngineLoss(): { manualControlRevoked: boolean } {
    let manualControlRevoked = false
    for (const context of this.contexts.values()) {
      // El que este equipo guarda sin Engine no era de esa instancia.
      if (context.hostOnly) continue
      manualControlRevoked ||= context.control === 'user'
      // Un permiso manual pertenecía a la instancia que desapareció. La
      // nueva empieza en agent y no puede heredar una superficie remota aún
      // enfocada/presentada por la anterior.
      context.control = 'agent'
      context.engineContextId = null
      context.generation = 0
      this.applyGeometry(context)
    }
    return { manualControlRevoked }
  }

  /** Metadata pública de los targets de un contexto (§5.3). */
  describeTargets(
    context: ContextEntry,
  ): Array<{ target_id: string; url: string; title: string; active: boolean }> {
    return context.order.flatMap((targetId) => {
      const entry = context.targets.get(targetId)
      if (!entry || entry.view.webContents.isDestroyed()) return []
      return [
        {
          target_id: targetId,
          url: entry.view.webContents.getURL(),
          title: entry.view.webContents.getTitle(),
          // Cuál es la visible viaja con la lista: el Engine y la UI tienen
          // que coincidir en qué página describe una operación sin target.
          active: targetId === context.activeTargetId,
        },
      ]
    })
  }

  private disposeTarget(context: ContextEntry, entry: TargetEntry): void {
    for (const undo of entry.dispose) {
      try {
        undo()
      } catch {
        // Un listener que ya no está no impide cerrar el resto.
      }
    }
    const contents = entry.view.webContents
    try {
      if (contents.debugger.isAttached()) contents.debugger.detach()
    } catch {
      // Ya desenganchado.
    }
    try {
      context.container.removeChildView(entry.view)
    } catch {
      // La vista podía no estar colocada.
    }
    if (!contents.isDestroyed()) contents.close()
  }

  private hardenPartition(context: ContextEntry): void {
    const partition = electronSession.fromPartition(context.partition)
    partition.setPermissionRequestHandler((_c, _p, callback) => callback(false))
    partition.setPermissionCheckHandler(() => false)
  }
}
