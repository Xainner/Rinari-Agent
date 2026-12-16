/**
 * «Oye Rinari» (idea-conversacion.md §6): el detector corre en un proceso
 * aparte de main, con los modelos del paquete. El renderer le da el audio del
 * micrófono en bloques de 80 ms; main avisa cuando oye la frase.
 */

/** 1280 muestras PCM16 a 16 kHz: 80 ms. */
export const WAKE_FRAME_SAMPLES = 1280
export const WAKE_FRAME_BYTES = WAKE_FRAME_SAMPLES * 2
/** Lo que el Engine acepta para `wake_threshold`. */
export const WAKE_THRESHOLD_MIN = 0.5
export const WAKE_THRESHOLD_MAX = 1

export type WakeEvent =
  /** El detector cargó sus modelos y ya escucha. */
  | { type: 'ready' }
  /** Oyó la frase, con la puntuación del clasificador. */
  | { type: 'wake'; score: number }
  /** El detector no pudo arrancar o se cayó; no escucha. */
  | { type: 'error'; message: string }
  /** La pantalla se bloqueó o el equipo se suspende: dejó de escuchar. */
  | { type: 'paused' }
  /** Volvió el dueño: el renderer puede volver a escuchar. */
  | { type: 'resumed' }
