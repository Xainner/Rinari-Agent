import { useEffect, useRef } from 'react'
import { CloudOff } from 'lucide-react'

import { useI18n } from '../../i18n'
import { environmentLabel, useEnvironments } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import { outboxFor, outboxMessage, usePresenceOutbox } from '../../stores/presenceOutbox'
import { useEngineCommands, useEngineData } from '../engine/EngineContext'
import { presenceCopyOf } from './presenceCopy'

/**
 * Entrega lo que esperaba en `presenceOutbox` cuando su servidor vuelve
 * («vivir en el servidor», pieza 3): todo en un mensaje, en el orden en que se
 * escribió. Si ella está en un turno (un chat le escribió mientras tanto),
 * espera a que termine.
 */
export default function PresenceOutboxSender() {
  const commands = useEngineCommands()
  const busySessions = useEngineData().busySessionIds
  const loaded = usePresenceStore((state) => state.loaded)
  const away = usePresenceStore((state) => state.away)
  const sessionId = usePresenceStore((state) => state.sessionId)
  const engine = usePresenceStore((state) => state.engine)
  const entries = usePresenceOutbox((state) => state.entries)
  const ready = useEnvironments((state) => state.environments.some((item) => item.engine === engine && item.state === 'ready'))
  const busy = sessionId !== null && (busySessions?.has(sessionId) ?? false)
  const sending = useRef(false)

  useEffect(() => {
    if (!loaded || away || !ready || busy || !sessionId || sending.current) return
    const mine = outboxFor(entries, sessionId)
    if (mine.length === 0) return
    sending.current = true
    void commands.sendTo(sessionId, outboxMessage(mine))
      .then((sent) => {
        if (sent) usePresenceOutbox.getState().drop(mine.map((item) => item.id))
      })
      .finally(() => {
        sending.current = false
      })
  }, [loaded, away, ready, busy, sessionId, entries, commands])

  return null
}

/**
 * La caja lo dice: vive en un servidor que ahora no responde, y lo escrito le
 * llega al reconectar. Con la cola, cuántos esperan y cómo descartarlos. Si ya
 * volvió y algo no pudo salir, también se ve: nunca queda una cola escondida.
 */
export function PresenceAwayNotice() {
  const { t } = useI18n()
  const away = usePresenceStore((state) => state.away)
  const engine = usePresenceStore((state) => state.engine)
  const sessionId = usePresenceStore((state) => state.sessionId)
  const environment = useEnvironments((state) => state.environments.find((item) => item.engine === engine))
  const waiting = usePresenceOutbox((state) => outboxFor(state.entries, sessionId).length)
  if (!away && waiting === 0) return null
  const name = environmentLabel(environment, t('servers.thisComputer'))
  return (
    <p className="act-notice presence-away" data-tone="warning" role="status" data-testid="presence-away">
      <span className="act-notice-icon" aria-hidden="true"><CloudOff size={13} /></span>
      <span className="min-w-0 flex-1">
        {away ? t('presence.away.notice', { name }) : t('presence.away.unsent', { count: waiting })}
        {away && waiting > 0 && <> {t('presence.away.waiting', { count: waiting })}</>}
        {away && presenceCopyOf(engine) && <> {t('presence.away.recoverHint')}</>}
      </span>
      {waiting > 0 && sessionId && (
        <button type="button" className="act-notice-action" data-testid="presence-away-discard" onClick={() => usePresenceOutbox.getState().clear(sessionId)}>
          {t('presence.away.discard')}
        </button>
      )}
    </p>
  )
}
