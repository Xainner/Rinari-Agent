/**
 * Las PCs que se ofrecen desde fuera a través de un servidor emparejado (plan
 * «Entornos», E3, D3).
 *
 * Cada servidor con Rinari Gateway lista sus entornos: su propio Engine y las
 * PCs registradas. La app abre una conexión por PC, con el mismo token del
 * servidor y `?environment=<id>`. La lista llega al conectar
 * (`GET /remote/v1/environments`) y cada cambio, como evento
 * `environments.changed` por la conexión con el servidor: no se pregunta cada
 * cierto tiempo. La propia PC no se muestra: se reconoce por el id del Engine
 * de este equipo.
 */

import { createHash } from 'node:crypto'

import type { PcEnvironmentView } from '../../shared/contracts'

export type { PcEnvironmentView } from '../../shared/contracts'

/** Una fila de la lista del Gateway, tal como llega. */
export interface GatewayEnvironment {
  id: string
  name: string
  kind: 'server' | 'pc'
  state: 'online' | 'offline'
  engine_version: string | null
  protocol_version: number | null
  last_seen: number | null
  /** Lo que acepta su subida, en bytes (E6b); `null` con un Gateway que no lo dice. */
  upload_limit_bytes: number | null
}

/**
 * El id de una PC en el grupo de Engines: estable entre arranques y con la
 * forma de un id de servidor emparejado (main solo acepta `local` o un UUID).
 */
export function pcEngineId(remote: string, environment: string): string {
  const hex = createHash('sha256').update(`rinari-pc\n${remote}\n${environment}`).digest('hex')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Las filas válidas de una lista del Gateway; lo que no se entiende se deja fuera. */
export function parseEnvironments(value: unknown): GatewayEnvironment[] {
  const rows = Array.isArray(value) ? value : Array.isArray(record(value)?.environments) ? (record(value)?.environments as unknown[]) : []
  const parsed: GatewayEnvironment[] = []
  for (const raw of rows.slice(0, 200)) {
    const row = record(raw)
    if (!row || typeof row.id !== 'string' || !row.id || row.id.length > 200) continue
    if (row.kind !== 'server' && row.kind !== 'pc') continue
    parsed.push({
      id: row.id,
      name: typeof row.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 80) : row.id,
      kind: row.kind,
      state: row.state === 'online' ? 'online' : 'offline',
      engine_version: typeof row.engine_version === 'string' ? row.engine_version : null,
      protocol_version: typeof row.protocol_version === 'number' ? row.protocol_version : null,
      last_seen: typeof row.last_seen === 'number' ? row.last_seen : null,
      upload_limit_bytes:
        typeof row.upload_limit_bytes === 'number' && row.upload_limit_bytes > 0 ? row.upload_limit_bytes : null,
    })
  }
  return parsed
}

export class PcEnvironments {
  /** Lo último que dijo cada servidor, sin filtrar. */
  private readonly lists = new Map<string, GatewayEnvironment[]>()
  private own: string | null = null

  /** El id del entorno de este equipo: su propia fila no se muestra. */
  setOwn(environmentId: string | null): boolean {
    if (environmentId === this.own) return false
    const before = this.signature()
    this.own = environmentId
    return this.signature() !== before
  }

  /** La lista de un servidor; devuelve si cambió lo que se muestra. */
  apply(remote: string, value: unknown): boolean {
    const before = this.signature()
    this.lists.set(remote, parseEnvironments(value))
    return this.signature() !== before
  }

  /** Un servidor olvidado se lleva sus PCs. */
  forgetRemote(remote: string): boolean {
    const before = this.signature()
    this.lists.delete(remote)
    return this.signature() !== before
  }

  views(): PcEnvironmentView[] {
    const views: PcEnvironmentView[] = []
    for (const [remote, rows] of this.lists) {
      for (const row of rows) {
        if (row.kind !== 'pc' || row.id === this.own) continue
        views.push({
          id: pcEngineId(remote, row.id),
          remote,
          environment_id: row.id,
          name: row.name,
          state: row.state,
          engine_version: row.engine_version,
          last_seen: row.last_seen,
        })
      }
    }
    return views
  }

  /** El límite de subida de cada servidor que lo dice (su propia fila lo lleva). */
  uploadLimits(): Record<string, number> {
    const limits: Record<string, number> = {}
    for (const [remote, rows] of this.lists) {
      const limit = rows.find((row) => row.upload_limit_bytes !== null)?.upload_limit_bytes
      if (limit) limits[remote] = limit
    }
    return limits
  }

  view(engineId: string): PcEnvironmentView | undefined {
    return this.views().find((view) => view.id === engineId)
  }

  engineIds(): string[] {
    return this.views().map((view) => view.id)
  }

  private signature(): string {
    return JSON.stringify(this.views().map((view) => [view.id, view.name, view.state]))
  }
}

/** `GET /remote/v1/environments` con el token del dispositivo. */
export async function fetchEnvironments(
  fetchFn: typeof fetch,
  server: string,
  token: string,
): Promise<GatewayEnvironment[]> {
  const response = await fetchFn(new URL('/remote/v1/environments', server), {
    headers: { authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  // Un Gateway anterior a E3 no tiene la lista: sin PCs.
  if (response.status === 404) return []
  if (!response.ok) throw new Error(`environments list failed (${response.status})`)
  return parseEnvironments(await response.json())
}
