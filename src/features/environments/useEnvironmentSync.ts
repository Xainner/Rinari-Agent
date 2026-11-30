import { useEffect, useLayoutEffect } from 'react'

import { platform } from '../../platform'
import { LOCAL_ENGINE, engineOfSession, setContextEngine } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import type { SessionSummary } from '../../services/engine'

/**
 * Mantiene al día los entornos (plan «Entornos», E2): la lista de main al
 * abrir y cada cambio de estado de un Engine del grupo. Un servidor que el
 * store no conoce (recién emparejado) trae la lista entera otra vez.
 */
export function useEnvironmentSync(): void {
  useEffect(() => {
    let alive = true
    let unsubscribe: (() => void) | null = null
    const load = () =>
      platform()
        .engines.list()
        .then((view) => {
          if (alive) useEnvironments.getState().applyView(view)
        })
        .catch(() => undefined)
    void load()
    void platform()
      .events.onEnvironmentStatus((status) => {
        const store = useEnvironments.getState()
        const engine = status.engine ?? LOCAL_ENGINE
        if (store.environments.some((item) => item.engine === engine)) store.applyStatus(status)
        else void load()
      })
      .then((stop) => {
        if (alive) unsubscribe = stop
        else stop()
      })
    return () => {
      alive = false
      unsubscribe?.()
    }
  }, [])
}

/**
 * El entorno «de contexto»: el que se edita en Ajustes; si no, el de la
 * conversación abierta; sin conversación, el elegido en el composer o el
 * propuesto. A él van las llamadas sin conversación (catálogo, ajustes,
 * crear) y lo devuelve para que quien dependa de él recargue.
 */
export function useContextEngine(activeSession: string, activeRecord: SessionSummary | undefined): string {
  const settingsEngine = useEnvironments((state) => state.settingsEngine)
  const draftEngine = useEnvironments((state) => state.draftEngine)
  const defaultEngine = useEnvironments((state) => state.defaultEngine)
  const sessionEngine = activeSession ? (activeRecord?.engine ?? engineOfSession(activeSession) ?? LOCAL_ENGINE) : null
  const engine = settingsEngine ?? sessionEngine ?? draftEngine ?? defaultEngine ?? LOCAL_ENGINE
  // En el efecto de diseño: corre antes que los efectos normales de toda la
  // app, donde se hacen las llamadas, y no toca nada a mitad de un render.
  useLayoutEffect(() => {
    setContextEngine(engine)
  }, [engine])
  return engine
}
