import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { commandMessage, engineApi } from '../../services/engine'
import type { DesktopState } from '../../types/protocol.generated'
import { useI18n } from '../../i18n'
import { Switch } from '../../components/ui/switch'
import { Section } from '../../components/settings/parts'

/**
 * «Permitir que Rinari use esta PC» (plan 0.4.6 §8, CU-4): encendido por
 * defecto, sin listas por app. Apagado, ningún chat tiene las herramientas
 * del escritorio (abrir, multimedia, ventanas).
 */
export default function DesktopSwitch() {
  const { t } = useI18n()
  const [state, setState] = useState<DesktopState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let cancelled = false
    engineApi.desktopGet()
      .then((result) => { if (!cancelled) setState(result.desktop) })
      .catch(() => { if (!cancelled) setState(null) })
    return () => { cancelled = true }
  }, [])
  const change = async (next: boolean) => {
    if (state === null) return
    setBusy(true)
    setState({ ...state, allowed: next })
    try {
      const result = await engineApi.desktopSet(next)
      setState(result.desktop)
      toast.success(t('perm.newDestinationsSaved'))
    } catch (error) {
      setState({ ...state, allowed: !next })
      toast.error(commandMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const unavailable = state !== null && !state.available
  return (
    <Section title={t('perm.desktop')}>
      <label className="flex items-start justify-between gap-4 text-sm" data-testid="desktop-switch">
        <span className="text-xs text-[var(--text-subtle)]">
          {unavailable ? t('perm.desktopUnavailable') : t('perm.desktopHint')}
        </span>
        <Switch
          checked={state?.allowed === true}
          disabled={state === null || unavailable || busy}
          onCheckedChange={(next) => void change(next)}
          aria-label={t('perm.desktop')}
        />
      </label>
    </Section>
  )
}
