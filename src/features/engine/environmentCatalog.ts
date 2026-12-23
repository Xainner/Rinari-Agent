import { useCallback, useMemo } from 'react'
import { toast } from 'sonner'
import { LOCAL_ENGINE, contextEngine } from '../../platform/environments'
import { commandMessage, engineApi, type ModelRefreshResult, type ModelSummary, type ProviderSummary } from '../../services/engine'
import { hasSeveralEnvironments, useEnvironments } from '../../stores/environments'
import { useOptionalEngineCommands, useOptionalEngineData } from './EngineContext'
import { sessionResource } from './sessionResource'

interface Lists {
  providers: ProviderSummary[]
  models: ModelSummary[]
}

const NONE: Lists = { providers: [], models: [] }

/** What each environment can answer with, asked again when it says that it changed. */
const catalogs = sessionResource<Lists>({
  home: (engine) => engine,
  about: (event) => event.engine ?? LOCAL_ENGINE,
  touchedBy: ({ event, payload }) => event === 'models.changed'
    || (event === 'model.discovery.completed' && Object.keys(payload.added ?? {}).length > 0),
  ask: async (engine) => {
    const [{ providers }, { models }] = await Promise.all([engineApi.providerList(engine), engineApi.modelList(undefined, undefined, engine)])
    return { providers, models: models.map((model) => ({ ...model, saved: true })) }
  },
  onFailure: (error) => toast.error(commandMessage(error)),
})

export const resetEnvironmentCatalogsForTests = catalogs.resetForTests

export interface EnvironmentCatalog extends Lists {
  /** `false` until it has said: an empty list is not «there are none». */
  known: boolean
  /** Asks its providers what they offer now. */
  discover: () => void
  /** Reads its providers again and keeps the models they added. */
  refresh: () => Promise<ModelRefreshResult>
}

/** The name to show of a model: until its environment has said what it has, a model that is not found is not a missing one. */
export function shownAlias(model: ModelSummary | null, { known }: EnvironmentCatalog): string | null {
  return model?.alias ?? (known ? null : '…')
}

/**
 * The models and the accounts of the environment `engine`. `useCatalog` has the
 * ones of the environment in use and no other; on the board, a conversation of
 * a server stands next to one of this computer, and neither can answer with
 * the models of the other. `null` (nobody knows where it lives): the one in use.
 */
export function useEnvironmentCatalog(engine: string | null): EnvironmentCatalog {
  const commands = useOptionalEngineCommands()
  const data = useOptionalEngineData()
  const several = useEnvironments(hasSeveralEnvironments)
  const other = several && engine !== null && engine !== (data?.catalogEngine ?? contextEngine()) ? engine : ''
  const lists = catalogs.use(other)

  const discover = useCallback(() => {
    if (!other) return void commands?.discoverCatalog()
    catalogs.refresh(other)
    for (const { alias, enabled } of catalogs.get(other)?.providers ?? []) {
      // A turned-off provider gets no call at all (#97).
      if (enabled !== false) void engineApi.modelDiscoveryStart(alias, other).catch(() => undefined)
    }
  }, [commands, other])

  const refresh = useCallback(async () => {
    if (!other && commands) return commands.refreshModels()
    const result = await engineApi.modelRefresh(undefined, true, other || undefined)
    catalogs.refresh(other)
    return result
  }, [commands, other])

  const { models, providers } = (other ? lists : data) ?? NONE
  const known = other ? lists !== undefined : data?.catalogLoaded === true
  return useMemo(() => ({ models, providers, known, discover, refresh }), [models, providers, known, discover, refresh])
}
