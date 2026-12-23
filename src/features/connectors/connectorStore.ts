import { create } from 'zustand'
import { LOCAL_ENGINE } from '../../platform/environments'
import { onEngineEvent, type EngineEventMsg, type McpAuthError, type McpConnection, type McpStatus } from '../../services/engine'
import type { LiveStatus } from './connectorModel'

/**
 * Lo que llega por eventos sobre los conectores: el estado vivo de cada
 * servidor (`mcp.status.changed`), el inicio de sesión en curso
 * (`mcp.auth.progress` / `mcp.auth.finished`) y un registro corto de lo que
 * pasó desde que se abrió la app. El registro no es el del Engine: es lo que
 * esta ventana vio, y la pantalla lo dice así.
 *
 * Cada entorno lleva lo suyo: dos pueden tener un conector con el mismo
 * nombre, y lo que le pasa a uno no dice nada del otro.
 */

export type AuthStage = 'discovering' | 'registering' | 'waiting_for_browser' | 'exchanging_code'
export type AuthOutcome = 'signed_in' | 'failed' | 'cancelled' | 'timed_out'

export interface AuthFlow {
  flowId: string
  stage: AuthStage | null
  outcome: AuthOutcome | null
  error?: McpAuthError
}

export interface ConnectorLogEntry {
  at: string
  server: string
  kind: 'status' | 'auth'
  /** `status`: el estado nuevo; `auth`: la etapa o el resultado. */
  value: string
  hint?: string | null
  message?: string | null
}

const LOG_LIMIT = 40

/** What is known of one environment's connectors, by the name of each. */
export interface EnvironmentConnectors {
  live: Record<string, LiveStatus>
  auth: Record<string, AuthFlow>
  log: ConnectorLogEntry[]
  /** Sube con cada evento que cambia algo: las vistas recargan lo que les falta. */
  tick: number
}

interface ConnectorEvents {
  engines: Record<string, EnvironmentConnectors>
  apply: (event: EngineEventMsg) => void
  /** El inicio de sesión que esta ventana empezó (antes del primer evento). */
  startFlow: (engine: string, server: string, flowId: string) => void
  /** Olvida el estado vivo de un servidor quitado. */
  forget: (engine: string, server: string) => void
  /** Deja solo el estado vivo de los servidores que siguen en la lista. */
  prune: (engine: string, servers: readonly string[]) => void
}

const NOTHING: EnvironmentConnectors = { live: {}, auth: {}, log: [], tick: 0 }

/** What one environment told: the one whose list is on screen, never whichever has that name. */
export const connectorsOf = (state: Pick<ConnectorEvents, 'engines'>, engine: string): EnvironmentConnectors => state.engines[engine] ?? NOTHING

const now = () => new Date().toISOString()
const str = (value: unknown) => (typeof value === 'string' ? value : null)

export const useConnectorEvents = create<ConnectorEvents>((set) => {
  const change = (engine: string, next: (own: EnvironmentConnectors) => Partial<EnvironmentConnectors> | null) => set((state) => {
    const own = connectorsOf(state, engine)
    const patch = next(own)
    return patch ? { engines: { ...state.engines, [engine]: { ...own, ...patch } } } : {}
  })
  return {
    engines: {},
    apply: (event) => {
      const engine = event.engine ?? LOCAL_ENGINE
      const payload = (event.payload ?? {}) as Record<string, unknown>
      const name = str(payload.name)
      if (!name) return
      if (event.event === 'mcp.status.changed') {
        const status = str(payload.status) as McpStatus | null
        if (!status) return
        const connection = (payload.connection ?? undefined) as McpConnection | undefined
        change(engine, (own) => ({
          live: { ...own.live, [name]: { status, connection } },
          log: [{ at: str(connection?.changed_at) ?? now(), server: name, kind: 'status' as const, value: status, hint: connection?.hint ?? null, message: connection?.message ?? null }, ...own.log].slice(0, LOG_LIMIT),
          tick: own.tick + 1,
        }))
        return
      }
      if (event.event === 'mcp.auth.progress') {
        const flowId = str(payload.flow_id) ?? ''
        const stage = str(payload.stage) as AuthStage | null
        change(engine, (own) => ({
          auth: { ...own.auth, [name]: { flowId, stage, outcome: null } },
          log: [{ at: now(), server: name, kind: 'auth' as const, value: stage ?? 'progress' }, ...own.log].slice(0, LOG_LIMIT),
        }))
        return
      }
      if (event.event === 'mcp.auth.finished') {
        const flowId = str(payload.flow_id) ?? ''
        const outcome = str(payload.outcome) as AuthOutcome | null
        const error = (payload.error ?? undefined) as McpAuthError | undefined
        change(engine, (own) => ({
          auth: { ...own.auth, [name]: { flowId, stage: own.auth[name]?.stage ?? null, outcome, error } },
          log: [{ at: str(payload.finished_at) ?? now(), server: name, kind: 'auth' as const, value: outcome ?? 'finished', hint: error?.code ?? null }, ...own.log].slice(0, LOG_LIMIT),
          tick: own.tick + 1,
        }))
      }
    },
    // Un flujo rápido puede terminar antes de que vuelva `mcp.auth.start`: lo que ya llegó de ese flujo se conserva.
    startFlow: (engine, server, flowId) => change(engine, (own) => (own.auth[server]?.flowId === flowId ? null : { auth: { ...own.auth, [server]: { flowId, stage: null, outcome: null } } })),
    forget: (engine, server) => change(engine, (own) => {
      if (!(server in own.live)) return null
      const live = { ...own.live }
      delete live[server]
      return { live }
    }),
    prune: (engine, servers) => change(engine, (own) => {
      const keep = new Set(servers)
      if (Object.keys(own.live).every((name) => keep.has(name))) return null
      return { live: Object.fromEntries(Object.entries(own.live).filter(([name]) => keep.has(name))) }
    }),
  }
})

let listening: Promise<unknown> | null = null

/** Una sola suscripción por ventana, desde el arranque: así el registro ve lo que pasa sin la pantalla abierta. */
export function listenConnectorEvents(): void {
  if (listening) return
  listening = onEngineEvent((event) => {
    if (event.event === 'mcp.status.changed' || event.event === 'mcp.auth.progress' || event.event === 'mcp.auth.finished') {
      useConnectorEvents.getState().apply(event)
    }
  }).catch(() => { listening = null })
}

/** Solo para pruebas. */
export function resetConnectorEvents(): void {
  useConnectorEvents.setState({ engines: {} })
}

/** Pide volver a mirar una carpeta (por ejemplo, justo después de confiar en ella). `engine`: el entorno donde está. */
export const useProjectOffersCheck = create<{ root: string | null; engine?: string; nonce: number; check: (root: string, engine?: string) => void }>((set) => ({
  root: null,
  nonce: 0,
  check: (root, engine) => set((state) => ({ root, engine, nonce: state.nonce + 1 })),
}))
