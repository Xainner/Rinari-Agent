/**
 * Las ventanas de «Rinari está usando tu PC» (idea-orbe.md §4.5, plan 0.4.6 §8).
 *
 * - Un marco por pantalla: transparente, sin marco, encima de todo y con el
 *   mouse pasando a través (no estorba ni recibe clics). Nunca toma el foco.
 * - Una píldora arriba al centro de la pantalla principal con «Detener». Deja
 *   pasar el mouse hasta que el cursor se queda un momento sobre ella: los
 *   clics de Rinari, instantáneos, llegan a la app de debajo; el dueño, que
 *   se acerca y se detiene, puede pulsar. Tampoco toma el foco.
 * - Las dos se excluyen de las capturas de pantalla (`setContentProtection`):
 *   cuando ella mira la pantalla, ve las apps, no su propio marco.
 *
 * Aparecen y se van con la vista que publica el renderer principal; se crean
 * la primera vez y se reutilizan, y se cierran tras un rato sin uso.
 */

import { BrowserWindow, screen, type Display } from 'electron'

import { HANDS_PUSH, sameHandsView, type HandsView } from '../../shared/hands'

/** La píldora: ancho y alto en píxeles lógicos, y el margen con el borde de arriba. */
export const PILL_SIZE = { width: 440, height: 56 } as const
const PILL_MARGIN = 14
/** Sin uso este tiempo, las ventanas se cierran (se vuelven a crear al hacer falta). */
const IDLE_CLOSE_MS = 120_000

export interface HandsFrameDeps {
  preloadPath: string
  /** `app://rinari/hands.html`, o la del dev server. */
  url: string
  harden(window: BrowserWindow): void
  /** La píldora es de confianza mientras viva: su registro de emisor. */
  trust(webContentsId: number): void
  revoke(): void
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Dónde va la píldora: arriba al centro del área de trabajo. */
export function pillBounds(workArea: Rect): Rect {
  const width = Math.min(PILL_SIZE.width, Math.max(240, workArea.width - 2 * PILL_MARGIN))
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y + PILL_MARGIN,
    width,
    height: PILL_SIZE.height,
  }
}

const WEB_PREFERENCES = (preload: string) => ({
  preload,
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
  webviewTag: false,
  spellcheck: false,
  backgroundThrottling: false,
})

export function createHandsFrame(deps: HandsFrameDeps) {
  let view: HandsView | null = null
  const frames = new Map<number, BrowserWindow>()
  let pill: BrowserWindow | null = null
  let pillThrough = true
  let idleTimer: ReturnType<typeof setTimeout> | null = null

  const alive = (window: BrowserWindow | null | undefined): window is BrowserWindow =>
    Boolean(window && !window.isDestroyed())

  const base = (bounds: Rect, focusable: boolean) =>
    new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable,
      title: 'Rinari',
      webPreferences: WEB_PREFERENCES(deps.preloadPath),
    })

  const push = (window: BrowserWindow) => {
    if (alive(window) && view) window.webContents.send(HANDS_PUSH.view, view)
  }

  function makeFrame(display: Display): BrowserWindow {
    const window = base(display.bounds, false)
    deps.harden(window)
    // Encima de todo, también de las apps a pantalla completa y del orbe.
    window.setAlwaysOnTop(true, 'screen-saver')
    window.setIgnoreMouseEvents(true)
    window.setContentProtection(true)
    window.webContents.on('did-finish-load', () => push(window))
    void window.loadURL(`${deps.url}?part=frame`)
    return window
  }

  function makePill(): BrowserWindow {
    const window = base(pillBounds(screen.getPrimaryDisplay().workArea), false)
    deps.harden(window)
    window.setAlwaysOnTop(true, 'screen-saver', 1)
    window.setContentProtection(true)
    pillThrough = true
    window.setIgnoreMouseEvents(true, { forward: true })
    deps.trust(window.webContents.id)
    window.on('closed', () => {
      deps.revoke()
      if (pill === window) pill = null
    })
    window.webContents.on('did-finish-load', () => push(window))
    void window.loadURL(`${deps.url}?part=pill`)
    return window
  }

  /** Un marco por cada pantalla de ahora; las que ya no están se cierran. */
  function syncFrames(): void {
    const displays = screen.getAllDisplays()
    const ids = new Set(displays.map((display) => display.id))
    for (const [id, window] of frames) {
      if (!ids.has(id) || !alive(window)) {
        if (alive(window)) window.destroy()
        frames.delete(id)
      }
    }
    for (const display of displays) {
      const current = frames.get(display.id)
      if (alive(current)) current.setBounds(display.bounds)
      else frames.set(display.id, makeFrame(display))
    }
    if (alive(pill)) pill.setBounds(pillBounds(screen.getPrimaryDisplay().workArea))
  }

  function showAll(): void {
    syncFrames()
    if (!alive(pill)) pill = makePill()
    for (const window of [...frames.values(), pill]) {
      push(window)
      if (!window.isVisible()) window.showInactive()
    }
  }

  function hideAll(): void {
    for (const window of [...frames.values(), pill]) {
      if (alive(window) && window.isVisible()) window.hide()
    }
  }

  function closeAll(): void {
    for (const window of frames.values()) if (alive(window)) window.destroy()
    frames.clear()
    if (alive(pill)) pill.destroy()
    pill = null
  }

  return {
    update(next: HandsView): void {
      if (sameHandsView(view, next)) return
      view = next
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = null
      if (next.active) {
        showAll()
        return
      }
      hideAll()
      idleTimer = setTimeout(closeAll, IDLE_CLOSE_MS)
    },
    /** La píldora montó: le toca la vista de ahora. */
    ready(): void {
      if (alive(pill)) push(pill)
    },
    /** La píldora deja pasar el mouse, o lo recibe porque el cursor se quedó sobre ella. */
    passthrough(through: boolean): void {
      if (!alive(pill) || through === pillThrough) return
      pillThrough = through
      pill.setIgnoreMouseEvents(through, { forward: true })
    },
    displaysChanged(): void {
      if (view?.active) syncFrames()
      else closeAll()
    },
    visible(): boolean {
      return view?.active === true
    },
    dispose(): void {
      if (idleTimer) clearTimeout(idleTimer)
      closeAll()
    },
  }
}

export type HandsFrame = ReturnType<typeof createHandsFrame>
