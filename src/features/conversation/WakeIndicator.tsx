import { useI18n } from '../../i18n'
import { useUIStore } from '../../stores/ui'
import { useWakeStore } from './wake'

/**
 * El puntito de la barra mientras «Oye Rinari» escucha: el micrófono está
 * abierto para el detector local. Lleva a Ajustes › Conversación.
 */
export default function WakeIndicator() {
  const { t } = useI18n()
  const listening = useWakeStore((s) => s.listening)
  const goSettings = useUIStore((s) => s.goSettings)
  if (!listening) return null
  return (
    <button
      type="button"
      className="wake-indicator"
      title={t('conversation.wake.indicator')}
      aria-label={t('conversation.wake.indicator')}
      data-testid="wake-indicator"
      onClick={() => goSettings('conversation')}
    >
      <span className="wake-dot" aria-hidden="true" />
    </button>
  )
}
