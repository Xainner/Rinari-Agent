import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { commandMessage, onEngineEvent, type PresenceReply } from '../../services/engine'
import { onNotificationActivated, onNotificationReplied, sendSystemNotification } from '../../services/notifications'
import { toast } from 'sonner'
import { useEnvironments } from '../../stores/environments'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { usePresenceStore } from '../../stores/presence'
import { followAnsweredChats, MAY_STOP_WAITING } from './answeredChats'
import { attentionDiscreet, attentionNeedsYou, attentionText, proposalOf, replyRow, sendLabel, toldRow } from './autonomy'

/** Varios cambios seguidos se leen una vez. */
const REFRESH_MS = 400

/**
 * La autonomía de Presencia en toda la app (idea-presencia §5):
 *
 * - cuando el Engine dice que cambió algo (`presence.autonomy.changed`), se
 *   vuelven a leer sus encargos, lo que hizo sola y lo que te guardó;
 * - lo que no puede esperar (`presence.attention`) llega a la campana y por
 *   el sistema, también con la app en la bandeja. Pulsarlo (lo atiende
 *   `NoticeRouter`) abre su conversación, o el chat del que habla. Una tarea
 *   programada que te necesita ya la avisa la app: no se repite. Lo que
 *   cuenta de chats que esperan tu permiso o tu respuesta se va de la campana
 *   cuando ninguno espera ya, lo respondas donde lo respondas;
 * - una respuesta que propuso (plan 0.4.6 §11.2) llega con su texto entero,
 *   «Enviar» y la caja para cambiarla: lo que sale es lo que leíste. Una que
 *   no se sabe si salió llega sin ellos: enviarla sin mirar la duplicaría.
 *   Con el contenido oculto en Ajustes llega sin su texto, y sin «Enviar».
 *   Pulsar el aviso abre las respuestas que esperan, en «Su día». Enviada o
 *   descartada, donde sea que se hiciera, se va de la campana; una que falló
 *   se queda, porque nadie lo ha dicho todavía.
 *
 * Solo escucha el entorno donde vive Presencia.
 */
export default function AutonomyNotifier({ onOpenReplies }: {
  /** Abre sus respuestas que esperan: su conversación con «Su día». */
  onOpenReplies: () => void
}) {
  const { t } = useI18n()
  const latest = useRef(t)
  latest.current = t
  const openReplies = useRef(onOpenReplies)
  openReplies.current = onOpenReplies
  const [answeredChats] = useState(followAnsweredChats)
  const connected = useEnvironments((state) => state.environments.filter((item) => item.state === 'ready').map((item) => item.engine).join('|'))

  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const stops: Array<() => void> = []
    const keep = (unlisten: () => void) => { if (disposed) unlisten(); else stops.push(unlisten) }
    const settle = (replies: PresenceReply[]) => {
      for (const { id, status } of replies) if (status === 'sent' || status === 'discarded') useNotificationCenter.getState().dismiss(replyRow(id))
    }
    settle(usePresenceStore.getState().replies)
    keep(usePresenceStore.subscribe((state, before) => { if (state.replies !== before.replies) settle(state.replies) }))
    void onEngineEvent((event) => {
      if (MAY_STOP_WAITING.has(event.event) && typeof event.payload.session_id === 'string') {
        void answeredChats(event.engine ?? LOCAL_ENGINE, event.payload.session_id).catch(() => undefined)
        return
      }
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
      const { engine } = presence
      const sessionId = told.sessionId ?? presence.sessionId
      const session = sessionId ? { kind: 'session' as const, sessionId, engine } : undefined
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
        void sendSystemNotification({
          ...notice,
          ...(proposal.status === 'unconfirmed' ? { target: { kind: 'replies', engine } } : {
            target: { ...(sessionId ? { sessionId } : {}), proposalId: proposal.id, engine },
            actions: [{ id: 'send-reply', label: sendLabel(proposal, latest.current) }],
            reply: { placeholder: latest.current('presence.replies.notifyChange') },
          }),
        })
      } else {
        void sendSystemNotification({ ...notice, target: session })
      }
      useNotificationCenter.getState().push({
        id: proposal ? replyRow(proposal.id) : key ? toldRow(key) : undefined,
        module: 'system',
        title: told.title,
        body: told.body || undefined,
        tone: 'warning',
        target: session,
      })
      // Her turn takes a while: the chat may have its answer already.
      if (!proposal) void answeredChats(engine).catch(() => undefined)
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
      if (!target.proposalId) return
      // «Enviar» la manda; un clic (también en una larga, que llega sin
      // «Enviar») abre la respuesta para leerla entera.
      if (target.action === 'send-reply') resolve(target.proposalId)
      else openReplies.current()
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

  // Answered with nobody listening here: closed, reloaded or disconnected.
  useEffect(() => {
    for (const engine of connected ? connected.split('|') : []) void answeredChats(engine).catch(() => undefined)
  }, [connected, answeredChats])

  return null
}
