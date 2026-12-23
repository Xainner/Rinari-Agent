import { createContext, useContext, useMemo } from 'react'
import type { AgencyAgent, AgencyStatus, AgencyTeam } from './types'

/**
 * Los agentes y equipos de la Agency que `useAgency` ya tiene en `App`, para
 * lo que vive lejos de esa pantalla (las vistas del panel lateral de una
 * oficina). No pide nada al Engine por su cuenta.
 */
export interface AgencyData {
  agents: AgencyAgent[]
  teams: AgencyTeam[]
  /** Quién trabaja y quién espera (por conversación con `agency_audit_v1`). */
  status?: AgencyStatus | null
  /** «Detener a todos» paró la Agency de este perfil (D-32). */
  halted?: boolean
  /** Where they live: what is asked about them goes there, whatever is in use. */
  engine?: string
  reload: () => void | Promise<void>
}

const EMPTY: AgencyData = { agents: [], teams: [], status: null, halted: false, reload: () => undefined }

export const AgencyDataContext = createContext<AgencyData>(EMPTY)

export function useAgencyData(): AgencyData {
  return useContext(AgencyDataContext)
}

/**
 * The environment of the agents and teams on screen, as the last argument of a
 * call: `[]` while nobody knows it, so nothing new is sent. `given`: for what
 * stands outside the provider.
 */
export function useAgencyWhere(given?: string): [engine: string] | [] {
  const data = useAgencyData()
  const engine = given ?? data.engine
  return useMemo(() => (engine ? [engine] : []), [engine])
}

/**
 * La oficina de un equipo usa el mismo panel lateral que una conversación
 * (Recado, Pizarra, Ficha): su disposición se guarda con esta clave, que no es
 * una sesión del Engine.
 */
const OFFICE_PREFIX = 'office:'
export function officeDockKey(teamId: string): string {
  return `${OFFICE_PREFIX}${teamId}`
}
export function teamIdOfDockKey(key: string): string | null {
  return key.startsWith(OFFICE_PREFIX) ? key.slice(OFFICE_PREFIX.length) : null
}
