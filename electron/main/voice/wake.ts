import { WAKE_FRAME_BYTES, WAKE_THRESHOLD_MAX, WAKE_THRESHOLD_MIN, type WakeEvent } from '../../shared/wake'

/** Lo que main necesita del proceso del detector (un `UtilityProcess`). */
export interface WakeChild {
  postMessage(message: unknown): void
  on(event: 'message', listener: (data: WorkerMessage) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  kill(): boolean
}

export type WorkerMessage =
  | { type: 'ready' }
  | { type: 'frame'; wake: boolean; score: number }
  | { type: 'error'; message: string }

export interface WakeDeps {
  /** Arranca el proceso del detector (`utilityProcess.fork` del worker empaquetado). */
  fork(): WakeChild
  /** Carpeta con los tres modelos y sus licencias. */
  modelDirectory: string
  emit(event: WakeEvent): void
  /** Mientras escucha, la ventana no se frena en segundo plano (bandeja). */
  throttle(enabled: boolean): void
  now?: () => number
}

/** Dos frases seguidas no son dos llamadas. */
const COOLDOWN_MS = 2000
/**
 * Bloques que esperan mientras el detector puntúa uno: el micrófono los da en
 * ráfagas (128 ms traen dos). Más que esto (640 ms) es un detector atrasado.
 */
const QUEUE_MAX = 8

/**
 * El detector local de «Oye Rinari» (idea-conversacion.md §6). Corre en un
 * proceso aparte para que un fallo del runtime de ONNX no tumbe la app; el
 * audio no sale del equipo. Un bloque a la vez, en orden: los que llegan
 * mientras puntúa esperan en una cola corta. Solo si la cola se llena (el
 * detector va atrasado) se descartan, y el siguiente le avisa del salto para
 * que no junte audio que no es seguido.
 */
export function createWakeDetector(deps: WakeDeps) {
  const now = deps.now ?? (() => Date.now())
  let child: WakeChild | null = null
  let ready = false
  let inFlight = false
  let skipped = false
  let queue: ArrayBuffer[] = []
  let lastWake = -Infinity
  let paused = false

  function stop(): void {
    const previous = child
    child = null
    ready = false
    inFlight = false
    skipped = false
    queue = []
    if (previous) {
      previous.kill()
      deps.throttle(true)
    }
  }

  function start(threshold: unknown): void {
    if (
      typeof threshold !== 'number' ||
      !Number.isFinite(threshold) ||
      threshold < WAKE_THRESHOLD_MIN ||
      threshold > WAKE_THRESHOLD_MAX
    ) {
      throw new Error('Invalid wake threshold')
    }
    // Una ventana que se recargó vuelve a pedirlo: empieza de cero.
    stop()
    if (paused) {
      deps.emit({ type: 'paused' })
      return
    }
    const worker = deps.fork()
    child = worker
    deps.throttle(false)
    worker.on('message', (data) => {
      if (child !== worker) return
      if (data.type === 'ready') {
        ready = true
        deps.emit({ type: 'ready' })
      } else if (data.type === 'frame') {
        inFlight = false
        if (data.wake && now() - lastWake >= COOLDOWN_MS) {
          lastWake = now()
          deps.emit({ type: 'wake', score: data.score })
        }
        const next = queue.shift()
        if (next) send(next)
      } else if (data.type === 'error') {
        stop()
        deps.emit({ type: 'error', message: data.message })
      }
    })
    worker.on('exit', () => {
      if (child !== worker) return
      stop()
      deps.emit({ type: 'error', message: 'The wake word detector stopped' })
    })
    worker.postMessage({ type: 'init', threshold, directory: deps.modelDirectory })
  }

  function send(buffer: ArrayBuffer): void {
    if (!child) return
    inFlight = true
    child.postMessage({ type: 'frame', pcm: buffer, reset: skipped })
    skipped = false
  }

  function frame(pcm: unknown): void {
    if (!child || !ready) return
    const buffer = toArrayBuffer(pcm)
    if (!buffer || buffer.byteLength !== WAKE_FRAME_BYTES) return
    if (!inFlight) {
      send(buffer)
      return
    }
    queue.push(buffer)
    if (queue.length > QUEUE_MAX) {
      queue = []
      skipped = true
    }
  }

  return {
    start,
    stop,
    frame,
    running: () => child !== null,
    /** Pantalla bloqueada o equipo suspendido: deja de escuchar hasta que vuelva el dueño. */
    pause(): void {
      paused = true
      if (child) {
        stop()
        deps.emit({ type: 'paused' })
      }
    },
    resume(): void {
      if (!paused) return
      paused = false
      deps.emit({ type: 'resumed' })
    },
  }
}

export type WakeDetector = ReturnType<typeof createWakeDetector>

/** El renderer manda un `ArrayBuffer`; por IPC puede llegar como vista. */
function toArrayBuffer(value: unknown): ArrayBuffer | null {
  if (value instanceof ArrayBuffer) return value
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer
  }
  return null
}
