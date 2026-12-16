import { Maximize2, Minimize2 } from 'lucide-react'
import { useI18n } from '../../i18n'
import { usePresenceStore } from '../../stores/presence'
import CallButton from '../conversation/CallButton'

/**
 * La línea de arriba de Presencia: qué pasa en los chats ahora mismo (solo lo
 * que el Engine informa) y «Entrar» / «Salir» del modo completo. Ella ya está
 * en su orbe: aquí no se repite su cara.
 */
export default function PresenceBar({ working, waiting, full, onToggleFull }: {
  /** Chats con un turno en curso. */
  working: number
  /** Chats que esperan una respuesta o aprobación del dueño. */
  waiting: number
  full: boolean
  onToggleFull: () => void
}) {
  const { t } = useI18n()
  const presenceId = usePresenceStore((state) => state.sessionId)
  const tone = waiting > 0 ? 'waiting' : working > 0 ? 'working' : 'calm'
  const parts = [
    working > 0 ? t(working === 1 ? 'presence.status.workingOne' : 'presence.status.working', { n: working }) : null,
    waiting > 0 ? t(waiting === 1 ? 'presence.status.waitingOne' : 'presence.status.waiting', { n: waiting }) : null,
  ].filter(Boolean)
  const status = parts.length > 0 ? parts.join(' · ') : t('presence.status.calm')
  return (
    <header className="presence-bar" data-testid="presence-bar" data-full={full ? '' : undefined}>
      <p className="presence-bar-status" data-tone={tone} role="status" data-testid="presence-status">
        <span className="presence-bar-dot" aria-hidden="true" />
        {status}
      </p>
      <span className="presence-bar-actions">
      {/* Hablar con ella por voz (idea-conversacion.md §3.1). */}
      <CallButton sessionId={presenceId} className="btn btn-ghost btn-sm presence-call" label />
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onToggleFull}
        aria-pressed={full}
        data-testid="presence-full-toggle"
      >
        {full ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
        <span>{t(full ? 'presence.leave' : 'presence.enter')}</span>
      </button>
      </span>
    </header>
  )
}
