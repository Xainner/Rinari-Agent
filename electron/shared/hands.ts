/**
 * El marco de «Rinari está usando tu PC» (idea-orbe.md §4.5, plan 0.4.6 §8).
 *
 * Mientras un chat usa las manos en las apps del dueño (mirar una ventana,
 * clics, escribir, teclas), cada pantalla lleva un borde neón que no estorba
 * (el mouse pasa a través) y arriba una píldora con «Detener». La pantalla no
 * se le quita a nadie: el borde es la forma de saber que no es él quien mueve
 * el mouse.
 *
 * - El renderer principal sabe qué chats usan las manos y publica una vista.
 * - Main tiene las ventanas (un marco por pantalla y la píldora).
 * - La página solo dibuja la vista; «Detener» vuelve a main y de ahí al
 *   renderer principal, que detiene esos chats con la misma lógica del chat.
 *
 * Lo que cruza por IPC se valida aquí, en ejecución, con techos.
 */

class ValidationError extends Error {
  readonly code = 'BAD_REQUEST'
}

export interface HandsView {
  /** Algún chat usa las manos ahora mismo: sin esto no hay marco. */
  active: boolean
  /** Lo último que hizo, en palabras de la actividad («Hizo clic en «Enviar»»). */
  label: string | null
  /** Cuántos chats; «Detener» los detiene todos. */
  chats: number
  /** El dueño tocó el mouse o el teclado y ella se detuvo a preguntar. */
  paused: boolean
  lang: 'es' | 'en'
  /** «Reducir animaciones» de la app. */
  calm: boolean
}

export const HANDS_CHANNEL = {
  /** La píldora pide la vista al montar. */
  ready: 'rinari-hands:ready',
  /** «Detener». */
  stop: 'rinari-hands:stop',
  /**
   * La píldora deja pasar el mouse hasta que el cursor se queda un momento
   * sobre ella: los clics de Rinari (instantáneos) llegan a la app de debajo,
   * y el dueño, que se acerca y se detiene, puede pulsar «Detener».
   */
  passthrough: 'rinari-hands:passthrough',
} as const

export const HANDS_PUSH = {
  view: 'rinari-hands:push.view',
} as const

const MAX_LABEL = 300

export function assertHandsView(value: unknown): HandsView {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('hands view must be an object')
  const raw = value as Record<string, unknown>
  const flag = (field: string): boolean => {
    if (typeof raw[field] !== 'boolean') throw new ValidationError(`${field} must be a boolean`)
    return raw[field] as boolean
  }
  const label = raw.label
  if (label !== null && label !== undefined && (typeof label !== 'string' || label.length > MAX_LABEL)) {
    throw new ValidationError('label must be a short string')
  }
  const chats = raw.chats
  if (typeof chats !== 'number' || !Number.isInteger(chats) || chats < 0 || chats > 1_000) {
    throw new ValidationError('chats must be a small whole number')
  }
  if (raw.lang !== 'es' && raw.lang !== 'en') throw new ValidationError('lang must be es or en')
  return {
    active: flag('active'),
    label: typeof label === 'string' ? label : null,
    chats,
    paused: flag('paused'),
    lang: raw.lang,
    calm: flag('calm'),
  }
}

export function sameHandsView(a: HandsView | null, b: HandsView | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
