import { useState } from 'react'
import { Radio } from 'lucide-react'
import { toast } from 'sonner'

import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { commandMessage } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import { useOutside, windowName } from './OutsideSettings'

/**
 * Mientras alguien usa este equipo desde fuera (plan «Entornos», E3): un icono
 * más de la barra, en el color del acento. Su panel dice quién y ofrece
 * «Cortar», que deja de ofrecerlo. No frena nada mientras tanto.
 */
export default function OutsideIndicator() {
  const { t } = useI18n()
  const [view, setView] = useOutside()
  const goSettings = useUIStore((s) => s.goSettings)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const windows = view?.status.state === 'online' ? view.status.windows : []
  if (windows.length === 0) return null
  const names = windows.map((window) => windowName(window, t)).join(', ')
  const label = t('outside.indicator', { names })

  async function cut() {
    setBusy(true)
    try {
      setView(await platform().engines.setOutside({ remote: null }))
      setOpen(false)
      toast.success(t('outside.cutDone'))
    } catch (error) {
      toast.error(t('outside.failed', { reason: commandMessage(error) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <span className="sr-only" role="status">{label}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="app-topbar-icon outside-indicator"
            aria-label={label}
            title={label}
            data-testid="outside-indicator"
          >
            <Radio size={16} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 p-3" aria-label={t('outside.indicatorLabel')} data-testid="outside-pop">
          <div className="flex items-center gap-2 text-[var(--accent-2)]">
            <Radio size={15} aria-hidden="true" />
            <span className="font-display text-[14px] font-bold text-[var(--text)]">{t('outside.indicatorLabel')}</span>
          </div>
          <p className="mt-2 text-[13px] text-[var(--text)]" data-testid="outside-pop-names">{t('outside.inUse', { names })}</p>
          <p className="field-hint mt-1.5">{t('outside.cutHint')}</p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setOpen(false)
                goSettings('servers')
              }}
            >
              {t('outside.openSettings')}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void cut()} data-testid="outside-cut">
              {t('outside.cut')}
            </button>
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}
