import { isUnlisted } from '../../lib/modelOffer'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Brain, ChevronDown, Eye, EyeOff, FlaskConical, LoaderCircle, Pencil, RefreshCw, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  commandMessage,
  engineApi,
  onEngineEvent,
  type ModelSummary,
} from '../../services/engine'
import { useI18n } from '../../i18n'
import { useConfirm } from '../../components/ui/useConfirm'
import { inputClass } from '../../components/settings/parts'
import { modelTestText } from './modelTestText'
import { registerProviderModels } from './registerModels'
import { ModelOutputCap } from './ProviderConnectionSettings'

/**
 * Los modelos de un proveedor (#92, #93). Lo que el proveedor anuncia ya está
 * guardado: no hay «Guardar». Cada modelo es una fila de solo lectura con
 * «Editar» (alias y máximo de salida), «Usar», «Probar» y «Quitar»; quitar lo
 * oculta y «Ocultos (n)» lo recupera. La lista se recarga sola con
 * `models.changed`. Compartido entre Ajustes y el wizard.
 *
 * Con `choice`, «Usar» no cambia el modelo activo del Engine: marca la
 * elección, que el wizard aplica al continuar. Ahí también se elige solo
 * (hallazgo del primer uso): el modelo que se vuelve a mostrar o que pasa la
 * prueba, el único del proveedor, y el nuevo alias si se renombra el elegido.
 * Con uno elegido, la lista queda plegada tras «Ver los N modelos».
 *
 * Filas de una línea (15-dic): nombre, ID real si difiere, contexto y lo que
 * sabe hacer; «Usar», «Probar», «Editar» y «Quitar» al pasar el ratón o con
 * el foco (en el asistente, siempre). `query` filtra desde Ajustes > Modelos;
 * sin él, un proveedor con muchos modelos trae su propio buscador.
 */
export default function ModelCatalog({
  providerAlias,
  onChanged,
  choice,
  query,
}: {
  providerAlias: string
  onChanged: () => void
  choice?: { chosen: string | null; onChoose: (alias: string | null) => void }
  query?: string
}) {
  const { t, lang } = useI18n()
  const [ownQuery, setOwnQuery] = useState('')
  const [saved, setSaved] = useState<ModelSummary[] | null>(null)
  const [hidden, setHidden] = useState<string[]>([])
  const [showHidden, setShowHidden] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const confirm = useConfirm()
  const savingFirst = useRef(false)
  // El ID del modelo que se acaba de volver a mostrar: se elige al llegar.
  const shown = useRef<string | null>(null)
  // El alias nuevo del elegido, hasta que la lista recargada lo traiga.
  const renamed = useRef<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const [listed, hiddenList] = await Promise.all([
        engineApi.modelList(providerAlias, true),
        engineApi.modelHiddenList(providerAlias).catch(() => ({ hidden: [] as string[] })),
      ])
      setSaved(listed.models)
      setHidden(Array.isArray(hiddenList?.hidden) ? hiddenList.hidden : [])
    } catch (err) {
      setSaved((current) => current ?? [])
      toast.error(commandMessage(err))
    }
  }, [providerAlias])

  useEffect(() => { void reload() }, [reload])
  // Every list reloads on its own when models change (#93).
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
  // A provider just added has nothing yet: its models are being saved.
  useEffect(() => {
    if (saved === null || saved.length > 0 || savingFirst.current) return
    savingFirst.current = true
    setRefreshing(true)
    void registerProviderModels(providerAlias).then(() => reload()).finally(() => setRefreshing(false))
  }, [saved, providerAlias, reload])

  const chosen = choice?.chosen ?? null
  const onChoose = choice?.onChoose
  useEffect(() => {
    if (!onChoose || saved === null) return
    const back = shown.current ? saved.find((model) => model.provider_model_id === shown.current) : undefined
    if (back) {
      shown.current = null
      if (back.alias !== chosen) onChoose(back.alias)
      return
    }
    if (renamed.current && saved.some((model) => model.alias === renamed.current)) renamed.current = null
    // Un elegido que ya no está (quitado) deja de estarlo; el único, se elige.
    if (chosen && chosen !== renamed.current && !saved.some((model) => model.alias === chosen)) onChoose(null)
    else if (!chosen && saved.length === 1) onChoose(saved[0].alias)
  }, [saved, chosen, onChoose])

  const act = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key)
    try {
      await work()
      await reload()
      onChanged()
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(null)
    }
  }
  const useModel = (ref: string) => {
    if (choice) { choice.onChoose(ref); return }
    void act(`use:${ref}`, () => engineApi.modelUse(ref, providerAlias))
  }
  const testModel = async (ref: string) => {
    setBusy(`test:${ref}`)
    try {
      const result = await engineApi.modelTest(ref, providerAlias)
      const said = modelTestText(result, t)
      toast[said.tone](said.text)
      // Probado y funcionando: en el asistente, es el que queda elegido.
      if (result.ok && onChoose) onChoose(ref)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(null)
    }
  }
  const removeModel = async (model: ModelSummary) => {
    const sure = await confirm.ask({
      title: t('models.removeTitle', { alias: model.alias }),
      body: t('models.removeBody'),
      confirmLabel: t('providers.modelRemove'),
      cancelLabel: t('common.cancel'),
    })
    if (sure) void act(`rm:${model.alias}`, () => engineApi.modelRemove(model.alias, providerAlias))
  }
  const refresh = async () => {
    setRefreshing(true)
    try {
      await registerProviderModels(providerAlias)
      await reload()
      onChanged()
    } finally {
      setRefreshing(false)
    }
  }

  if (saved === null) return <div className="h-20 rounded-[var(--r-md)] bg-[var(--bg-active)] motion-safe:animate-pulse" aria-busy="true" />
  // En el asistente, el elegido va primero; con él a la vista, el resto se pliega.
  const chosenRow = choice && chosen ? saved.find((model) => model.alias === chosen) : undefined
  // En Ajustes, el modelo en uso va primero.
  const activeRow = !choice ? saved.find((model) => model.active) : undefined
  const first = chosenRow ?? activeRow
  const ordered = first ? [first, ...saved.filter((model) => model !== first)] : saved
  const folds = Boolean(chosenRow) && saved.length > 1
  const ownSearch = query === undefined && !folds && saved.length > SEARCH_FROM
  const needle = (query ?? (ownSearch ? ownQuery : '')).trim()
  const filtered = needle ? ordered.filter((model) => modelMatches(model, needle)) : ordered
  // En Ajustes > Modelos, un proveedor abierto enseña los primeros; el resto, tras «Ver los N modelos».
  const previews = query !== undefined && !needle && !choice && saved.length > PREVIEW_ROWS
  const rows = folds && !showAll ? [chosenRow!] : previews && !showAll ? filtered.slice(0, PREVIEW_ROWS) : filtered
  return (
    <div className="space-y-2" data-testid="model-catalog" data-choice={choice ? '' : undefined}>
      <div className="model-catalog-bar">
        {ownSearch ? (
          <label className="models-search is-small">
            <Search size={13} aria-hidden="true" />
            <input type="search" spellCheck={false} value={ownQuery} onChange={(event) => setOwnQuery(event.target.value)} placeholder={t('models.searchPlaceholder')} aria-label={t('models.search')} />
          </label>
        ) : query === undefined ? <span className="model-catalog-count">{t(saved.length === 1 ? 'providers.savedModelOne' : 'providers.savedModelCount', { n: saved.length })}</span> : <span />}
        <button type="button" onClick={() => void refresh()} disabled={refreshing} className="btn btn-quiet btn-sm" title={t('providers.modelRefreshNote')}>
          {refreshing ? <LoaderCircle size={13} className="motion-safe:animate-spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />}
          {refreshing ? t('providers.refreshing') : t('providers.refresh')}
        </button>
      </div>

      {saved.length === 0 && (
        <p className="text-sm text-[var(--text-subtle)]" role="status">{refreshing ? t('models.saving') : t('providers.noDiscovered')}</p>
      )}
      {needle && saved.length > 0 && filtered.length === 0 && (
        <p className="models-none" role="status">{t('models.noMatch', { q: needle })}</p>
      )}

      {rows.map((model) => {
        const active = choice ? choice.chosen === model.alias : model.active
        const context = model.capabilities?.max_context_tokens
        const unlisted = isUnlisted(model)
        const unavailable = !unlisted && model.availability === 'unavailable'
        return (
          <div key={model.id} className="model-row" data-testid="model-row" data-active={active || undefined} data-unavailable={unavailable || undefined} data-editing={editing === model.id || undefined}>
            <div className="model-row-line">
              <span className="model-row-main">
                <span className="model-row-name">{model.alias}</span>
                {model.provider_model_id !== model.alias && <span className="model-row-id">{model.provider_model_id}</span>}
              </span>
              <span className="model-row-caps">
                {active && <span className="r-chip" data-tone="accent">{t('providers.active')}</span>}
                {unlisted && <span className="r-chip" data-tone="warning">{t('models.unlisted')}</span>}
                {unavailable && <span className="r-chip" data-tone="warning">{t('models.unavailable')}</span>}
                {typeof context === 'number' && <span className="model-row-context" title={t('providers.contextTokens', { n: context.toLocaleString(lang) })}>{shortTokens(context)}</span>}
                {model.capabilities?.vision === true && <span className="model-row-cap" title={t('providers.visionCapability')}><Eye size={13} aria-label={t('providers.visionCapability')} /></span>}
                {model.capabilities?.reasoning_effort === true && <span className="model-row-cap" title={t('providers.reasoningCapability')}><Brain size={13} aria-label={t('providers.reasoningCapability')} /></span>}
              </span>
              <span className="model-row-actions">
                {!active && model.selectable !== false && <button type="button" onClick={() => useModel(model.alias)} disabled={busy !== null} className="btn btn-secondary btn-xs">{t('providers.modelUse')}</button>}
                <button type="button" onClick={() => void testModel(model.alias)} disabled={busy !== null} className="btn btn-quiet btn-icon btn-xs" aria-label={t('providers.modelTest')} title={t('providers.modelTest')}>
                  {busy === `test:${model.alias}` ? <LoaderCircle size={13} className="motion-safe:animate-spin" aria-hidden="true" /> : <FlaskConical size={13} aria-hidden="true" />}
                </button>
                <button type="button" className="btn btn-quiet btn-icon btn-xs" aria-expanded={editing === model.id} aria-label={t('models.edit')} title={t('models.edit')} onClick={() => setEditing(editing === model.id ? null : model.id)}>
                  <Pencil size={13} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => void removeModel(model)} disabled={busy !== null} className="btn btn-quiet btn-icon btn-xs model-row-remove" aria-label={t('providers.modelRemove')} title={t('providers.modelRemove')}>
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </span>
            </div>
            {editing === model.id && (
              <ModelEditor
                model={model}
                providerAlias={providerAlias}
                onDone={(alias) => {
                  if (onChoose && chosen === model.alias) { renamed.current = alias; onChoose(alias) }
                  setEditing(null)
                  void reload()
                  onChanged()
                }}
                onCancel={() => setEditing(null)}
              />
            )}
          </div>
        )
      })}

      {(folds || previews) && (
        <button type="button" className="btn btn-quiet btn-sm model-catalog-more" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)} data-testid="model-catalog-more">
          <ChevronDown size={13} aria-hidden="true" className={showAll ? 'rotate-180' : undefined} />
          {showAll ? t(folds ? 'models.onlyChosen' : 'models.showFewer') : t('models.showAll', { n: saved.length })}
        </button>
      )}

      {hidden.length > 0 && (
        <div className="model-hidden">
          <button type="button" className="btn btn-quiet btn-sm" aria-expanded={showHidden} onClick={() => setShowHidden((value) => !value)}>
            <EyeOff size={12} aria-hidden="true" /> {t('models.hidden', { n: hidden.length })}
          </button>
          {showHidden && (
            <ul className="mt-2 space-y-1" data-testid="hidden-models">
              {hidden.map((id) => (
                <li key={id} className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate font-mono text-[var(--text-muted)]">{id}</span>
                  <button type="button" className="btn btn-quiet btn-xs" disabled={busy !== null} onClick={() => { if (onChoose) shown.current = id; void act(`show:${id}`, () => engineApi.modelUnhide(providerAlias, id)) }}>
                    <Eye size={12} aria-hidden="true" /> {t('models.show')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {confirm.dialog}
    </div>
  )
}

/** Desde cuántos modelos un proveedor trae su propio buscador. */
const SEARCH_FROM = 10
/** Cuántos enseña un proveedor abierto en Ajustes > Modelos antes de «Ver los N modelos». */
const PREVIEW_ROWS = 8

/** El modelo coincide con lo buscado: por alias o por ID real, sin mayúsculas ni tildes. */
export function modelMatches(model: Pick<ModelSummary, 'alias' | 'provider_model_id'>, query: string): boolean {
  const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const words = fold(query).split(/\s+/).filter(Boolean)
  const haystack = fold(`${model.alias} ${model.provider_model_id}`)
  return words.every((word) => haystack.includes(word))
}

/** 200000 → «200k», 1048576 → «1M»: el detalle va en el título. */
function shortTokens(n: number): string {
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(n % 1_000_000 >= 100_000 ? 1 : 0))}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(n)
}

/** «Editar»: el alias (Enter guarda, Esc cancela) y el máximo de salida (#92, #96). */
function ModelEditor({ model, providerAlias, onDone, onCancel }: { model: ModelSummary; providerAlias: string; onDone: (alias: string) => void; onCancel: () => void }) {
  const { t } = useI18n()
  const [alias, setAlias] = useState(model.alias)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    const next = alias.trim()
    if (!next || next === model.alias) { onCancel(); return }
    setBusy(true)
    setError('')
    try {
      await engineApi.modelAlias(model.alias, next, providerAlias)
      toast.success(t('adv.saved'))
      onDone(next)
    } catch (err) {
      setError(commandMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="model-editor" data-testid="model-editor">
      <label className="adv-field" data-invalid={error ? true : undefined}>
        <span>{t('providers.modelAlias')}</span>
        <input autoFocus className={inputClass} value={alias} onChange={(event) => setAlias(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter') void save()
          if (event.key === 'Escape') onCancel()
        }} />
        {error && <small role="alert">{error}</small>}
      </label>
      <ModelOutputCap modelId={model.id} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void save()}>{t('providers.save')}</button>
      </div>
    </div>
  )
}
