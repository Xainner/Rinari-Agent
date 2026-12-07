import { useState } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { Row, Section } from '../../components/settings/parts'
import { Switch } from '../../components/ui/switch'
import { usePresenceStore } from '../../stores/presence'
import { environmentLabel, useEnvironments } from '../../stores/environments'

/**
 * Ajustes → Presencia: encender o apagar la conversación continua con Rinari.
 * Apagarla no borra nada: la conversación se queda y vuelve al encenderla.
 */
export default function PresenceSettings() {
  const { t } = useI18n()
  const supported = usePresenceStore((state) => state.supported)
  const loaded = usePresenceStore((state) => state.loaded)
  const enabled = usePresenceStore((state) => state.enabled)
  const setEnabled = usePresenceStore((state) => state.setEnabled)
  const engine = usePresenceStore((state) => state.engine)
  const environments = useEnvironments((state) => state.environments)
  const [saving, setSaving] = useState(false)
  // Con más de un entorno que la conoce, se dice cuál (E6b): se elige en Ajustes → Entornos.
  const several = environments.filter((item) => item.capabilities.presence_v1 === true).length > 1
  const home = environmentLabel(environments.find((item) => item.engine === engine), t('servers.thisComputer'))

  if (!supported) {
    return (
      <Section title={t('presence.settings.title')} desc={t('presence.settings.unsupported')}>
        <span />
      </Section>
    )
  }

  async function toggle(next: boolean) {
    setSaving(true)
    try {
      await setEnabled(next)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div data-testid="presence-settings">
      <Section title={t('presence.settings.title')} desc={t('presence.settings.desc')}>
        <Row
          title={t('presence.settings.enable')}
          desc={t('presence.settings.enableHint')}
          control={
            <Switch
              checked={enabled}
              disabled={!loaded || saving}
              onCheckedChange={(next) => void toggle(next)}
              aria-label={t('presence.settings.enable')}
              data-testid="presence-switch"
            />
          }
        />
        {several && <p className="text-xs text-[var(--text-muted)]" data-testid="presence-lives-in">{t('presence.settings.livesIn', { name: home })}</p>}
        <p className="text-xs text-[var(--text-subtle)]">{t('presence.settings.access')}</p>
      </Section>
    </div>
  )
}
