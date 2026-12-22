import { useEffect, useRef, useState } from 'react'
import { CloudOff } from 'lucide-react'

import { useI18n } from '../../i18n'
import { environmentLabel, useEnvironments } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import { outboxFor, outboxMessage, usePresenceOutbox } from '../../stores/presenceOutbox'
import { useEngineCommands, useEngineData } from '../engine/EngineContext'
import { presenceCopyOf } from './presenceCopy'

/** Espera antes del siguiente intento: crece con cada fallo y no pasa de un minuto. */
export function outboxRetryDelay(failures: number): number {
  return Math.min(5_000 * 2 ** Math.max(failures - 1, 0), 60_000)
}

/**
 * Entrega lo que esperaba en `presenceOutbox` cuando su servidor vuelve
 * («vivir en el servidor», pieza 3): todo en un mensaje, en el orden en que se
 * escribió. Si ella está en un turno (un chat le escribió mientras tanto),
 * espera a que termine. Si no sale, lo vuelve a intentar solo, cada vez con
 * más espera, hasta que salga o el dueño lo descarte.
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
  const failures = useRef(0)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (retryTimer.current) clearTimeout(retryTimer.current)
      retryTimer.current = null
    }
  }, [])

  useEffect(() => {
    if (!loaded || away || !ready || busy || !sessionId || sending.current || retryTimer.current) return
    const mine = outboxFor(entries, sessionId)
    if (mine.length === 0) {
      failures.current = 0
      return
    }
    sending.current = true
    void commands.sendTo(sessionId, outboxMessage(mine))
      .catch(() => false)
      .then((sent) => {
        sending.current = false
        if (!alive.current) return
        if (sent) {
          failures.current = 0
          usePresenceOutbox.getState().drop(mine.map((item) => item.id))
          return
        }
        failures.current += 1
        retryTimer.current = setTimeout(() => {
          retryTimer.current = null
          setAttempt((value) => value + 1)
        }, outboxRetryDelay(failures.current))
      })
  }, [loaded, away, ready, busy, sessionId, entries, commands, attempt])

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
