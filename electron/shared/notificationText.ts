/**
 * El largo de los textos de una notificación del sistema. Lo comparten el
 * renderer, que compone el aviso, y main, que lo valida: un texto largo se
 * acorta con «…», nunca se rechaza. El corte no parte un carácter (un emoji,
 * una letra con su tilde) y, si hay un espacio cerca, tampoco una palabra.
 */

export const NOTIFICATION_TITLE_MAX = 120
export const NOTIFICATION_BODY_MAX = 400
export const NOTIFICATION_LABEL_MAX = 40
export const NOTIFICATION_PLACEHOLDER_MAX = 80

const ELLIPSIS = '…'
/** Lo que se sacrifica como mucho del final para no partir la última palabra. */
const WORD_SLACK = 0.4

interface Piece {
  segment: string
  index: number
}

function graphemes(text: string): Iterable<Piece> {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)
  }
  // Sin Segmenter, por puntos de código: al menos nunca medio emoji.
  const pieces: Piece[] = []
  let index = 0
  for (const segment of text) {
    pieces.push({ segment, index })
    index += segment.length
  }
  return pieces
}

/**
 * `text` en `max` unidades como mucho (las que cuenta `String.length`, como
 * el validador de main), con «…» al final si hubo que cortar.
 */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text
  const room = max - ELLIPSIS.length
  if (room <= 0) return max >= ELLIPSIS.length ? ELLIPSIS : ''
  // Solo se recorre lo que puede caber: un texto enorme no se segmenta entero.
  // Un grupo que pase del borde de este trozo tampoco cabría.
  const head = text.slice(0, max + 64)
  let cut = 0
  for (const { segment, index } of graphemes(head)) {
    if (index + segment.length > room) break
    cut = index + segment.length
  }
  let kept = text.slice(0, cut)
  if (!/\s/.test(text.charAt(cut))) {
    const space = kept.search(/\s\S*$/)
    if (space > 0 && space >= cut * (1 - WORD_SLACK)) kept = kept.slice(0, space)
  }
  return `${kept.trimEnd()}${ELLIPSIS}`
}
