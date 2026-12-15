import { useEffect, useRef, useState } from 'react'

const SEEN_KEY = 'rinari.presence.seenAt'
/** Menos que esto (ir a otro chat y volver) no es «no estabas». */
export const AWAY_MS = 2 * 60_000
/** Mientras estás con ella, la marca avanza sola: un cierre brusco no la deja vieja. */
const BEAT_MS = 30_000

export function readSeenAt(): number | null {
  try {
    const value = Number(globalThis.localStorage?.getItem(SEEN_KEY))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function writeSeenAt(at: number): void {
  try {
    globalThis.localStorage?.setItem(SEEN_KEY, String(at))
  } catch {
    // Sin almacenamiento solo se pierde el resumen al volver.
  }
}

/**
 * Desde cuándo no estabas con Presencia. Estar es tenerla delante con la
 * ventana a la vista; al irte (otra vista, otra ventana, cerrar la app) se
 * apunta la hora. Al volver después de un rato, `since` es esa hora y ella
 * te cuenta lo que pasó; mientras estás, nada se acumula.
 */
export function usePresenceAway(active: boolean): number | null {
  const [since, setSince] = useState<number | null>(null)
  // Volver a montar al instante (modo estricto, un repintado de la vista) no es
  // irse y volver: se usa la marca de la llegada de hace un momento.
  const arrival = useRef<{ at: number; from: number | null } | null>(null)
  useEffect(() => {
    if (!active) return
    let present = false
    const visible = () => typeof document === 'undefined' || (document.visibilityState !== 'hidden' && document.hasFocus())
    const arrive = () => {
      present = true
      const now = Date.now()
      const recent = arrival.current && now - arrival.current.at < 1_000 ? arrival.current : null
      const seen = recent ? recent.from : readSeenAt()
      arrival.current = { at: recent?.at ?? now, from: seen }
      if (seen !== null && Date.now() - seen >= AWAY_MS) setSince(seen)
      writeSeenAt(Date.now())
    }
    const leave = () => {
      if (!present) return
      present = false
      writeSeenAt(Date.now())
    }
    const check = () => {
      if (visible()) {
        if (!present) arrive()
      } else leave()
    }
    // Abrirla es estar, aunque la ventana todavía no tenga el foco (el orbe la trae).
    arrive()
    const beat = setInterval(() => { if (present) writeSeenAt(Date.now()) }, BEAT_MS)
    window.addEventListener('focus', check)
    window.addEventListener('blur', check)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pagehide', leave)
    return () => {
      leave()
      clearInterval(beat)
      window.removeEventListener('focus', check)
      window.removeEventListener('blur', check)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pagehide', leave)
      setSince(null)
    }
  }, [active])
  return since
}
