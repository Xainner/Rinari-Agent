import { useEffect } from 'react'
import { AudioLines, LoaderCircle, PhoneOff } from 'lucide-react'
import { useI18n } from '../../i18n'
import { usePresenceStore } from '../../stores/presence'
import { useUIStore } from '../../stores/ui'
import { callable, remoteEngineOf, useConversationAvailability, voiceFor } from './availability'
import { callController, useCallStore } from './call'

/**
 * Llamar a este chat por voz. Solo aparece con la conversación encendida en
 * Ajustes › Conversación; sin conexión elegida lleva allí. Durante la llamada
 * es «Colgar»; con otra llamada abierta queda apagado.
 */
export default function CallButton({ sessionId, className = 'composer-chip composer-chip-icon', label = false }: {
  sessionId: string | null | undefined
  className?: string
  /** Muestra el texto además del icono (la barra de Presencia). */
  label?: boolean
}) {
  const { t } = useI18n()
  const goSettings = useUIStore((s) => s.goSettings)
  const { loaded, refresh } = useConversationAvailability()
  // La voz del Engine donde vive este chat: el de esta PC o el del servidor.
  useConversationAvailability((s) => s.remote)
  const remote = remoteEngineOf(sessionId)
  // En otro entorno la conexión elegida es la de allá; si falta su clave, la llamada lo dice.
  const connected = remote ? true : voiceFor(sessionId).connected
  const presenceId = usePresenceStore((s) => s.sessionId)
  const phase = useCallStore((s) => s.phase)
  const callSession = useCallStore((s) => s.sessionId)

  useEffect(() => {
    if (!loaded) void refresh()
  }, [loaded, refresh])

  if (!callable(sessionId)) return null
  const live = phase === 'connecting' || phase === 'active' || phase === 'ending'
  const mine = live && callSession === sessionId
  const busyElsewhere = live && !mine
  const title = !connected
    ? t('conversation.call.setup')
    : mine
      ? t('conversation.call.hangUp')
      : busyElsewhere
        ? t('conversation.call.busy')
        : t('conversation.call.start')

  const onClick = () => {
    if (!connected) {
      goSettings('conversation')
      return
    }
    if (mine) void callController.hangUp()
    else if (sessionId) void callController.start(sessionId, { presence: sessionId === presenceId })
  }

  return (
    <button
      type="button"
      className={className}
      data-live={mine ? '' : undefined}
      disabled={busyElsewhere}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={mine}
      data-testid="call-button"
    >
      {mine && phase === 'connecting' ? (
        <LoaderCircle size={15} className="motion-safe:animate-spin" aria-hidden="true" />
      ) : mine ? (
        <PhoneOff size={15} aria-hidden="true" />
      ) : (
        <AudioLines size={15} aria-hidden="true" />
      )}
      {label && <span>{mine ? t('conversation.call.hangUpShort') : t('conversation.call.startShort')}</span>}
    </button>
  )
}
