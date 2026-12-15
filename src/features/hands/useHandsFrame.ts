import { useEffect, useRef } from 'react'

import type { HandsView } from '../../../electron/shared/hands'
import { platform } from '../../platform'
import { useUIStore } from '../../stores/ui'
import type { RuntimeStore } from '../engine/runtimeStore'
import { buildHandsView } from './handsView'

export interface HandsSession {
  runtime: RuntimeStore
  cancelTurnFor(sessionId: string): Promise<void>
}

const PUBLISH_MS = 150
/** Mientras el marco está, se revisa cada tanto para quitarlo a los 30 s sin acciones. */
const TICK_MS = 2_000

/**
 * «Rinari está usando tu PC» (idea-orbe.md §4.5): publica para main qué
 * chats usan las manos, y «Detener» en la píldora detiene esos turnos con la
 * misma lógica del chat.
 */
export function useHandsFrame(session: HandsSession): void {
  const sessionRef = useRef(session)
  sessionRef.current = session

  useEffect(() => {
    let last = ''
    let sessions: string[] = []
    let timer: ReturnType<typeof setTimeout> | null = null
    let tick: ReturnType<typeof setInterval> | null = null
    let disposed = false
    const system = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null

    const publish = () => {
      timer = null
      if (disposed) return
      const runtime = sessionRef.current.runtime.getState()
      const ui = useUIStore.getState()
      const built = buildHandsView({
        timelines: runtime.timelines,
        busySessions: runtime.busySessions,
        lang: ui.lang,
        calm: Boolean(ui.reduceMotion || system?.matches),
        now: Date.now(),
      })
      sessions = built.sessions
      // Con el marco a la vista, se vuelve a mirar cada tanto: a los 30 s sin
      // acciones se quita aunque el turno siga con otra cosa.
      if (built.view.active && !tick) tick = setInterval(queue, TICK_MS)
      if (!built.view.active && tick) {
        clearInterval(tick)
        tick = null
      }
      const view: HandsView = built.view
      const text = JSON.stringify(view)
      if (text === last) return
      // Nada que mostrar y nunca se mostró: no hace falta cruzar IPC.
      if (!last && !view.active) return
      last = text
      void Promise.resolve().then(() => platform().hands.publish(view)).catch(() => {
        last = ''
      })
    }
    const queue = () => {
      if (!timer && !disposed) timer = setTimeout(publish, PUBLISH_MS)
    }

    const off = [sessionRef.current.runtime.subscribe(queue), useUIStore.subscribe(queue)]
    let offStop: (() => void) | null = null
    void platform().events.onHandsStop(() => {
      for (const id of sessions) void sessionRef.current.cancelTurnFor(id).catch(() => undefined)
    }).then((unsubscribe) => {
      if (disposed) unsubscribe()
      else offStop = unsubscribe
    }).catch(() => undefined)
    queue()
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      if (tick) clearInterval(tick)
      for (const unsubscribe of off) unsubscribe()
      offStop?.()
    }
  }, [])
}


