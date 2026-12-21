import { useEffect, useRef } from 'react'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { commandMessage, onEngineEvent } from '../../services/engine'
import { onNotificationActivated, onNotificationReplied, sendSystemNotification } from '../../services/notifications'
import { toast } from 'sonner'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { usePresenceStore } from '../../stores/presence'
import { attentionText, proposalOf } from './autonomy'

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
 *   necesita ya la avisa la app: no se repite;
 * - una respuesta que propuso (plan 0.4.6 §11.2) llega con su texto entero,
 *   «Enviar» y la caja para cambiarla: lo que sale es lo que leíste. Una que
 *   no se sabe si salió llega sin ellos: enviarla sin mirar la duplicaría.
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
      const proposal = proposalOf(event.payload)
      const key = proposal ? `proposal:${proposal.id}` : event.payload.kind === 'action' ? event.payload.action?.id : event.payload.item?.id
      if (proposal) {
        void usePresenceStore.getState().refreshAutonomy().catch(() => {})
        void sendSystemNotification({
          title: told.title,
          body: told.body,
          ...(proposal.status === 'unconfirmed' ? { target: sessionId ? { sessionId } : undefined } : {
            target: { ...(sessionId ? { sessionId } : {}), proposalId: proposal.id },
            actions: [{ id: 'send-reply', label: latest.current('presence.replies.send') }],
            reply: { placeholder: latest.current('presence.replies.notifyChange') },
          }),
        })
      } else {
        void sendSystemNotification({ title: told.title, body: told.body, target: sessionId ? { sessionId } : undefined })
      }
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
    // «Enviar» o «Cambiar» desde la notificación: va a la respuesta, no a su chat.
    const resolve = (proposalId: string, text?: string) => {
      void usePresenceStore.getState().resolveProposal(proposalId, 'send', text)
        .then(() => toast.success(latest.current('presence.replies.approved')))
        .catch((err) => toast.error(commandMessage(err)))
    }
    const stops: Array<() => void> = []
    const keep = (unlisten: () => void) => { if (disposed) unlisten(); else stops.push(unlisten) }
    void onNotificationActivated((target) => {
      if (target.proposalId && target.action === 'send-reply') resolve(target.proposalId)
    }).then(keep).catch(() => undefined)
    void onNotificationReplied(({ target, text }) => {
      if (target.proposalId && text.trim()) resolve(target.proposalId, text.trim())
    }).then(keep).catch(() => undefined)
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      stop?.()
      for (const unlisten of stops.splice(0)) unlisten()
    }
  }, [])

  return null
}
