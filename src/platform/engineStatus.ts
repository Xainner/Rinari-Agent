/**
 * Estado del Engine visto por el renderer.
 *
 * Vive aparte del contrato porque lo producen los dos hosts y lo consume
 * `services/engine.ts`; tenerlo aquí evita que el adaptador dependa del
 * servicio o al revés.
 */

export type EngineState =
  | 'stopped'
  | 'starting'
  | 'handshaking'
  | 'ready'
  | 'degraded'
  | 'restarting'
  | 'failed'

export interface EngineStatus {
  state: EngineState
  engine_version: string | null
  protocol_version: number | null
  detail: string | null
  capabilities: Record<string, boolean>
  /** Identidad estable del Engine home; `null` en engines antiguos. */
  home_id?: string | null
  /** El servidor con el que trabaja la app («Conectar a mi servidor»); `null` en este equipo. */
  remote?: { id: string; name: string; server: string } | null
  /** La conexión con la que se llegó a `ready`; cambia con cada Engine nuevo o reconexión. */
  connection?: number | null
  /** De qué Engine del grupo es (plan «Entornos», E2): `local` o el id del servidor. */
  engine?: string
  /** El entorno que dijo su `hello`: id, nombre y si el dueño se lo puso. */
  environment?: { id: string; name: string; name_set: boolean } | null
}
