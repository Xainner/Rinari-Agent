import { useEffect, useRef } from 'react'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { engineApi, onEngineEvent } from '../../services/engine'
import { sendSystemNotification } from '../../services/notifications'
import { useEnvironments } from '../../stores/environments'
import { useNotificationCenter } from '../../stores/notificationCenter'

/**
 * It works again, it was turned off, or nobody is using it (removed, signed
 * out on purpose, set up again): nothing left to reconnect. An attempt under
 * way or another error says nothing about its sign-in.
 */
const SETTLED = new Set(['connected', 'disabled', 'idle'])

/** Its row in the bell. Two environments may have a connector of the same name. */
const rowOf = (name: string, engine: string) => (engine === LOCAL_ENGINE ? `reauth:${name}` : `reauth:${engine}:${name}`)

/**
 * «Hay que reconectar» sin pantalla (plan de conectores C8, Agency §14.5):
 * cuando un conector pasa a `reauth_required` (su sesión venció y no se pudo
 * renovar), se avisa una vez por el sistema, que llega también con la app
 * en la bandeja, y queda en el centro de avisos con el conector a un clic.
 * Lo usan los agentes, sus reglas y las tareas programadas: sin aviso,
 * fallarían en silencio hasta que alguien abriera Ajustes. The row leaves the
 * bell when there is nothing left to reconnect, also one saved by an earlier
 * window.
 */
export default function ReconnectNotifier() {
  const { t } = useI18n()
  const latest = useRef(t)
  latest.current = t
  // Told and still waiting: an attempt that asks for the same sign-in again is not another fall.
  const waiting = useRef(new Set<string>())
  const connected = useEnvironments((state) => state.environments.filter((item) => item.state === 'ready').map((item) => item.engine).join('|'))

  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    void onEngineEvent((event) => {
      if (event.event !== 'mcp.status.changed') return
      const payload = event.payload as { name?: unknown; status?: unknown }
      const name = typeof payload.name === 'string' ? payload.name : ''
      const status = typeof payload.status === 'string' ? payload.status : ''
      if (!name) return
      const engine = event.engine ?? LOCAL_ENGINE
      const row = rowOf(name, engine)
      if (SETTLED.has(status)) {
        waiting.current.delete(row)
        useNotificationCenter.getState().dismiss(row)
        return
      }
      if (status !== 'reauth_required' || waiting.current.has(row)) return
      waiting.current.add(row)
      const tr = latest.current
      const title = tr('connectors.reauthNotice.title', { name })
      const body = tr('connectors.reauthNotice.body')
      void sendSystemNotification({ title, body, needsYou: true })
      useNotificationCenter.getState().push({
        id: row,
        module: 'system',
        title,
        body,
        tone: 'warning',
        target: { kind: 'connector', name, engine },
      })
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    })
    return () => {
      disposed = true
      stop?.()
    }
  }, [])

  // What an earlier window left may have been solved with nobody listening.
  useEffect(() => {
    for (const engine of connected ? connected.split('|') : []) {
      const saved = useNotificationCenter.getState().items.flatMap(({ id, target }) => (
        target?.kind === 'connector' && id === rowOf(target.name, engine) ? [{ id, name: target.name }] : []
      ))
      if (saved.length === 0) continue
      void engineApi.mcpList(engine).then(({ servers }) => {
        for (const { id, name } of saved) {
          const server = servers.find((item) => item.name === name)
          if (!waiting.current.has(id) && (!server || SETTLED.has(server.status ?? ''))) useNotificationCenter.getState().dismiss(id)
        }
      }).catch(() => undefined)
    }
  }, [connected])

  return null
}
