import { useEffect, useRef } from 'react'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { commandMessage, onEngineEvent, type PresenceReply } from '../../services/engine'
import { onNotificationActivated, onNotificationReplied, sendSystemNotification } from '../../services/notifications'
import { toast } from 'sonner'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { usePresenceStore } from '../../stores/presence'
import { attentionDiscreet, attentionNeedsYou, attentionText, proposalOf, sendLabel } from './autonomy'

/** Varios cambios seguidos se leen una vez. */
const REFRESH_MS = 400

/** The bell's row of a reply she proposed. */
const replyRow = (id: string) => `presence:proposal:${id}`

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
 *   Con el contenido oculto en Ajustes llega sin su texto, y sin «Enviar».
 *   Pulsar el aviso abre las respuestas que esperan, en «Su día». Sent or
 *   discarded, wherever that was done, it leaves the bell; one that failed
 *   stays, because nobody has said so.
 *
 * Solo escucha el entorno donde vive Presencia.
 */
export default function AutonomyNotifier({ onOpenSession, onOpenReplies }: {
  /** Abre una conversación (la suya, o el chat del que habla el aviso). */
  onOpenSession: (sessionId: string) => void
  /** Abre sus respuestas que esperan: su conversación con «Su día». */
  onOpenReplies: () => void
}) {
  const { t } = useI18n()
  const latest = useRef(t)
  latest.current = t
  const open = useRef({ onOpenSession, onOpenReplies })
  open.current = { onOpenSession, onOpenReplies }

  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    // Lo que avisó por el sistema sin respuesta propia en el destino: al
    // pulsarlo, las respuestas que esperan o la conversación de la que habla.
    const replyNotices = new Set<string>()
    const sessionNotices = new Set<string>()
    const stops: Array<() => void> = []
    const keep = (unlisten: () => void) => { if (disposed) unlisten(); else stops.push(unlisten) }
    const settle = (replies: PresenceReply[]) => {
      for (const { id, status } of replies) if (status === 'sent' || status === 'discarded') useNotificationCenter.getState().dismiss(replyRow(id))
    }
    settle(usePresenceStore.getState().replies)
    keep(usePresenceStore.subscribe((state, before) => { if (state.replies !== before.replies) settle(state.replies) }))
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
      const key = event.payload.kind === 'action' ? event.payload.action?.id : event.payload.item?.id
      const notice = {
        title: told.title,
        body: told.body,
        discreet: attentionDiscreet(event.payload, latest.current),
        needsYou: attentionNeedsYou(event.payload),
      }
      if (proposal) {
        void usePresenceStore.getState().refreshAutonomy().catch(() => {})
        if (proposal.status === 'unconfirmed' && sessionId) replyNotices.add(sessionId)
        void sendSystemNotification({
          ...notice,
          ...(proposal.status === 'unconfirmed' ? { target: sessionId ? { sessionId } : undefined } : {
            target: { ...(sessionId ? { sessionId } : {}), proposalId: proposal.id },
            actions: [{ id: 'send-reply', label: sendLabel(proposal, latest.current) }],
            reply: { placeholder: latest.current('presence.replies.notifyChange') },
          }),
        })
      } else {
        if (sessionId) sessionNotices.add(sessionId)
        void sendSystemNotification({ ...notice, target: sessionId ? { sessionId } : undefined })
      }
      useNotificationCenter.getState().push({
        id: proposal ? replyRow(proposal.id) : key ? `presence:${key}` : undefined,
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
    void onNotificationActivated((target) => {
      if (target.proposalId) {
        // «Enviar» la manda; un clic (también en una larga, que llega sin
        // «Enviar») abre la respuesta para leerla entera.
        if (target.action === 'send-reply') resolve(target.proposalId)
        else open.current.onOpenReplies()
        return
      }
      if (!target.sessionId || target.turnId) return
      if (replyNotices.has(target.sessionId)) open.current.onOpenReplies()
      else if (sessionNotices.has(target.sessionId)) open.current.onOpenSession(target.sessionId)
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
