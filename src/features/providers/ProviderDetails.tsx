import { useEffect, useId, useState, type ReactNode } from 'react'
import { Copy, KeyRound, LoaderCircle, Pencil, PlugZap, Trash2, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { engineApi, commandMessage, type ProviderSummary } from '../../services/engine'
import { platform } from '../../platform'
import { copyErrorText } from '../library/library'
import { useMissingKey } from './useMissingKey'
import { hasTranslation, useI18n, type I18nKey } from '../../i18n'
import ModelCatalog from './ModelCatalog'
import ProviderUsagePanel from './ProviderUsagePanel'
import ProviderAuthPanel from './ProviderAuthPanel'
import ExternalRuntimePanel from './ExternalRuntimePanel'
import ProviderConnectionSettings from './ProviderConnectionSettings'
import { registerProviderModels } from './registerModels'
import type { ProviderTab } from '../../stores/ui'
import { SegTabPill } from '../../components/ui/SegTabPill'

type Tab = 'summary' | 'connection' | 'models' | 'usage' | 'diagnostics'
const TABS: readonly Tab[] = ['summary', 'connection', 'models', 'usage', 'diagnostics']

/** La última prueba de una tarjeta: conectó o no, cuántos modelos y cuánto tardó. */
export interface ProviderTestResult {
  connected: boolean
  detail: string
  models: number
  ms: number
}

const seconds = (ms: number) => (ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1 })

/**
 * Un proveedor abierto (#97 B): Resumen (estado, credencial, cuenta,
 * endpoint, la conexión de su cuenta o CLI y las acciones), Modelos, Uso y
 * límites, y Diagnóstico. Las acciones usan los botones canónicos.
 */
export default function ProviderDetails({
  provider,
  onChanged,
  initialTab,
  test,
  testing,
  onTest,
  onUse,
  onEdit,
  onDelete,
  usage = true,
}: {
  provider: ProviderSummary
  onChanged: () => void
  initialTab?: ProviderTab
  test?: ProviderTestResult
  testing?: boolean
  onTest?: () => void
  onUse?: () => void
  onEdit?: () => void
  onDelete?: () => void
  /** Sin `provider_usage_v1` no hay pestaña de uso. */
  usage?: boolean
}) {
  const { t, lang } = useI18n()
  const tabId = useId()
  const tabs = usage ? TABS : TABS.filter((value) => value !== 'usage')
  const [tab, setTab] = useState<Tab>(initialTab && tabs.includes(initialTab) ? initialTab : 'summary')
  const [diagnostics, setDiagnostics] = useState<Record<string, unknown> | null>(null)
  const [error, setError] = useState('')
  const off = provider.enabled === false
  // Uno con clave que no la tiene aquí llegó de tu biblioteca: la clave no
  // viajó (E7c). Se dice aquí y se ofrece copiarla, en vez de probarlo sin ella.
  const missingKey = provider.auth_method === 'api-key' && !provider.has_credential
  const keyEntry = useMissingKey(provider.alias, missingKey)
  const keySource = keyEntry?.sources[0] ?? null
  const [copying, setCopying] = useState(false)
  async function copyKey() {
    if (!keyEntry || !keySource) return
    setCopying(true)
    try {
      await platform().engines.copySecret({ from: keySource.engine, to: keyEntry.engine, kind: 'provider', key: keyEntry.key })
      toast.success(t('library.connect.copied', { name: provider.alias, where: keyEntry.where }))
      onChanged()
      // Con la clave ya aquí, se vuelve a probar: lo que dijo la prueba de antes ya no vale.
      onTest?.()
    } catch (err) {
      toast.error(copyErrorText(t, err))
    } finally {
      setCopying(false)
    }
  }
  useEffect(() => {
    if (tab !== 'diagnostics') return
    let active = true
    void engineApi.providerDiagnostics(provider.alias).then(value => { if (active) { setDiagnostics(value); setError('') } }).catch(err => { if (active) setError(commandMessage(err)) })
    return () => { active = false }
  }, [provider.alias, tab])

  const credential = provider.auth_method === 'none'
    ? t('providers.authNone')
    : provider.auth_method === 'external-cli'
      ? t('providers.credentialCli')
      : provider.has_credential ? t('providers.credentialOk') : t(missingKey ? 'providers.noKeyHere' : 'providers.noCredential')
  const checked = provider.status_checked_at ? new Date(provider.status_checked_at).toLocaleString(lang) : null
  // Rinari keeps the kind of a list it could not read, never its text.
  const listError = () => {
    const what = t(provider.catalog?.answered_at ? 'providers.list.failed' : 'providers.list.unread')
    const why = `providers.list.why.${provider.catalog?.error}`
    return hasTranslation(why) ? `${what}: ${t(why as I18nKey)}` : what
  }

  return <div className="provider-details">
    <div className="seg-tabs w-fit" role="tablist" aria-label={provider.alias}>
      {tabs.map((value, index) => <button key={value} id={`${tabId}-${value}`} type="button" role="tab" aria-controls={`${tabId}-panel`} tabIndex={tab === value ? 0 : -1} aria-selected={tab === value} className="seg-tab" onClick={() => setTab(value)} onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
        setTab(tabs[next]); (event.currentTarget.parentElement?.children[next] as HTMLElement)?.focus()
      }}>
        {tab === value && <SegTabPill />}
        <span className="relative">{t(`providers.tab.${value}` as I18nKey)}</span>
      </button>)}
    </div>
    <div id={`${tabId}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${tab}`} className="provider-details-panel">
      {tab === 'summary' && <div className="space-y-4">
        <dl className="provider-facts">
          <Fact label={t('providers.fact.type')}>{provider.product_name ?? provider.type}{provider.experimental ? ` · ${t('providers.experimental')}` : ''}</Fact>
          <Fact label={t('providers.fact.credential')}>{credential}</Fact>
          {provider.account_hint && <Fact label={t('providers.fact.account')}>{provider.account_hint}</Fact>}
          {provider.endpoint && <Fact label={t('providers.fact.endpoint')}><span className="provider-fact-mono" title={provider.endpoint}>{provider.endpoint}</span></Fact>}
          {provider.model_count !== undefined && <Fact label={t('providers.fact.models')}>{t(provider.model_count === 1 ? 'providers.savedModelOne' : 'providers.savedModelCount', { n: provider.model_count })}{provider.selectable_count !== undefined && provider.selectable_count !== provider.model_count ? ` · ${t(provider.selectable_count === 1 ? 'providers.selectableOne' : 'providers.selectableCount', { n: provider.selectable_count })}` : ''}</Fact>}
          {provider.catalog && <Fact label={t('providers.fact.list')}>
            {provider.catalog.answered_at ? t('providers.list.read', { when: new Date(provider.catalog.answered_at).toLocaleString(lang) }) : provider.catalog.error ? '' : t('providers.list.never')}
            {provider.catalog.coverage === 'partial' ? ` · ${t('providers.list.partial')}` : ''}
            {provider.catalog.error && <span className="block text-[var(--warning)]">{listError()}</span>}
          </Fact>}
          <Fact label={t('providers.fact.checked')}>{checked ?? t('settings.connection.notChecked')}</Fact>
        </dl>
        {missingKey && (
          <div className="provider-missing-key" data-testid="provider-missing-key">
            <KeyRound size={15} aria-hidden="true" className="provider-missing-key-icon" />
            <div className="min-w-0 flex-1 space-y-2">
              <p>{t(keySource ? 'providers.missingKey.copy' : 'providers.missingKey.type', { where: keySource?.where ?? '' })}</p>
              <div className="flex flex-wrap gap-2">
                {keySource && (
                  <button type="button" className="btn btn-secondary btn-sm" disabled={copying} data-testid="provider-copy-key" onClick={() => void copyKey()}>
                    {copying ? <LoaderCircle size={13} className="r-spin" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                    {t('library.connect.copy', { where: keySource.where })}
                  </button>
                )}
                {onEdit && (
                  <button type="button" className={`btn btn-sm ${keySource ? 'btn-ghost' : 'btn-secondary'}`} onClick={onEdit}>
                    <Pencil size={13} aria-hidden="true" /> {t('providers.missingKey.typeIt')}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {test && !(missingKey && !test.connected) && (
          <p role="status" className="provider-test-result" data-ok={test.connected || undefined}>
            {test.connected
              ? t('providers.testOk', { n: test.models, s: seconds(test.ms) })
              : t('providers.healthFail', { detail: test.detail })}
          </p>
        )}
        {provider.auth_method === 'external-cli' && <div className="space-y-3">
          <ExternalRuntimePanel runtime="claude-cli" providerRef={provider.alias} />
          <p className="field-hint">{t('providers.claudeNoTools')}</p>
          <p className="field-hint">{t('providers.claudeDisconnect')}</p>
        </div>}
        {provider.auth_method === 'oauth' && <ProviderAuthPanel providerAlias={provider.alias} onConnected={() => void registerProviderModels(provider.alias).then(onChanged)} />}
        <div className="provider-actions">
          {onUse && !provider.active && !off && <button type="button" className="btn btn-secondary btn-sm" onClick={onUse}><Zap size={13} aria-hidden="true" /> {t('providers.use')}</button>}
          {onTest && <button type="button" className="btn btn-secondary btn-sm" disabled={testing || off} onClick={onTest}><PlugZap size={13} aria-hidden="true" /> {testing ? t('providers.testing') : t('providers.test')}</button>}
          {onEdit && <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit}><Pencil size={13} aria-hidden="true" /> {t('providers.edit')}</button>}
          <span className="flex-1" />
          {onDelete && <button type="button" className="btn btn-ghost btn-sm provider-delete" onClick={onDelete}><Trash2 size={13} aria-hidden="true" /> {t('providers.delete')}</button>}
        </div>
      </div>}
      {tab === 'connection' && <ProviderConnectionSettings providerId={provider.id} />}
      {tab === 'models' && <ModelCatalog providerAlias={provider.alias} onChanged={onChanged} />}
      {tab === 'usage' && <ProviderUsagePanel providerAlias={provider.alias} />}
      {tab === 'diagnostics' && <div className="space-y-3">
        <p className="field-hint">{t('providers.discoveryHint')}</p>
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        {diagnostics && <dl className="provider-facts">
          {(['product_id', 'endpoint', 'auth_method', 'checked_at'] as const).map(key => <Fact key={key} label={key}><span className="provider-fact-mono">{String(diagnostics[key] ?? '—')}</span></Fact>)}
          {Array.isArray(diagnostics.models) && diagnostics.models.map((model: { id: string; model: string; transport: string }) => <Fact key={model.id} label={model.model}><span className="provider-fact-mono">{model.transport}</span></Fact>)}
        </dl>}
      </div>}
    </div>
  </div>
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>
}
