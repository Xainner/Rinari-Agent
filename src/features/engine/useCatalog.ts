import { capabilitiesOf } from './capabilities'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  commandMessage,
  engineApi,
  onEngineEvent,
  type ModelRefreshResult,
  type ModelSummary,
  type ProviderSummary,
} from '../../services/engine'
import { translate } from '../../i18n'
import { LOCAL_ENGINE, contextEngine } from '../../platform/environments'
import { useUIStore } from '../../stores/ui'

/**
 * CatalogState: proveedores y modelos. Degradado independiente — un fallo
 * aquí nunca bloquea el shell; la sección se reintenta por separado.
 *
 * Es el catálogo del entorno en uso: dos entornos pueden tener el mismo alias
 * con otra cuenta o sin clave, así que lo que diga otro no cuenta aquí.
 */
export function useCatalog() {
  const [providers, setProviders] = useState<ProviderSummary[]>([])
  const [models, setModels] = useState<ModelSummary[]>([])
  const [catalogLoaded, setCatalogLoaded] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const providersRef = useRef<ProviderSummary[]>([])
  /** The environment the lists came from: it can lag behind the one in use. */
  const [catalogEngine, setCatalogEngine] = useState<string | null>(null)
  const shownOf = useRef<string | null>(null)
  /** The revision of the list on screen (`model_catalog_v1`), and whose it is. */
  const revision = useRef<{ engine: string; value: number } | null>(null)

  const refreshRef = useRef<(discover?: boolean, sinceShown?: boolean) => Promise<void>>(async () => {})
  // What a provider offers is saved by the Engine (#93): a discovery that
  // added models, or any change, reloads the saved list. Nothing is listed
  // «sin guardar» any more.
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    void onEngineEvent((event) => {
      if ((event.engine ?? LOCAL_ENGINE) !== contextEngine()) return
      if (event.event === 'models.changed') void refreshRef.current(false, true)
      if (event.event === 'model.discovery.completed') {
        const added = event.payload.added as Record<string, string[]> | undefined
        if (added && Object.keys(added).length > 0) {
          void refreshRef.current(false)
          // «OpenCode Go: 2 modelos nuevos» (#93): the start-up discovery saved them.
          const lang = useUIStore.getState().lang
          for (const [provider, aliases] of Object.entries(added)) {
            if (aliases.length > 0) toast(translate(lang, aliases.length === 1 ? 'models.newOne' : 'models.new', { provider, n: aliases.length }))
          }
        }
      }
      if (event.event === 'model.discovery.failed') {
        // A provider turned off (or removed) while its discovery was running
        // is no catalog problem: its late failure is dropped.
        const alias = typeof event.payload.provider === 'string' ? event.payload.provider : null
        const known = alias ? providersRef.current.find((item) => item.alias === alias) : undefined
        if (alias && (!known || known.enabled === false)) return
        const error = event.payload.error as { message?: string } | undefined
        setCatalogError(error?.message ?? translate(useUIStore.getState().lang, 'models.discoveryFailed'))
      }
    }).then((stop) => {
      if (disposed) stop()
      else unlisten = stop
    })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  // `sinceShown`: the list is only sent again when it changed.
  const refreshCatalog = useCallback(async (discover = true, sinceShown = false): Promise<void> => {
    const from = contextEngine()
    // The one in use may change while it answers: that answer is not about it.
    const inUse = () => contextEngine() === from
    try {
      const known = sinceShown && revision.current?.engine === from && (await capabilitiesOf(from)).model_catalog_v1 ? revision.current.value : undefined
      const [p, m] = await Promise.all([engineApi.providerList(from), engineApi.modelList(undefined, undefined, from, known)])
      if (!inUse()) return
      shownOf.current = from
      setCatalogEngine(from)
      providersRef.current = p.providers
      setProviders(p.providers)
      if (!m.unchanged) setModels(m.models.map((model) => ({ ...model, saved: true })))
      revision.current = typeof m.revision === 'number' ? { engine: from, value: m.revision } : null
      setCatalogError(null)
      if (discover) {
        // A turned-off provider gets no call at all (#97).
        for (const provider of p.providers.filter((item) => item.enabled !== false)) {
          void engineApi.modelDiscoveryStart(provider.alias, from).then((job) => {
            if (job.added && Object.keys(job.added).length > 0) void refreshRef.current(false)
          }).catch((err: unknown) => { if (inUse()) setCatalogError(commandMessage(err)) })
        }
      }
    } catch (err) {
      if (!inUse()) return
      // Catálogo degradado, nunca bloqueo del shell: el engine sigue usable
      // y la sección se puede reintentar de forma independiente.
      setCatalogError(commandMessage(err))
      toast.error(commandMessage(err))
      // What was on screen stays, unless it belongs to another environment:
      // its models cannot be picked here.
      if (shownOf.current !== null && shownOf.current !== from) {
        shownOf.current = null
        setCatalogEngine(null)
        providersRef.current = []
        setProviders([])
        setModels([])
      }
    } finally {
      if (inUse()) setCatalogLoaded(true)
    }
  }, [])
  refreshRef.current = refreshCatalog

  // Coming back to the window: what changed meanwhile, if anything did.
  useEffect(() => {
    const onFocus = () => {
      const from = contextEngine()
      const shown = revision.current
      if (shown?.engine !== from) return
      void capabilitiesOf(from).then(async (capabilities) => {
        if (!capabilities.model_catalog_v1) return
        const result = await engineApi.modelList(undefined, undefined, from, shown.value)
        if (!result.unchanged) await refreshRef.current(false)
      }).catch(() => { /* it is read again with the next change */ })
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  /**
   * Re-reads every provider: availability, capabilities and context windows
   * of the saved models, plus the models a provider started offering, which
   * are saved. The list is reloaded when it finishes.
   */
  const refreshModels = useCallback(async (): Promise<ModelRefreshResult> => {
    const result = await engineApi.modelRefresh(undefined, true)
    await refreshCatalog(false)
    return result
  }, [refreshCatalog])

  return {
    providers,
    models,
    catalogEngine,
    catalogLoaded,
    catalogError,
    refreshCatalog,
    discoverCatalog: () => refreshCatalog(true),
    refreshModels,
  }
}

export type Catalog = ReturnType<typeof useCatalog>
