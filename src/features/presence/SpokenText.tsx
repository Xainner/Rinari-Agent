import { useRef } from 'react'

/** Lo más largo que se dice como subtítulo; lo demás se lee como siempre. */
const SPOKEN_MAX = 320
/** Una tanda de palabras nuevas tarda, como mucho, esto en aparecer entera. */
const BATCH_MS = 900
const STEP_MS = 45

/**
 * Una respuesta corta y sin formato (sin código, listas, enlaces ni tablas):
 * en la escena de Presencia se dice como subtítulo, palabra a palabra.
 */
export function isSpokenText(text: string): boolean {
  const flat = text.trim()
  if (!flat || flat.length > SPOKEN_MAX) return false
  if ((flat.match(/\n/g) ?? []).length > 2) return false
  return !/[`*_#>|[\]<]|https?:\/\/|^\s*(?:[-+]|\d+\.)\s/m.test(flat)
}

/**
 * Lo que dice ella, como subtítulo. Con `animate` cada palabra nueva entra
 * con un fundido corto, en tandas: si el texto llega por partes, solo lo
 * nuevo aparece y lo ya dicho se queda quieto. Sin `animate` (al volver a la
 * conversación) el texto ya está ahí.
 */
export function SpokenText({ text, animate }: { text: string; animate: boolean }) {
  // Retraso de cada palabra la primera vez que se vio (-1: ya estaba, sin animación).
  const delays = useRef<number[]>([])
  const parts = text.trim().split(/(\s+)/)
  const total = parts.filter((part) => part && !/^\s+$/.test(part)).length
  const known = delays.current.length
  if (total > known) {
    const fresh = total - known
    const step = Math.min(STEP_MS, BATCH_MS / fresh)
    for (let index = 0; index < fresh; index += 1) delays.current.push(animate ? Math.round(index * step) : -1)
  }
  let word = 0
  return (
    <p className="spoken-text" data-testid="spoken-text">
      {parts.map((part, index) => {
        if (!part) return null
        if (/^\s+$/.test(part)) return part.includes('\n') ? <br key={index} /> : ' '
        const delay = delays.current[word++] ?? -1
        return delay < 0
          ? <span key={index} className="spoken-w">{part}</span>
          : <span key={index} className="spoken-w is-new" style={{ animationDelay: `${delay}ms` }}>{part}</span>
      })}
    </p>
  )
}
