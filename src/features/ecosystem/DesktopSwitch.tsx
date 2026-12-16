import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { commandMessage, engineApi } from '../../services/engine'
import type { DesktopState } from '../../types/protocol.generated'
import { useI18n } from '../../i18n'
import { Switch } from '../../components/ui/switch'
import { Section } from '../../components/settings/parts'

type Field = 'allowed' | 'confirm_irreversible'

/**
 * «Permitir que Rinari use esta PC» (plan 0.4.6 §8, CU-4): encendido por
 * defecto, sin listas por app ni permisos por ventana. Apagado, ningún chat
 * tiene las manos del escritorio.
 *
 * Debajo, «Confirmar lo que no tiene vuelta atrás» (RC-2): con las manos en
 * tus apps, enviar, comprar, publicar o borrar pide un sí. El resto (clics,
 * escribir, teclas) nunca pregunta. El dueño lo puede apagar.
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
  const change = async (field: Field, next: boolean) => {
    if (state === null) return
    setBusy(true)
    setState({ ...state, [field]: next })
    try {
      const result = await engineApi.desktopSet({ [field]: next })
      setState(result.desktop)
      toast.success(t('perm.newDestinationsSaved'))
    } catch (error) {
      setState({ ...state, [field]: !next })
      toast.error(commandMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const unavailable = state !== null && !state.available
  const off = state === null || unavailable || state.allowed !== true
  return (
    <Section title={t('perm.desktop')}>
      <label className="flex items-start justify-between gap-4 text-sm" data-testid="desktop-switch">
        <span className="text-xs text-[var(--text-subtle)]">
          {unavailable ? t('perm.desktopUnavailable') : t('perm.desktopHint')}
        </span>
        <Switch
          checked={state?.allowed === true}
          disabled={state === null || unavailable || busy}
          onCheckedChange={(next) => void change('allowed', next)}
          aria-label={t('perm.desktop')}
        />
      </label>
      {/* Un Engine sin las manos no trae este valor: no hay nada que confirmar. */}
      {!unavailable && typeof state?.confirm_irreversible === 'boolean' && (
        <label
          className="mt-3 flex items-start justify-between gap-4 border-t border-[var(--border)] pt-3 text-sm"
          data-testid="desktop-confirm"
          data-off={off ? 'true' : undefined}
        >
          <span className="min-w-0">
            <span className="block text-[13px] text-[var(--text)]">{t('perm.desktopConfirm')}</span>
            <span className="mt-0.5 block text-xs text-[var(--text-subtle)]">{t('perm.desktopConfirmHint')}</span>
          </span>
          <Switch
            checked={state?.confirm_irreversible !== false}
            disabled={off || busy}
            onCheckedChange={(next) => void change('confirm_irreversible', next)}
            aria-label={t('perm.desktopConfirm')}
          />
        </label>
      )}
    </Section>
  )
}
