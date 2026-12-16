import { useEffect, useRef } from 'react'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { onEngineEvent } from '../../services/engine'
import { sendSystemNotification } from '../../services/notifications'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { usePresenceStore } from '../../stores/presence'
import { attentionText } from './autonomy'

/** Varios cambios seguidos se leen una vez. */
const REFRESH_MS = 400

/**
 * La autonomía de Presencia en toda la app (idea-presencia §5):
 *
 * - cuando el Engine dice que cambió algo (`presence.autonomy.changed`), se
 *   vuelven a leer sus encargos, lo que hizo sola y lo que te guardó;
 * - lo que no puede esperar (`presence.attention`) llega a la campana y por
 *   el sistema, también con la app en la bandeja. Pulsarlo abre su
 *   conversación, o el chat del que habla. Una tarea programada que te
 *   necesita ya la avisa la app: no se repite.
 *
 * Solo escucha el entorno donde vive Presencia.
 */
export default function AutonomyNotifier() {
  const { t } = useI18n()
  const latest = useRef(t)
  latest.current = t

  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    void onEngineEvent((event) => {
      if (event.event !== 'presence.autonomy.changed' && event.event !== 'presence.attention') return
      const presence = usePresenceStore.getState()
      if ((event.engine ?? LOCAL_ENGINE) !== presence.engine || !presence.autonomy) return
      if (event.event === 'presence.autonomy.changed') {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          timer = null
          void usePresenceStore.getState().refreshAutonomy().catch(() => {})
        }, REFRESH_MS)
        return
      }
      const told = attentionText(event.payload, latest.current)
      if (!told) return
      const sessionId = told.sessionId ?? presence.sessionId
      const key = event.payload.kind === 'action' ? event.payload.action?.id : event.payload.item?.id
      void sendSystemNotification({ title: told.title, body: told.body, target: sessionId ? { sessionId } : undefined })
      useNotificationCenter.getState().push({
        id: key ? `presence:${key}` : undefined,
        module: 'system',
        title: told.title,
        body: told.body || undefined,
        tone: 'warning',
        target: sessionId ? { kind: 'session', sessionId } : undefined,
      })
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    })
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      stop?.()
    }
  }, [])

  return null
}
