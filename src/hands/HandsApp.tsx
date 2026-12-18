import { useEffect, useRef, useState } from 'react'

import type { HandsView } from '../../electron/shared/hands'
import { TitleTooltips } from '../components/ui/title-tooltips'
import type { HandsBridge } from './bridge'

/**
 * Lo que el cursor tiene que quedarse sobre la píldora para que reciba clics.
 * Un clic de Rinari mueve y pulsa en milisegundos: pasa a la app de debajo.
 */
export const DWELL_MS = 280

const COPY = {
  es: {
    using: 'Rinari está usando tu PC',
    paused: 'Rinari se detuvo: tocaste el mouse',
    chats: (count: number) => `${count} chats`,
    stop: 'Detener',
    stopping: 'Deteniendo…',
    stopHint: 'Detiene lo que está haciendo con tu PC',
  },
  en: {
    using: 'Rinari is using your PC',
    paused: 'Rinari stopped: you touched the mouse',
    chats: (count: number) => `${count} chats`,
    stop: 'Stop',
    stopping: 'Stopping…',
    stopHint: 'Stops what she is doing on your PC',
  },
} as const

/**
 * Dibuja la vista que publica el renderer principal. El marco es solo un
 * borde; la píldora dice qué hace y ofrece «Detener».
 */
export function HandsApp({ bridge, part }: { bridge: HandsBridge; part: 'frame' | 'pill' }) {
  const [view, setView] = useState<HandsView | null>(null)
  const [stopping, setStopping] = useState(false)
  const [solid, setSolid] = useState(false)
  const dwell = useRef<ReturnType<typeof setTimeout> | null>(null)
  const through = useRef(true)
  const setThrough = (next: boolean) => {
    if (through.current === next) return
    through.current = next
    setSolid(!next)
    bridge.passthrough(next)
  }
  // Main reenvía los movimientos aunque la píldora deje pasar el mouse: sobre
  // ella, tras un momento quieto, recibe clics; fuera, los deja pasar.
  const onMouseMove = (event: React.MouseEvent) => {
    const over = Boolean((event.target as Element | null)?.closest('.hands-pill'))
    if (!over) {
      if (dwell.current) clearTimeout(dwell.current)
      dwell.current = null
      setThrough(true)
      return
    }
    if (!through.current || dwell.current) return
    dwell.current = setTimeout(() => {
      dwell.current = null
      setThrough(false)
    }, DWELL_MS)
  }
  const onMouseLeave = () => {
    if (dwell.current) clearTimeout(dwell.current)
    dwell.current = null
    setThrough(true)
  }
  useEffect(() => () => { if (dwell.current) clearTimeout(dwell.current) }, [])
  useEffect(() => {
    const off = bridge.onView((next) => {
      setView(next)
      if (!next.active) setStopping(false)
    })
    if (part === 'pill') void bridge.ready().catch(() => undefined)
    return off
  }, [bridge, part])

  const active = view?.active === true
  const calm = view?.calm === true
  if (part === 'frame') {
    return <div className="hands-frame" data-active={active ? 'true' : 'false'} data-calm={calm ? 'true' : undefined} data-paused={view?.paused ? 'true' : undefined} aria-hidden="true" />
  }
  const copy = COPY[view?.lang ?? 'es']
  const stop = () => {
    if (stopping) return
    setStopping(true)
    void bridge.stop().catch(() => setStopping(false))
  }
  return (
    <div className="hands-stage" data-active={active ? 'true' : 'false'} data-calm={calm ? 'true' : undefined} data-solid={solid ? 'true' : undefined} onMouseMove={onMouseMove} onMouseLeave={onMouseLeave}>
      <div className="hands-pill" role="status" aria-live="polite" data-paused={view?.paused ? 'true' : undefined}>
        <span className="hands-dot" aria-hidden="true"><span /></span>
        <span className="hands-text">
          <span className="hands-title">{view?.paused ? copy.paused : copy.using}</span>
          {view?.label && <span className="hands-label">{view.label}</span>}
        </span>
        {view && view.chats > 1 && <span className="hands-count">{copy.chats(view.chats)}</span>}
        <button type="button" className="hands-stop" onClick={stop} disabled={stopping || !active} title={copy.stopHint} data-testid="hands-stop">
          <span className="hands-stop-icon" aria-hidden="true" />
          {stopping ? copy.stopping : copy.stop}
        </button>
      </div>
      <TitleTooltips calm={calm} />
    </div>
  )
}
