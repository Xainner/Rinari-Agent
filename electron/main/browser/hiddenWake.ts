/**
 * Un primer cuadro para una página del navegador que nace o navega con la
 * ventana oculta o minimizada (plan «Entornos», E3, R10).
 *
 * Sin freno de fondo (`BrowserRegistry.keepPainting`), una página que ya se
 * compuso sigue pintando y recibiendo clics con la ventana oculta. Pero una
 * que nace —o cambia de proceso al navegar a otro sitio— con la ventana
 * oculta nunca llega a componerse: los clics tardan y se pierden, y la captura
 * se cuelga. La sonda lo midió en Electron 44.4.1.
 *
 * Para ese primer cuadro la ventana se muestra un instante sin verse
 * (opacidad 0), sin activarse y, si estaba en la bandeja, sin botón en la
 * barra de tareas; luego vuelve a como estaba. Mostrarla la sube por encima
 * de las demás, así que en ese rato deja pasar el ratón: quien usa el equipo
 * no pierde un clic en una ventana que no ve. Quien la trae al frente
 * mientras tanto (la bandeja, una notificación) la recibe visible y no se
 * vuelve a esconder. Sin foco, la interfaz no da nada por visto en ese rato.
 */

/** Cuánto dura la aparición desde la última navegación que la pidió. */
export const WAKE_MS = 600
/** Tope de una aparición, aunque sigan llegando navegaciones. */
export const MAX_WAKE_MS = 1_500

export interface WakeWindow {
  isDestroyed(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  showInactive(): void
  hide(): void
  minimize(): void
  setOpacity(opacity: number): void
  setSkipTaskbar(skip: boolean): void
  setIgnoreMouseEvents(ignore: boolean): void
  on(event: 'focus' | 'restore', listener: () => void): unknown
}

export interface WakeTimers {
  set(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
  now(): number
}

const realTimers: WakeTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
  now: () => Date.now(),
}

export class HiddenWake {
  private active: { minimized: boolean; startedAt: number } | null = null
  private timer: unknown = null
  /** Minimizada otra vez con opacidad 0: se repone al restaurarla. */
  private faded = false
  private bound = false

  constructor(
    private readonly window: WakeWindow,
    private readonly timers: WakeTimers = realTimers,
  ) {}

  /** ¿Está ahora mismo mostrada sin verse? */
  get waking(): boolean {
    return this.active !== null
  }

  /** Si la ventana no se ve, se muestra sin verse un momento; si ya lo está, se alarga. */
  wake(): void {
    const window = this.window
    if (window.isDestroyed()) return
    if (this.active) {
      this.schedule()
      return
    }
    const minimized = window.isMinimized()
    if (!minimized && window.isVisible()) return
    this.bind()
    this.active = { minimized, startedAt: this.timers.now() }
    if (!minimized) window.setSkipTaskbar(true)
    window.setOpacity(0)
    window.setIgnoreMouseEvents(true)
    window.showInactive()
    this.schedule()
  }

  private schedule(): void {
    const active = this.active
    if (!active) return
    if (this.timer !== null) this.timers.clear(this.timer)
    const left = Math.max(0, Math.min(WAKE_MS, active.startedAt + MAX_WAKE_MS - this.timers.now()))
    this.timer = this.timers.set(() => this.end(true), left)
  }

  private bind(): void {
    if (this.bound) return
    this.bound = true
    // Alguien la trajo al frente: se queda visible.
    this.window.on('focus', () => this.end(false))
    this.window.on('restore', () => this.unfade())
  }

  private end(back: boolean): void {
    const active = this.active
    if (!active) {
      if (!back) this.unfade()
      return
    }
    this.active = null
    if (this.timer !== null) this.timers.clear(this.timer)
    this.timer = null
    const window = this.window
    if (window.isDestroyed()) return
    if (back && active.minimized) {
      // Minimizar anima la ventana hacia la barra: con opacidad 0 no se ve, y
      // se repone cuando alguien la restaura.
      window.minimize()
      window.setIgnoreMouseEvents(false)
      this.faded = true
      return
    }
    if (back) window.hide()
    window.setIgnoreMouseEvents(false)
    window.setOpacity(1)
    if (!active.minimized) window.setSkipTaskbar(false)
  }

  private unfade(): void {
    if (!this.faded || this.window.isDestroyed()) return
    this.faded = false
    this.window.setOpacity(1)
  }
}
