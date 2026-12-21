import { useState } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { Row, Section } from '../../components/settings/parts'
import { Select } from '../../components/ui/select'
import { Switch } from '../../components/ui/switch'
import type { PresenceChatPermissions } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import { environmentLabel, useEnvironments } from '../../stores/environments'
import OrbSettingRow from '../orb/OrbSettingRow'
import AutonomySettings from './AutonomySettings'
import MessagesSettings from './MessagesSettings'

/**
 * Ajustes → Presencia: encender o apagar la conversación continua con Rinari.
 * Apagarla no borra nada: la conversación se queda y vuelve al encenderla.
 * Con manos (plan 0.4.6 §9.2), también con qué permisos trabajan los chats
 * que ella abre: los suyos (acceso total, por defecto) o los del proyecto.
 * Con autonomía, su freno, horas de silencio, topes y vistazo periódico.
 */
export default function PresenceSettings() {
  const { t } = useI18n()
  const supported = usePresenceStore((state) => state.supported)
  const loaded = usePresenceStore((state) => state.loaded)
  const enabled = usePresenceStore((state) => state.enabled)
  const setEnabled = usePresenceStore((state) => state.setEnabled)
  const engine = usePresenceStore((state) => state.engine)
  const chatPermissions = usePresenceStore((state) => state.chatPermissions)
  const setChatPermissions = usePresenceStore((state) => state.setChatPermissions)
  const environments = useEnvironments((state) => state.environments)
  const [saving, setSaving] = useState(false)
  // Con más de un entorno que la conoce, se dice cuál (E6b): se elige en Ajustes → Entornos.
  const several = environments.filter((item) => item.capabilities.presence_v1 === true).length > 1
  const home = environmentLabel(environments.find((item) => item.engine === engine), t('servers.thisComputer'))
  // Lo que apagarla detiene depende del Engine donde vive: «no usa el modelo» solo si ese lo cumple.
  const offStops = environments.find((item) => item.engine === engine)?.capabilities.presence_off_v1 === true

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

  async function choose(next: PresenceChatPermissions) {
    if (next === chatPermissions) return
    setSaving(true)
    try {
      await setChatPermissions(next)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const permissionOptions: { value: PresenceChatPermissions; label: string; detail: string }[] = [
    { value: 'full-access', label: t('presence.settings.chatsFull'), detail: t('presence.settings.chatsFullHint') },
    { value: 'project', label: t('presence.settings.chatsProject'), detail: t('presence.settings.chatsProjectHint') },
  ]

  return (
    <div className="space-y-6" data-testid="presence-settings">
      <Section title={t('presence.settings.title')} desc={t('presence.settings.desc')}>
        <Row
          title={t('presence.settings.enable')}
          desc={t(offStops ? 'presence.settings.enableHint' : 'presence.settings.enableHintOlder')}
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
        <OrbSettingRow presenceOn={enabled} />
        {several && <p className="text-xs text-[var(--text-muted)]" data-testid="presence-lives-in">{t('presence.settings.livesIn', { name: home })}</p>}
        <p className="text-xs text-[var(--text-subtle)]">{t('presence.settings.access')}</p>
      </Section>
      {chatPermissions && (
        <Section title={t('presence.settings.chatsTitle')} desc={t('presence.settings.chatsDesc')}>
          <Row
            title={t('presence.settings.chatsPermissions')}
            desc={t(chatPermissions === 'project' ? 'presence.settings.chatsProjectHint' : 'presence.settings.chatsFullHint')}
            control={
              <Select
                value={chatPermissions}
                options={permissionOptions}
                onChange={(next) => void choose(next)}
                label={t('presence.settings.chatsPermissions')}
                disabled={!loaded || saving}
                testId="presence-chat-permissions"
              />
            }
          />
        </Section>
      )}
      {enabled && <AutonomySettings />}
      {enabled && <MessagesSettings />}
    </div>
  )
}
