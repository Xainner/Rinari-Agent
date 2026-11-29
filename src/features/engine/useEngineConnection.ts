import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { commandMessage, engineApi, onEngineStatus, type EngineStatus } from '../../services/engine'

/**
 * EngineConnectionController: estado del engine (stopped/starting/…/failed)
 * más arranque, reinicio y apagado. No toca sesiones, catálogo ni turnos;
 * la composición (refresh + snapshot tras ready) vive en useEngineSession.
 *
 * El estado no solo cambia por lo que pide el renderer: main reinicia el
 * Engine al cambiar de servidor, reconecta solo y avisa si se cae. Por eso
 * escucha cada cambio que empuja el host.
 */
export function useEngineConnection() {
  const [status, setStatus] = useState<EngineStatus | null>(null)
  // Época local del runtime: cambia cada vez que se llega a `ready` con una
  // conexión nueva (arranque, reinicio, otro servidor, reconexión), la haya
  // pedido quien la haya pedido. No cambia por render ni por poll. Invalida
  // snapshots, selecciones y respuestas en vuelo del ámbito anterior.
  const [epoch, setEpoch] = useState(0)
  const lastConnection = useRef<number | null>(null)
  const wasReady = useRef(false)

  /**
   * Aplica un estado y decide si es un Engine nuevo. Con el número de
   * conexión del host, la misma conexión nunca cuenta dos veces aunque
   * lleguen su respuesta y su aviso. Sin él, cuenta lo que el renderer pidió
   * y el paso de no listo a listo.
   */
  const applyStatus = useCallback((next: EngineStatus, requested = false) => {
    setStatus(next)
    if (next.state !== 'ready') {
      wasReady.current = false
      return
    }
    const connection = next.connection ?? null
    const fresh = connection !== null ? connection !== lastConnection.current : requested || !wasReady.current
    wasReady.current = true
    if (connection !== null) lastConnection.current = connection
    if (fresh) setEpoch((value) => value + 1)
  }, [])

  useEffect(() => {
    let disposed = false
    let unsubscribe: (() => void) | null = null
    void onEngineStatus((next) => {
      if (!disposed) applyStatus(next)
    })
      .then((dispose) => {
        if (disposed) dispose()
        else unsubscribe = dispose
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      unsubscribe?.()
    }
  }, [applyStatus])

  const refreshStatus = useCallback(async (): Promise<void> => {
    try {
      applyStatus(await engineApi.status())
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }, [applyStatus])

  const start = useCallback(async (): Promise<EngineStatus | null> => {
    try {
      const next = await engineApi.start()
      applyStatus(next, true)
      return next
    } catch (err) {
      toast.error(commandMessage(err))
      await refreshStatus()
      return null
    }
  }, [applyStatus, refreshStatus])

  const restart = useCallback(async (): Promise<EngineStatus | null> => {
    try {
      const next = await engineApi.restart()
      applyStatus(next, true)
      return next
    } catch (err) {
      toast.error(commandMessage(err))
      await refreshStatus()
      return null
    }
  }, [applyStatus, refreshStatus])

  const shutdown = useCallback(async (): Promise<void> => {
    try {
      applyStatus(await engineApi.shutdown())
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }, [applyStatus])

  return {
    status,
    ready: status?.state === 'ready',
    epoch,
    refreshStatus,
    start,
    restart,
    shutdown,
  }
}

export type EngineConnection = ReturnType<typeof useEngineConnection>
