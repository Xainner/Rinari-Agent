import { useState } from 'react'
import { Radio } from 'lucide-react'
import { toast } from 'sonner'

import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { commandMessage } from '../../services/engine'
import { useOutside, windowName } from './OutsideSettings'

/**
 * Mientras alguien usa este equipo desde fuera (plan «Entornos», E3): quién,
 * y «Cortar», que deja de ofrecerlo. No frena nada mientras tanto.
 */
export default function OutsideIndicator() {
  const { t } = useI18n()
  const [view, setView] = useOutside()
  const [busy, setBusy] = useState(false)
  const windows = view?.status.state === 'online' ? view.status.windows : []
  if (windows.length === 0) return null
  const names = windows.map((window) => windowName(window, t)).join(', ')

  async function cut() {
    setBusy(true)
    try {
      setView(await platform().engines.setOutside({ remote: null }))
      toast.success(t('outside.cutDone'))
    } catch (error) {
      toast.error(t('outside.failed', { reason: commandMessage(error) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="outside-indicator" role="status" aria-label={t('outside.indicatorLabel')} data-testid="outside-indicator">
      <span className="r-chip" data-tone="accent" title={t('outside.indicatorLabel')}>
        <Radio size={12} aria-hidden="true" />
        <span className="truncate">{t('outside.indicator', { names })}</span>
      </span>
      <button type="button" className="btn btn-ghost btn-xs" disabled={busy} onClick={() => void cut()} data-testid="outside-cut">
        {t('outside.cut')}
      </button>
    </span>
  )
}
