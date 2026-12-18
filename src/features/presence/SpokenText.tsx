import { useRef } from 'react'

/** Lo más largo que se dice como subtítulo; lo demás se lee como siempre. */
const SPOKEN_MAX = 500
/** Desde aquí el subtítulo baja un poco la letra para no volverse un muro. */
const SPOKEN_LONG = 320
/** Hasta tres párrafos o líneas: dos cortes. */
const SPOKEN_BREAKS = 2
/** Una tanda de palabras nuevas tarda, como mucho, esto en aparecer entera. */
const BATCH_MS = 900
const STEP_MS = 45

/**
 * Negrita y cursiva (`**así**`, `__así__`, `*así*`, `_así_`): lo único de
 * Markdown que cabe en un subtítulo. La marca va pegada al texto, así que
 * «2 * 3» o `nombre_de_archivo` no cuentan como énfasis.
 */
const EMPHASIS = /(\*\*|__)(?!\s)([^*_\n]+?)(?<!\s)\1|(?<![\p{L}\p{N}])([*_])(?![\s*_])([^*_\n]+?)(?<![\s*_])\3(?![\p{L}\p{N}])/gu

type Segment = { text: string; strong?: boolean; em?: boolean }

/** El texto en tramos, cada uno con su énfasis, sin las marcas. */
export function spokenSegments(text: string): Segment[] {
  const segments: Segment[] = []
  let last = 0
  for (const match of text.matchAll(EMPHASIS)) {
    const index = match.index ?? 0
    if (index > last) segments.push({ text: text.slice(last, index) })
    if (match[1]) segments.push({ text: match[2], strong: true })
    else segments.push({ text: match[4], em: true })
    last = index + match[0].length
  }
  if (last < text.length) segments.push({ text: text.slice(last) })
  return segments
}

/**
 * Una respuesta corta (hasta 500 caracteres y tres párrafos) y sin más formato
 * que negrita o cursiva (sin código, listas, enlaces, tablas ni títulos): en
 * la escena de Presencia se dice como subtítulo, palabra a palabra.
 */
export function isSpokenText(text: string): boolean {
  const flat = text.trim()
  if (!flat || flat.length > SPOKEN_MAX) return false
  if ((flat.match(/\n+/g) ?? []).length > SPOKEN_BREAKS) return false
  const plain = spokenSegments(flat).map((segment) => segment.text).join('')
  return !/[`*_#>|[\]<]|https?:\/\/|^\s*(?:[-+]|\d+\.)\s/m.test(plain)
}

/**
 * Lo que dice ella, como subtítulo. Con `animate` cada palabra nueva entra
 * con un fundido corto, en tandas: si el texto llega por partes, solo lo
 * nuevo aparece y lo ya dicho se queda quieto. Sin `animate` (al volver a la
 * conversación) el texto ya está ahí. La negrita y la cursiva se ven como
 * énfasis, palabra por palabra.
 */
export function SpokenText({ text, animate }: { text: string; animate: boolean }) {
  // Retraso de cada palabra la primera vez que se vio (-1: ya estaba, sin animación).
  const delays = useRef<number[]>([])
  const words = spokenSegments(text.trim()).flatMap((segment) =>
    segment.text.split(/(\s+)/).filter(Boolean).map((part) => ({ part, strong: segment.strong, em: segment.em })),
  )
  const total = words.filter(({ part }) => !/^\s+$/.test(part)).length
  const known = delays.current.length
  if (total > known) {
    const fresh = total - known
    const step = Math.min(STEP_MS, BATCH_MS / fresh)
    for (let index = 0; index < fresh; index += 1) delays.current.push(animate ? Math.round(index * step) : -1)
  }
  let word = 0
  return (
    <p className="spoken-text" data-testid="spoken-text" data-long={text.trim().length > SPOKEN_LONG || undefined}>
      {words.map(({ part, strong, em }, index) => {
        if (/^\s+$/.test(part)) {
          // Un párrafo nuevo deja un respiro; un salto de línea, solo el salto.
          const breaks = (part.match(/\n/g) ?? []).length
          if (breaks >= 2) return <span key={index} className="spoken-paragraph" aria-hidden="true" />
          return breaks === 1 ? <br key={index} /> : ' '
        }
        const delay = delays.current[word++] ?? -1
        const shown = strong ? <strong>{part}</strong> : em ? <em>{part}</em> : part
        return delay < 0
          ? <span key={index} className="spoken-w">{shown}</span>
          : <span key={index} className="spoken-w is-new" style={{ animationDelay: `${delay}ms` }}>{shown}</span>
      })}
    </p>
  )
}
