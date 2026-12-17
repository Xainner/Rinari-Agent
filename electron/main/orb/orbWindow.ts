/**
 * La ventana del orbe (idea-orbe.md §3, plan 0.4.6 §8).
 *
 * - Sin marco, transparente, siempre encima y fuera de la barra de tareas.
 * - Aparece sin quitarle el foco a nadie (`showInactive`): el dueño puede
 *   estar en un juego o escribiendo.
 * - Se arrastra (main lee el cursor: la página solo dice «empieza», «sigue» y
 *   «suelta»), se pega al borde y recuerda su sitio en cada monitor.
 * - La burbuja se abre con un clic o con el atajo global; la ventana crece
 *   hacia el centro de la pantalla y el orbe no se mueve.
 * - Se esconde en el monitor donde una app ocupa toda la pantalla, salvo que
 *   el dueño la llame con el atajo.
 * - Sigue ahí aunque se cierre la ventana principal: la app vive en la bandeja.
 */

import { BrowserWindow, Menu, globalShortcut, screen, type Display } from 'electron'

import {
  ORB_PUSH,
  sameOrbView,
  type OrbAction,
  type OrbDrag,
  type OrbLayout,
  type OrbSettings,
  type OrbTranscript,
  type OrbView,
} from '../../shared/orb'
import {
  ORB_SIZE,
  clampSpot,
  collapsedBounds as collapsedLayout,
  defaultSpot,
  displayKey,
  expandedBounds,
  fromSaved,
  intersects,
  snapSpot,
  toSaved,
  type Point,
  type Rect,
} from './placement'
import { loadOrbSettings, rememberSpot, saveOrbSettings, type OrbSettingsFile } from './settings'

/** RC-15 de Presencia. */
export const ORB_SHORTCUT = 'CommandOrControl+Shift+Space'
/** Cada cuánto se pregunta si una app llena la pantalla, mientras el orbe está a la vista. */
const FULLSCREEN_POLL_MS = 1500

export interface OrbControllerDeps {
  preloadPath: string
  /** `app://rinari/orb.html`, o la del dev server. */
  url: string
  /** Las mismas protecciones que la ventana principal (navegación, ventanas, permisos, CSP). */
  harden(window: BrowserWindow): void
  settingsPath: string
  /** La página del orbe es de confianza mientras viva: su registro de emisor. */
  trust(webContentsId: number): void
  revoke(): void
  /** Lo que el dueño hizo en el orbe: lo hace el renderer principal. */
  onAction(action: OrbAction): void
  /** «Abrir en Rinari»: la ventana principal al frente. */
  openMain(): void
  /**
   * El monitor que una app llena ahora mismo, en píxeles físicos, o `null`
   * (ninguno, o no se sabe).
   */
  fullscreen(): Promise<Rect | null>
  /** Cambió algo que la bandeja muestra (visible u oculto). */
  onVisibilityChanged(): void
  /** Las dos entradas del clic derecho, en el idioma de la interfaz. */
  menuText(): { hide: string; settings: string }
  /** «Ajustes del orbe»: la ventana principal en Ajustes → Presencia. */
  openSettings(): void
  /**
   * El atajo con la ventana principal al frente (idea-presencia §3.4): abre a
   * Rinari en el panel lateral del chat en vez del orbe. `true` si lo hizo.
   */
  summonInApp?(): boolean
}

export function createOrbController(deps: OrbControllerDeps) {
  let settings: OrbSettingsFile = loadOrbSettings(deps.settingsPath)
  let window: BrowserWindow | null = null
  let view: OrbView | null = null
  let layout: OrbLayout = { expanded: false, anchor: 'bottom-right' }
  /** Dónde está el orbe (esquina superior izquierda de su caja de 80 px). */
  let spot: Point | null = null
  /** «Ocultar el orbe» de la bandeja: solo hasta que se vuelva a mostrar o se reinicie. */
  let sessionHidden = false
  /** Una app llena el monitor del orbe. */
  let covered = false
  /** El dueño lo llamó con el atajo: se ve aunque haya pantalla completa, hasta que se recoja. */
  let summoned = false
  let dragOffset: Point | null = null
  let pollTimer: NodeJS.Timeout | null = null
  let polling = false
  let shortcutReady = false
  let shortcutHeld = false
  let pageReady = false
  /** El atajo llegó antes de que la página cargara: se abre al estar lista. */
  let pendingExpand = false
  /** El mouse pasa a lo de debajo (la página lo pide sobre lo transparente). */
  let ignoring = false

  const persist = () => {
    try {
      saveOrbSettings(deps.settingsPath, settings)
    } catch (error) {
      console.warn('[rinari] no se pudo guardar el sitio del orbe:', error)
    }
  }

  const alive = (): BrowserWindow | null => (window && !window.isDestroyed() ? window : null)

  const push = (channel: string, payload: unknown) => {
    const target = alive()
    if (target && pageReady) target.webContents.send(channel, payload)
  }

  /** Presencia encendida, el ajuste encendido y no oculto desde la bandeja. */
  const wanted = () => Boolean(view?.presence) && settings.shown && !sessionHidden

  const displayOf = (point: Point): Display =>
    screen.getDisplayNearestPoint({ x: Math.round(point.x + ORB_SIZE / 2), y: Math.round(point.y + ORB_SIZE / 2) })

  /** El sitio guardado del último monitor, o abajo a la derecha del principal. */
  const initialSpot = (): Point => {
    const displays = screen.getAllDisplays()
    const remembered = settings.display ? displays.find((item) => displayKey(item.bounds) === settings.display) : undefined
    const display = remembered ?? screen.getPrimaryDisplay()
    const saved = settings.spots[displayKey(display.bounds)]
    return saved ? fromSaved(saved, display.workArea) : defaultSpot(display.workArea)
  }

  /** El orbe plegado, con sitio para la píldora si hay una acción en curso. */
  const collapsedBounds = (): Rect => {
    const at = spot ?? initialSpot()
    return collapsedLayout(at, displayOf(at).workArea, Boolean(view?.pill)).bounds
  }

  const sendLayout = () => push(ORB_PUSH.layout, layout)

  /** Plegado: el orbe en su esquina y la ventana a su medida (con o sin píldora). */
  const placeCollapsed = () => {
    const target = alive()
    const at = spot ?? initialSpot()
    const { bounds, anchor } = collapsedLayout(at, displayOf(at).workArea, Boolean(view?.pill))
    layout = { expanded: false, anchor }
    sendLayout()
    target?.setBounds(bounds)
  }

  const create = (): BrowserWindow => {
    spot = spot ?? initialSpot()
    layout = { expanded: false, anchor: collapsedLayout(spot, displayOf(spot).workArea, Boolean(view?.pill)).anchor }
    ignoring = false
    const created = new BrowserWindow({
      ...collapsedBounds(),
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: true,
      title: 'Rinari',
      webPreferences: {
        preload: deps.preloadPath,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
        webviewTag: false,
        spellcheck: true,
        // Sigue animando y recibiendo estado aunque no tenga el foco.
        backgroundThrottling: false,
      },
    })
    // Por encima de las ventanas normales, sin pelear con los menús del sistema.
    created.setAlwaysOnTop(true, 'floating')
    deps.harden(created)
    deps.trust(created.webContents.id)
    // Una recarga de la página: lo que se mande antes de su `ready` se perdería.
    created.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) pageReady = false
    })
    created.on('closed', () => {
      deps.revoke()
      window = null
      pageReady = false
      layout = { ...layout, expanded: false }
    })
    void created.loadURL(deps.url)
    window = created
    return created
  }

  /** Muestra u oculta según lo que pide el dueño, Presencia y la pantalla completa. */
  const sync = () => {
    const visible = wanted() && (!covered || summoned)
    if (visible) {
      // Sin robar el foco; si la página aún carga, se muestra cuando avise (`ready`).
      const target = alive() ?? create()
      if (!target.isVisible() && pageReady) target.showInactive()
    } else {
      const target = alive()
      if (target?.isVisible()) {
        if (layout.expanded) collapse()
        target.hide()
      }
    }
    syncPolling()
    syncShortcut()
  }

  const syncPolling = () => {
    const needed = wanted()
    if (needed && !pollTimer) {
      pollTimer = setInterval(() => void pollFullscreen(), FULLSCREEN_POLL_MS)
      pollTimer.unref?.()
      void pollFullscreen()
    } else if (!needed && pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
      covered = false
    }
  }

  const pollFullscreen = async () => {
    if (polling) return
    polling = true
    try {
      const filled = await deps.fullscreen().catch(() => null)
      const dip = filled && process.platform === 'win32' ? screen.screenToDipRect(null, filled) : filled
      const at = spot ?? initialSpot()
      const next = dip !== null && intersects(dip, displayOf(at).bounds)
      if (next !== covered) {
        covered = next
        sync()
      }
    } finally {
      polling = false
    }
  }

  const syncShortcut = () => {
    const needed = Boolean(view?.presence) && settings.shown
    if (needed && !shortcutHeld) {
      try {
        shortcutReady = globalShortcut.register(ORB_SHORTCUT, summon)
      } catch {
        shortcutReady = false
      }
      shortcutHeld = true
      if (!shortcutReady) console.warn(`[rinari] el atajo del orbe (${ORB_SHORTCUT}) ya lo usa otro programa`)
    } else if (!needed && shortcutHeld) {
      if (shortcutReady) globalShortcut.unregister(ORB_SHORTCUT)
      shortcutHeld = false
      shortcutReady = false
    }
  }

  const expand = (focus: boolean) => {
    const target = alive()
    if (!target) return
    const at = spot ?? initialSpot()
    const { bounds, anchor } = expandedBounds(at, displayOf(at).workArea)
    // Primero el orbe a su esquina (la ventana todavía es de 80 px: no se
    // mueve), después la ventana crece y por último la burbuja aparece.
    layout = { expanded: false, anchor }
    sendLayout()
    if (ignoring) {
      ignoring = false
      target.setIgnoreMouseEvents(false)
    }
    target.setBounds(bounds)
    layout = { expanded: true, anchor }
    sendLayout()
    if (!target.isVisible()) target.show()
    if (focus) {
      target.focus()
      push(ORB_PUSH.focus, null)
    }
    deps.onAction({ kind: 'seen' })
  }

  function collapse() {
    const target = alive()
    summoned = false
    if (!target || !layout.expanded) return
    // La burbuja se va y el orbe queda en su esquina; luego la ventana se encoge a él.
    layout = { ...layout, expanded: false }
    sendLayout()
    placeCollapsed()
    // Recogida por el atajo o por tiempo, con una pantalla completa debajo: se esconde.
    if (covered) sync()
  }

  /** «Ocultar por ahora»: como en la bandeja, hasta que se vuelva a mostrar, el atajo o un reinicio. */
  function hideForNow() {
    if (sessionHidden) return
    sessionHidden = true
    sync()
    deps.onVisibilityChanged()
  }

  /** Clic derecho sobre el orbe: ocultarlo por ahora o ir a sus ajustes. */
  function showMenu() {
    const target = alive()
    if (!target) return
    const text = deps.menuText()
    Menu.buildFromTemplate([
      { label: text.hide, click: hideForNow },
      { type: 'separator' },
      {
        label: text.settings,
        click: () => {
          collapse()
          deps.openSettings()
        },
      },
    ]).popup({ window: target })
  }

  /** El atajo global: abre la burbuja con el foco en la caja, o la recoge. */
  function summon() {
    const target = alive()
    if (target && layout.expanded && target.isFocused()) {
      collapse()
      return
    }
    if (deps.summonInApp?.()) return
    if (!view?.presence) return
    sessionHidden = false
    summoned = true
    sync()
    if (pageReady) expand(true)
    else pendingExpand = true
    deps.onVisibilityChanged()
  }

  return {
    /** El renderer principal publicó en qué anda Presencia. */
    update(next: OrbView): void {
      const changedPresence = view?.presence !== next.presence
      const changedPill = Boolean(view?.pill) !== Boolean(next.pill)
      if (sameOrbView(view, next)) return
      view = next
      push(ORB_PUSH.view, view)
      // Con la burbuja abierta el resultado ya se está viendo: no queda «sin leer».
      if (layout.expanded && alive()?.isVisible() && (next.state === 'message' || next.state === 'error')) deps.onAction({ kind: 'seen' })
      // La píldora aparece o se va: la ventana plegada cambia de ancho.
      if (changedPill && !layout.expanded && alive() && !dragOffset) placeCollapsed()
      if (changedPresence) {
        sync()
        deps.onVisibilityChanged()
      }
    },

    transcript(reply: OrbTranscript): void {
      push(ORB_PUSH.transcript, reply)
    },

    settings(): OrbSettings {
      return { shown: settings.shown, shortcut: ORB_SHORTCUT, shortcutReady }
    },

    setShown(shown: boolean): OrbSettings {
      settings = { ...settings, shown }
      if (shown) sessionHidden = false
      persist()
      sync()
      deps.onVisibilityChanged()
      return this.settings()
    },

    /** Para la bandeja: hay orbe que mostrar u ocultar. */
    available(): boolean {
      return Boolean(view?.presence) && settings.shown
    },

    visible(): boolean {
      return wanted()
    },

    /** Bandeja → «Ocultar el orbe» / «Mostrar el orbe», solo por esta vez. */
    toggleVisible(): void {
      sessionHidden = !sessionHidden
      sync()
      deps.onVisibilityChanged()
    },

    /** La página pidió su menú (clic derecho o la tecla de menú sobre el orbe). */
    menu(): void {
      showMenu()
    },

    // -- lo que pide la página del orbe ------------------------------------

    ready(): void {
      pageReady = true
      if (view) push(ORB_PUSH.view, view)
      sendLayout()
      const target = alive()
      if (target && !target.isVisible() && wanted() && (!covered || summoned)) target.showInactive()
      if (pendingExpand) {
        pendingExpand = false
        expand(true)
      }
    },

    toggle(): void {
      const target = alive()
      if (!target) return
      if (layout.expanded) collapse()
      else expand(true)
    },

    collapse,

    drag(kind: OrbDrag): void {
      const target = alive()
      if (!target) return
      const cursor = screen.getCursorScreenPoint()
      if (kind === 'start') {
        if (layout.expanded) collapse()
        // Se arrastra solo el orbe: la píldora vuelve al soltarlo.
        const at = spot ?? initialSpot()
        target.setBounds({ ...at, width: ORB_SIZE, height: ORB_SIZE })
        dragOffset = { x: cursor.x - at.x, y: cursor.y - at.y }
        return
      }
      if (!dragOffset) return
      const next = { x: cursor.x - dragOffset.x, y: cursor.y - dragOffset.y }
      if (kind === 'move') {
        target.setPosition(Math.round(next.x), Math.round(next.y))
        return
      }
      // Suelta: dentro del monitor donde cayó, pegado al borde si está cerca.
      dragOffset = null
      const display = displayOf(next)
      spot = snapSpot(next, display.workArea)
      placeCollapsed()
      settings = rememberSpot(settings, displayKey(display.bounds), toSaved(spot, display.workArea))
      persist()
      void pollFullscreen()
    },

    /** Sobre lo transparente el mouse pasa a lo que hay debajo. */
    passthrough(through: boolean): void {
      const target = alive()
      if (!target || through === ignoring || dragOffset) return
      ignoring = through
      target.setIgnoreMouseEvents(through, { forward: true })
    },

    act(action: OrbAction): void {
      if (action.kind === 'open') {
        collapse()
        deps.openMain()
      }
      deps.onAction(action)
    },

    /** Un monitor se fue o cambió: el orbe vuelve a un sitio que exista. */
    displaysChanged(): void {
      if (!spot) return
      const displays = screen.getAllDisplays()
      const current = displays.find((item) => intersects(item.bounds, { ...spot!, width: ORB_SIZE, height: ORB_SIZE }))
      if (current) {
        spot = clampSpot(spot, current.workArea)
      } else {
        const primary = screen.getPrimaryDisplay()
        const saved = settings.spots[displayKey(primary.bounds)]
        spot = saved ? fromSaved(saved, primary.workArea) : defaultSpot(primary.workArea)
      }
      const target = alive()
      if (target && !layout.expanded) placeCollapsed()
      else if (target) expand(false)
    },

    /** La salida: se suelta el atajo y la ventana se cierra con la app. */
    dispose(): void {
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = null
      if (shortcutHeld && shortcutReady) globalShortcut.unregister(ORB_SHORTCUT)
      shortcutHeld = false
      const target = alive()
      if (target) target.destroy()
    },
  }
}

export type OrbController = ReturnType<typeof createOrbController>
