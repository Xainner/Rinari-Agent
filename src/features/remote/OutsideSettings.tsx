import { useEffect, useState } from 'react'
import { Info, Radio } from 'lucide-react'
import { toast } from 'sonner'

import { useI18n, type I18nKey } from '../../i18n'
import { platform } from '../../platform'
import { commandMessage } from '../../services/engine'
import { Row, Section } from '../../components/settings/parts'
import { Select } from '../../components/ui/select'
import { Switch } from '../../components/ui/switch'
import { useRemoteName } from '../../stores/environments'
import type { OutsidePatch, OutsideState, OutsideUse, OutsideView, OutsideWindow, RemoteEngine } from '../../../electron/shared/contracts'

type Translate = ReturnType<typeof useI18n>['t']

const STATE_TONE: Record<OutsideState, 'success' | 'warning' | 'danger' | undefined> = {
  off: undefined,
  'waiting-engine': 'warning',
  connecting: 'warning',
  online: 'success',
  retrying: 'warning',
  duplicate: 'danger',
  removed: 'danger',
  unpaired: 'danger',
}

/** «Portátil (celular)»: el nombre de la ventana y desde dónde. */
export function windowName(window: Pick<OutsideWindow, 'label' | 'window'>, t: Translate): string {
  const kind = `outside.window.${window.window}` as I18nKey
  const where = t(kind) === kind ? window.window : t(kind)
  return window.label && window.label !== window.window ? `${window.label} (${where})` : where
}

/** El estado de «desde fuera» al día: lo que dice main al abrir y cada cambio. */
export function useOutside(): [OutsideView | null, (view: OutsideView) => void] {
  const [view, setView] = useState<OutsideView | null>(null)
  useEffect(() => {
    let alive = true
    let stop: (() => void) | null = null
    // Sin host (vista previa, pruebas de una pieza) la llamada falla al hacerla.
    const attempt = <T,>(call: () => Promise<T>): Promise<T> => {
      try {
        return call()
      } catch (error) {
        return Promise.reject(error)
      }
    }
    void attempt(() => platform().engines.outside())
      .then((next) => alive && setView(next))
      .catch(() => undefined)
    void attempt(() => platform().engines.onOutside((next) => alive && setView(next)))
      .then((unsubscribe) => {
        if (alive) stop = unsubscribe
        else unsubscribe()
      })
      .catch(() => undefined)
    return () => {
      alive = false
      stop?.()
    }
  }, [])
  return [view, setView]
}

/**
 * Ajustes → Entornos → «Usar este equipo desde fuera» (plan «Entornos», E3).
 * Apagado por defecto. Encendido, este equipo se conecta a su servidor y se
 * ofrece como entorno; lo que se ve es lo que confirma main.
 */
export default function OutsideSettings({ remotes }: { remotes: RemoteEngine[] }) {
  const { t } = useI18n()
  const nameOf = useRemoteName()
  const [current, setView] = useOutside()
  const [busy, setBusy] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)

  if (!current) return null
  const enabled = current.remote !== null
  const server = chosen ?? current.remote ?? remotes[0]?.id ?? null

  async function save(patch: OutsidePatch) {
    setBusy(true)
    try {
      setView(await platform().engines.setOutside(patch))
    } catch (error) {
      toast.error(t('outside.failed', { reason: commandMessage(error) }))
    } finally {
      setBusy(false)
    }
  }

  const status = current.status
  const tone = STATE_TONE[status.state]
  return (
    <Section title={t('outside.title')} desc={t('outside.desc')}>
      <div data-testid="outside-settings" className="space-y-3">
        {remotes.length === 0 ? (
          <p className="server-hint">
            <Info size={13} aria-hidden="true" />
            <span>{t('outside.needsServer')}</span>
          </p>
        ) : (
          <>
            <Row
              title={t('outside.toggle')}
              desc={t('outside.toggleHint')}
              control={
                <Switch
                  checked={enabled}
                  disabled={busy || !server}
                  data-testid="outside-toggle"
                  aria-label={t('outside.toggle')}
                  onCheckedChange={(value) => void save({ remote: value ? server : null })}
                />
              }
            />
            {remotes.length > 1 && (
              <Row
                title={t('outside.server')}
                control={
                  <Select
                    value={server}
                    testId="outside-server"
                    label={t('outside.server')}
                    disabled={busy}
                    options={remotes.map((remote) => ({ value: remote.id, label: nameOf(remote.id, remote.name), detail: remote.server }))}
                    onChange={(value) => {
                      setChosen(value)
                      if (enabled) void save({ remote: value })
                    }}
                  />
                }
              />
            )}
            {(enabled || status.state !== 'off') && (
              <div className="outside-status" data-testid="outside-status" data-state={status.state}>
                <span className="r-chip" data-tone={tone} role="status">
                  <Radio size={12} aria-hidden="true" /> {t(`outside.state.${status.state}` as I18nKey)}
                </span>
                <span className="text-sm text-[var(--text-muted)]" data-testid="outside-windows">
                  {status.windows.length > 0
                    ? t('outside.inUse', { names: status.windows.map((window) => windowName(window, t)).join(', ') })
                    : status.state === 'online'
                      ? t('outside.notInUse')
                      : null}
                </span>
                {status.state === 'duplicate' && <p className="field-hint w-full">{t('outside.duplicateHint')}</p>}
                {status.state === 'removed' && <p className="field-hint w-full">{t('outside.removedHint')}</p>}
              </div>
            )}
            <Row
              title={t('outside.keepAwake')}
              desc={
                enabled
                  ? `${t('outside.keepAwakeHint')} ${current.onBattery ? t('outside.onBattery') : current.keepingAwake ? t('outside.awakeNow') : ''}`.trim()
                  : t('outside.keepAwakeHint')
              }
              control={
                <Switch
                  checked={current.keepAwake}
                  disabled={busy}
                  data-testid="outside-keep-awake"
                  aria-label={t('outside.keepAwake')}
                  onCheckedChange={(value) => void save({ keepAwake: value })}
                />
              }
            />
            <p className="server-hint">
              <Info size={13} aria-hidden="true" />
              <span>{t('outside.lid')}</span>
            </p>
          </>
        )}
        <OutsideLog log={current.log} />
      </div>
    </Section>
  )
}

function OutsideLog({ log }: { log: OutsideUse[] }) {
  const { t, lang } = useI18n()
  const rows = log.slice(0, 12)
  return (
    <div className="outside-log" data-testid="outside-log">
      <p className="field-label">{t('outside.log')}</p>
      {rows.length === 0 ? (
        <p className="field-hint">{t('outside.logEmpty')}</p>
      ) : (
        <ul>
          {rows.map((entry, index) => (
            <li key={`${entry.at}-${index}`}>
              <time dateTime={entry.at}>
                {new Date(entry.at).toLocaleString(lang === 'es' ? 'es' : 'en', { dateStyle: 'short', timeStyle: 'short' })}
              </time>
              <span>{t(`outside.log.${entry.kind}` as I18nKey, { label: windowName(entry, t) })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
