/**
 * Los entornos que ve la app (plan «Entornos», E2): este equipo y cada
 * servidor emparejado, con su estado de conexión y su nombre.
 *
 * La app trabaja con todos a la vez. La lista de conversaciones los une, el
 * chip del composer elige dónde nace una conversación nueva y Ajustes edita
 * lo de uno a la vez. El enrutado de cada llamada vive en
 * `platform/environments.ts`; aquí está lo que se pinta.
 */

import { useSyncExternalStore } from 'react'
import { create } from 'zustand'

import type { EngineStatus } from '../platform/engineStatus'
import type { EnginesView } from '../../electron/shared/contracts'
import { LOCAL_ENGINE, contextEngine, forgetEngine, onContextEngineChange } from '../platform/environments'

export interface EnvironmentView {
  /** `local` o el id del servidor emparejado: a dónde van sus llamadas. */
  engine: string
  /**
   * El nombre propio: el que el dueño le puso al entorno o, en un servidor, el
   * de su emparejamiento; si ese solo repite la dirección del servidor, el que
   * el entorno dice de sí mismo. `null` en este equipo sin nombre: se muestra
   * «Este equipo» (`environmentLabel`).
   */
  name: string | null
  /** Un servidor o una PC de fuera: el nombre con que se emparejó, tal cual. */
  pairingName?: string | null
  /** El nombre de la máquina, del `hello`. */
  machineName: string | null
  kind: 'local' | 'remote'
  state: EngineStatus['state']
  /** El id del entorno, de su `hello` (`null` hasta que conecte o con un Engine viejo). */
  environmentId: string | null
  /** Solo un servidor: su dirección. */
  server?: string
  /** Una PC que ofrece un servidor (E3): el id de ese servidor. Un servidor no lo tiene. */
  via?: string
  capabilities: Record<string, boolean>
}

interface EnvironmentsState {
  environments: EnvironmentView[]
  /** El entorno propuesto para una conversación nueva (el último elegido en el composer). */
  defaultEngine: string
  /** El elegido en el composer para la conversación que aún no existe. */
  draftEngine: string | null
  /**
   * El que se edita en Ajustes mientras están abiertos; `null` fuera de
   * Ajustes. Lo suelta `ui.ts` al cambiar de vista.
   */
  settingsEngine: string | null
  /** Une lo que dice main: los servidores emparejados y el estado de cada Engine. */
  applyView(view: EnginesView): void
  /** Un cambio de estado de un Engine del grupo. */
  applyStatus(status: EngineStatus): void
  setDraftEngine(engine: string | null): void
  setSettingsEngine(engine: string | null): void
}

/** Un nombre de emparejamiento que solo repite la dirección del servidor no lo eligió nadie. */
function chosenPairingName(base: Partial<EnvironmentView>): string | null {
  if (!base.name) return null
  if (!base.server) return base.name
  try {
    return new URL(base.server).host === base.name ? null : base.name
  } catch {
    return base.name
  }
}

function fromStatus(status: EngineStatus | undefined, base: Partial<EnvironmentView> & { engine: string }): EnvironmentView {
  const environmentName = status?.environment?.name_set ? status.environment.name : null
  const machineName = status?.environment?.name ?? null
  const remote = base.engine !== LOCAL_ENGINE
  return {
    engine: base.engine,
    kind: remote ? 'remote' : 'local',
    // El nombre que le puso el dueño gana; si no, el del emparejamiento. Uno que
    // solo repite la dirección no lo eligió nadie: entonces vale el que el
    // entorno dice de sí mismo, el mismo de sus encargos e informes.
    name: environmentName ?? chosenPairingName(base) ?? (remote ? machineName : null) ?? base.name ?? null,
    pairingName: remote ? (base.name ?? null) : null,
    machineName,
    state: status?.state ?? 'stopped',
    environmentId: status?.environment?.id ?? null,
    server: base.server,
    ...(base.via ? { via: base.via } : {}),
    capabilities: status?.capabilities ?? {},
  }
}

export const useEnvironments = create<EnvironmentsState>((set, get) => ({
  environments: [fromStatus(undefined, { engine: LOCAL_ENGINE })],
  defaultEngine: LOCAL_ENGINE,
  draftEngine: null,
  settingsEngine: null,

  applyView(view) {
    const statuses = new Map((view.statuses ?? []).map((status) => [status.engine ?? LOCAL_ENGINE, status]))
    const previous = new Map(get().environments.map((item) => [item.engine, item]))
    const local = fromStatus(statuses.get(LOCAL_ENGINE) ?? undefined, { engine: LOCAL_ENGINE })
    const servers = new Map(view.remotes.map((remote) => [remote.id, remote]))
    const entries = [
      ...view.remotes.map((remote) => ({ engine: remote.id, name: remote.name, server: remote.server })),
      // Las PCs que un servidor ofrece desde fuera (E3): entornos como los demás.
      ...(view.pcs ?? []).map((pc) => ({ engine: pc.id, name: pc.name, server: servers.get(pc.remote)?.server, via: pc.remote })),
    ]
    const remotes = entries.map((entry) => {
      const known = previous.get(entry.engine)
      const status = statuses.get(entry.engine)
      const next = fromStatus(status, entry)
      // Sin estado nuevo en esta vista, se conserva el último conocido.
      return status || !known ? next : { ...next, state: known.state, capabilities: known.capabilities }
    })
    for (const id of previous.keys()) {
      if (id !== LOCAL_ENGINE && !remotes.some((remote) => remote.engine === id)) forgetEngine(id)
    }
    const environments = [local, ...remotes]
    const valid = new Set(environments.map((item) => item.engine))
    set({
      environments,
      defaultEngine: valid.has(view.active) ? view.active : LOCAL_ENGINE,
      draftEngine: get().draftEngine && valid.has(get().draftEngine as string) ? get().draftEngine : null,
      settingsEngine: get().settingsEngine && valid.has(get().settingsEngine as string) ? get().settingsEngine : get().settingsEngine && LOCAL_ENGINE,
    })
  },

  applyStatus(status) {
    const engine = status.engine ?? LOCAL_ENGINE
    const environments = get().environments
    const index = environments.findIndex((item) => item.engine === engine)
    if (index < 0) return // un servidor recién emparejado llega con la próxima vista
    const current = environments[index]
    const pairingName = current.kind === 'remote' ? (current.pairingName ?? undefined) : undefined
    const next = fromStatus(status, { engine, name: pairingName, server: current.server, via: current.via })
    const copy = [...environments]
    copy[index] = next
    set({ environments: copy })
  },

  setDraftEngine(engine) {
    set({ draftEngine: engine })
  },

  setSettingsEngine(engine) {
    set({ settingsEngine: engine })
  },
}))

/**
 * The environment of what a screen shows: the one being edited in Settings or,
 * anywhere else, the one its calls go to. Settings knows it while it draws;
 * the calls follow once it has drawn.
 */
export function useShownEngine(): string {
  const editing = useEnvironments((state) => state.settingsEngine)
  const context = useSyncExternalStore(onContextEngineChange, contextEngine)
  return editing ?? context
}

/**
 * An environment that is ready and was not: what its Rinari only kept in memory
 * for this app may be gone, and what changed meanwhile had nobody to tell it to.
 */
export function onEnvironmentReady(listener: (engine: string) => void): () => void {
  return useEnvironments.subscribe((state, before) => {
    if (state.environments === before.environments) return
    const wasReady = new Set(before.environments.filter((item) => item.state === 'ready').map((item) => item.engine))
    for (const item of state.environments) if (item.state === 'ready' && !wasReady.has(item.engine)) listener(item.engine)
  })
}

/** El entorno `engine`, si existe. */
export function environmentOf(engine: string | null | undefined): EnvironmentView | undefined {
  const id = engine || LOCAL_ENGINE
  return useEnvironments.getState().environments.find((item) => item.engine === id)
}

/** ¿Hay más de un entorno? Solo entonces se pintan distintivos y chips. */
export function hasSeveralEnvironments(state: Pick<EnvironmentsState, 'environments'>): boolean {
  return state.environments.length > 1
}

/** Lo que se muestra de un entorno: su nombre, «Este equipo» o la dirección del servidor. */
export function environmentLabel(environment: EnvironmentView | undefined, thisComputer: string): string {
  if (!environment) return thisComputer
  if (environment.name) return environment.name
  if (environment.kind === 'local') return thisComputer
  try {
    return environment.server ? new URL(environment.server).host : (environment.machineName ?? environment.engine)
  } catch {
    return environment.machineName ?? environment.engine
  }
}

/**
 * M-9 (ronda 0.4.5): un servidor emparejado antes del #144 se guardó con su
 * dirección como nombre («192.168.0.26:18751»). Donde se nombra, vale el
 * nombre que el entorno dice de sí mismo, como en el resto de la app.
 */
export function useRemoteName(): (id: string, saved: string) => string {
  const environments = useEnvironments((state) => state.environments)
  return (id, saved) => {
    const environment = environments.find((item) => item.engine === id)
    return environment?.name ?? saved
  }
}
