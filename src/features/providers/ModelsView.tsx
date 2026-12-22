import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, Search, X } from 'lucide-react'
import { useI18n } from '../../i18n'
import { engineApi, onEngineEvent, type ModelSummary, type ProviderSummary } from '../../services/engine'
import { Section } from '../../components/settings/parts'
import ProviderLogo from '../../components/ProviderLogo'
import ModelCatalog, { modelMatches } from './ModelCatalog'
import type { CatalogLists } from './ProvidersView'

/**
 * Ajustes > Modelos: un buscador y un grupo plegable por proveedor.
 *
 * Con varios proveedores la lista era una columna interminable (143 modelos
 * del dueño, 15-dic). Ahora solo se abre el proveedor del modelo en uso; al
 * buscar, quedan los proveedores con coincidencias, abiertos y filtrados.
 */
export default function ModelsView({
  providers,
  lists = 'known',
  onChanged,
  onAddProvider,
}: {
  providers: ProviderSummary[]
  lists?: CatalogLists
  onChanged: () => void
  onAddProvider: () => void
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  // Todos los modelos guardados, también los de un proveedor apagado: para
  // contar, saber cuál está en uso y qué grupos tienen coincidencias.
  const [models, setModels] = useState<ModelSummary[] | null>(null)
  const [opened, setOpened] = useState<Record<string, boolean>>({})

  const reload = useCallback(async () => {
    try {
      setModels((await engineApi.modelList(undefined, true)).models)
    } catch {
      setModels((current) => current ?? [])
    }
  }, [])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    void onEngineEvent((event) => {
      if (event.event === 'models.changed') void reload()
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    })
    return () => { disposed = true; stop?.() }
  }, [reload])

  const needle = query.trim()
  const groups = useMemo(() => {
    const ordered = [...providers.filter((p) => p.enabled !== false), ...providers.filter((p) => p.enabled === false)]
    return ordered.map((provider) => {
      const own = (models ?? []).filter((model) => model.provider_id === provider.id)
      const active = own.find((model) => model.active)
      const matches = needle ? own.filter((model) => modelMatches(model, needle)).length : own.length
      return { provider, count: models ? own.length : provider.model_count, active, matches }
    })
  }, [providers, models, needle])

  if (lists !== 'known') return lists === 'loading' ? <div className="h-24 motion-safe:animate-pulse" aria-busy="true" /> : null
  if (providers.length === 0) {
    return (
      <div className="space-y-4">
        <Section title={t('providers.models')}>
          <p className="text-sm text-[var(--text-subtle)]">{t('wizard.welcome')}</p>
          <button
            type="button"
            onClick={onAddProvider}
            className="btn btn-primary btn-sm"
          >
            {t('providers.add')}
          </button>
        </Section>
      </div>
    )
  }

  const shown = needle && models ? groups.filter((group) => group.matches > 0) : groups
  const total = models?.length
  return (
    <div className="space-y-4" data-testid="models-view">
      <div className="models-toolbar">
        <label className="models-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery('') } }}
            placeholder={t('models.searchPlaceholder')}
            aria-label={t('models.search')}
            data-testid="models-search"
          />
          {query && (
            <button type="button" className="btn btn-quiet btn-icon btn-xs" aria-label={t('models.searchClear')} onClick={() => setQuery('')}>
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </label>
        {total !== undefined && (
          <span className="models-total" aria-live="polite">
            {t(providers.length === 1 ? 'models.totalOne' : 'models.total', { n: total, p: providers.length })}
          </span>
        )}
      </div>

      {needle && models && shown.length === 0 && (
        <p className="models-none" role="status">{t('models.noMatch', { q: needle })}</p>
      )}

      <div className="provider-list">
        {shown.map(({ provider, count, active, matches }) => {
          // Sin elegir: abierto el del modelo en uso (o el único). Buscando, todos los que coinciden.
          const isOpen = needle ? true : opened[provider.id] ?? (Boolean(active) || providers.length === 1)
          const off = provider.enabled === false
          return (
            <section
              key={provider.id}
              className="settings-card provider-card model-group"
              data-open={isOpen || undefined}
              data-off={off || undefined}
              data-testid="model-group"
            >
              <h2 className="provider-card-head">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  disabled={Boolean(needle)}
                  onClick={() => setOpened((state) => ({ ...state, [provider.id]: !isOpen }))}
                  className="provider-card-open"
                >
                  <span className="provider-card-logo"><ProviderLogo productId={provider.product_id} alias={provider.alias} endpoint={provider.endpoint} size={22} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="provider-card-name">
                      <span className="truncate">{provider.alias}</span>
                      {off && <span className="r-chip provider-chip">{t('providers.disabled')}</span>}
                    </span>
                    <span className="provider-card-meta">
                      {needle
                        ? t('models.matches', { n: matches, total: count ?? matches })
                        : count !== undefined && t(count === 1 ? 'providers.savedModelOne' : 'providers.savedModelCount', { n: count })}
                      {active && <> · {t('models.inUse', { name: active.alias })}</>}
                    </span>
                  </span>
                  {!needle && <ChevronDown size={16} aria-hidden="true" className="provider-card-chevron" />}
                </button>
              </h2>
              {isOpen && (
                <div className="provider-card-body">
                  <ModelCatalog providerAlias={provider.alias} onChanged={() => { onChanged(); void reload() }} query={needle} />
                </div>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
