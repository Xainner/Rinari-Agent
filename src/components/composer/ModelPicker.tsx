import { useEffect, useState } from 'react'
import { Check, ChevronDown, RefreshCw, Search, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { commandMessage, type ModelRefreshResult, type ModelSummary, type ProviderSummary } from '../../services/engine'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { brandForProvider } from '../../lib/providerBrand'
import ProviderLogo from '../ProviderLogo'
import { cn } from '../../lib/utils'
import { isChatModel, modelDisplayName, modelTechnicalId, providerDisplayName } from '../../lib/modelDisplay'
import { isUnlisted, offersModel, type ModelUse } from '../../lib/modelOffer'
import { SearchClearButton } from '../ui/SearchField'

export interface ModelPickerProps {
  models: ModelSummary[]
  /** Catálogo de proveedores para resolver el logo por alias/endpoint. */
  providers?: ProviderSummary[]
  /** Alias mostrado en el disparador; `null` sin modelo. */
  activeAlias: string | null
  activeModel?: ModelSummary | null
  /** Selección efectiva de esta sesión; el picker no decide default global ni sesión. */
  onUseModel: (model: ModelSummary) => void
  onDiscoverModels: () => void
  /** Vuelve a leer los proveedores y guarda sus modelos nuevos; sin él no se ofrece. */
  onRefreshModels?: () => Promise<ModelRefreshResult>
  onOpenProviders: () => void
  disabled?: boolean
  /** Header de panel: disparador más estrecho. */
  compact?: boolean
  /** Etiqueta cuando el modelo guardado no existe en el catálogo. */
  missingLabel?: string
  /** Cada incremento abre el selector (comando `/model`). */
  openSignal?: number
  /** What the model is picked for. */
  use?: ModelUse
}

const FREE_SUFFIX = '\u0000free'

/** The Engine marks free models from their catalog price (plan 0.4.0 #13). */
export function isFreeModel(model: ModelSummary): boolean {
  return model.capabilities?.pricing === 'free'
}

/** The Engine has no protocol for this model yet (#94): it is listed, not chosen. */
export function unsupportedModel(model: ModelSummary): boolean {
  return model.capabilities?.route_supported === false
}

const baseProvider = (group: string) => (group.endsWith(FREE_SUFFIX) ? group.slice(0, -FREE_SUFFIX.length) : group)

/** Qué contar de un refresco: los alias añadidos y los proveedores que fallaron. */
export function refreshSummary(result: ModelRefreshResult): { added: string[]; failed: string[] } {
  const rows = Object.entries(result.providers)
  return {
    added: rows.flatMap(([, row]) => row.added ?? []),
    failed: rows.filter(([, row]) => row.error).map(([alias, row]) => `${alias}: ${row.error}`),
  }
}

/**
 * Selector de modelo compartido por el Composer y el header de cada panel.
 * Mantiene su propio estado de búsqueda/colapso: escribir en A no afecta a B.
 * No importa `modelUse`, la sesión activa ni el store del board.
 */
export default function ModelPicker({
  models: catalog,
  providers,
  activeAlias,
  activeModel,
  onUseModel,
  onDiscoverModels,
  onRefreshModels,
  onOpenProviders,
  disabled = false,
  compact = false,
  openSignal,
  missingLabel,
  use = 'chat',
}: ModelPickerProps) {
  const { t } = useI18n()
  // Embeddings, voz, imagen o tiempo real no se ofrecen para conversar; el elegido se ve siempre.
  const models = catalog.filter((model) => offersModel(model, use, isChatModel(model)) || model.id === activeModel?.id || (!activeModel && model.alias === activeAlias))
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  useEffect(() => {
    if (!openSignal) return
    setOpen(true)
    setQuery('')
    onDiscoverModels()
    // Solo reacciona al incremento de la señal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal])
  const [collapsedProviders, setCollapsedProviders] = useState<Set<string>>(() => new Set())
  const [refreshing, setRefreshing] = useState(false)

  async function refresh() {
    if (!onRefreshModels || refreshing) return
    setRefreshing(true)
    try {
      const { added, failed } = refreshSummary(await onRefreshModels())
      const names = added.length > 3 ? `${added.slice(0, 3).join(', ')} +${added.length - 3}` : added.join(', ')
      const description = [
        added.length > 0 ? t('composer.refreshModels.added', { names }) : null,
        failed.length > 0 ? t('composer.refreshModels.partial', { providers: failed.join(' · ') }) : null,
      ].filter(Boolean).join(' · ')
      toast(t('composer.refreshModels.done'), { id: 'rinari-model-refresh', description: description || undefined })
    } catch (error) {
      toast.error(t('composer.refreshModels.failed', { detail: commandMessage(error) }), { id: 'rinari-model-refresh' })
    } finally {
      setRefreshing(false)
    }
  }
  // A provider's free models form their own group (plan 0.4.0 #13): «OpenCode Go (gratis)».
  const other = t('composer.otherProvider')
  const groupOf = (model: ModelSummary) => `${model.provider ?? other}${isFreeModel(model) ? FREE_SUFFIX : ''}`
  const providerRecord = (alias: string | null | undefined) =>
    providers?.find((provider) => provider.alias === alias)
  const groupLabel = (group: string) => {
    const alias = baseProvider(group)
    const record = providerRecord(alias)
    const name = record ? providerDisplayName(record) : alias
    return group === alias ? name : t('composer.providerFree', { name })
  }
  const providerGroups = [...new Set(models.map(groupOf))]
  const selectedModel = activeModel ?? models.find((model) => model.alias === activeAlias)
  const activeProvider =
    selectedModel?.provider ?? null
  const activeRecord = providers?.find(provider => provider.id === selectedModel?.provider_id) ?? providerRecord(activeProvider)
  const activeBrand = brandForProvider(activeRecord ?? { alias: activeProvider })
  const normalizedQuery = query.trim().toLowerCase()
  const matchingModels = normalizedQuery
    ? models.filter((model) => [model.alias, model.provider, groupLabel(groupOf(model)), model.provider_model_id, modelDisplayName(model), modelTechnicalId(model)].filter(Boolean).join(' ').toLowerCase().includes(normalizedQuery))
    : models
  const activeEntry = activeModel ?? models.find((model) => model.alias === activeAlias)
  // Chosen and gone from its provider's list: kept as it is, and said.
  const gone = activeEntry ? isUnlisted(models.find((model) => model.id === activeEntry.id) ?? activeEntry) : false
  const label = (activeEntry ? modelDisplayName(activeEntry) : activeAlias) ?? missingLabel ?? t('composer.noModel')

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setQuery(''); onDiscoverModels() } }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title={gone ? `${label}: ${t('models.unlisted')}` : t('composer.chooseModel')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)] transition-colors hover:border-[var(--accent)]/40 hover:text-[var(--text)] disabled:opacity-40',
            compact ? 'max-w-[180px] px-2.5 py-1' : 'max-w-[220px] px-3 py-1.5',
            !activeAlias && missingLabel && 'text-[var(--text-subtle)]',
          )}
        >
          <ProviderLogo brand={activeBrand} size={14} />
          <span className="truncate">{label}</span>
          {gone && <TriangleAlert size={12} role="img" aria-label={t('models.unlisted')} className="shrink-0 text-[var(--warning)]" />}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex min-h-0 w-64 flex-col overflow-hidden p-1.5"
        style={{
          maxHeight: 'min(32rem, var(--radix-popover-content-available-height))',
        }}
      >
        <div className="shrink-0 border-b border-[var(--border)] p-1.5">
          <label className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1.5 focus-within:border-[var(--border-strong)]">
            <Search size={13} aria-hidden="true" className="text-[var(--text-subtle)]" />
            <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('composer.searchModels')} className="min-w-0 flex-1 border-0 bg-transparent text-xs text-[var(--text)] outline-none placeholder:text-[var(--text-subtle)]" />
            <SearchClearButton value={query} onClear={() => setQuery('')} />
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
          {models.length === 0 && (
            <button
              type="button"
              onClick={() => { setOpen(false); onOpenProviders() }}
              className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            >
              {t('composer.noModelsSetup')}
            </button>
          )}
          {models.length > 0 && matchingModels.length === 0 && <p className="px-2.5 py-6 text-center text-xs text-[var(--text-subtle)]">{t('models.noneFound')}</p>}
          {providerGroups.filter((provider) => matchingModels.some((model) => groupOf(model) === provider)).map((provider) => <section key={provider} aria-label={groupLabel(provider)}>
            <h3 className="text-[11px] font-semibold text-[var(--text-subtle)]">
              <button type="button" aria-expanded={Boolean(query.trim()) || !collapsedProviders.has(provider)} onClick={() => setCollapsedProviders((current) => { const next = new Set(current); if (next.has(provider)) next.delete(provider); else next.add(provider); return next })} disabled={Boolean(query.trim())} className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--bg-hover)] disabled:cursor-default">
                <span className="flex size-3.5 shrink-0 items-center justify-center">
                  <ProviderLogo productId={providerRecord(baseProvider(provider))?.product_id} alias={baseProvider(provider)} endpoint={providerRecord(baseProvider(provider))?.endpoint} size={13} />
                </span>
                <span className="flex-1">{groupLabel(provider)}</span>
                <ChevronDown size={13} aria-hidden="true" className={`transition-transform ${!query.trim() && collapsedProviders.has(provider) ? '-rotate-90' : ''}`} />
              </button>
            </h3>
            {(Boolean(query.trim()) || !collapsedProviders.has(provider)) && matchingModels.filter((model) => groupOf(model) === provider).map((model) => (
              <button
                key={model.id}
                type="button"
                disabled={unsupportedModel(model)}
                title={unsupportedModel(model) ? t('composer.unsupportedModelHint') : undefined}
                onClick={() => { setOpen(false); onUseModel(model) }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-[var(--text)]">
                    {modelDisplayName(model)}
                    {unsupportedModel(model) && <span className="r-chip model-unsupported">{t('composer.unsupportedModel')}</span>}
                    {isUnlisted(model) && <span className="r-chip model-unsupported" data-tone="warning">{t('models.unlisted.short')}</span>}
                  </span>
                  <span
                    className="block truncate font-mono text-[11px] text-[var(--text-subtle)]"
                    title={`${model.provider ?? ''} · ${modelTechnicalId(model)}`}
                  >
                    {model.provider ?? ''} · {modelTechnicalId(model)}
                  </span>
                </span>
                {(activeModel ? activeModel.id === model.id : model.active) && (
                  <Check size={14} aria-hidden="true" className="shrink-0 text-[var(--accent-2)]" />
                )}
              </button>
            ))}</section>)}
        </div>
        {(models.length > 0 || onRefreshModels) && (
          <div className="shrink-0 border-t border-[var(--border)] pt-1">
            {onRefreshModels && (
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={refreshing}
                aria-busy={refreshing}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-60"
              >
                <RefreshCw size={13} aria-hidden="true" className={refreshing ? 'animate-spin motion-reduce:animate-none' : ''} />
                {refreshing ? t('composer.refreshingModels') : t('composer.refreshModels')}
              </button>
            )}
            {models.length > 0 && (
              <button
                type="button"
                onClick={() => { setOpen(false); onOpenProviders() }}
                className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              >
                {t('composer.manageModels')}
              </button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
