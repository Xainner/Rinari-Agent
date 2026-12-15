import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import type { OrbSettings } from '../../../electron/shared/orb'
import { Row } from '../../components/settings/parts'
import { Switch } from '../../components/ui/switch'
import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { commandMessage } from '../../services/engine'

/**
 * Ajustes → Presencia → «Mostrar el orbe en el escritorio» (idea-orbe.md §3).
 * Encendido por defecto; el orbe aparece con Presencia encendida. Si otro
 * programa ya tiene el atajo global, se dice: la burbuja se abre con un clic.
 */
export default function OrbSettingRow({ presenceOn }: { presenceOn: boolean }) {
  const { t } = useI18n()
  const [settings, setSettings] = useState<OrbSettings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let alive = true
    // Sin host de escritorio (la app en un navegador, pruebas): no hay orbe que ajustar.
    Promise.resolve().then(() => platform().orb.settings()).then((value) => {
      if (alive) setSettings(value)
    }).catch(() => undefined)
    return () => {
      alive = false
    }
  }, [presenceOn])

  if (!settings) return null
  const shortcut = t('orb.shortcut')

  async function toggle(next: boolean) {
    setSaving(true)
    const before = settings
    setSettings((current) => (current ? { ...current, shown: next } : current))
    try {
      setSettings(await platform().orb.setShown(next))
    } catch (error) {
      setSettings(before)
      toast.error(commandMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-1.5" data-testid="orb-setting">
      <Row
        title={t('presence.settings.orb')}
        desc={presenceOn ? t('presence.settings.orbHint', { shortcut }) : `${t('presence.settings.orbOff')} ${t('presence.settings.orbHint', { shortcut })}`}
        control={
          <Switch
            checked={settings.shown}
            disabled={saving}
            onCheckedChange={(next) => void toggle(next)}
            aria-label={t('presence.settings.orb')}
            data-testid="orb-switch"
          />
        }
      />
      {presenceOn && settings.shown && !settings.shortcutReady && (
        <p className="text-xs text-[var(--warning)]" data-testid="orb-shortcut-busy">
          {t('presence.settings.orbShortcutBusy', { shortcut })}
        </p>
      )}
    </div>
  )
}
