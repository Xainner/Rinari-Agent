/**
 * Copiar una clave a otro entorno (plan «Entornos», E7c, D30).
 *
 * La biblioteca lleva la definición de un proveedor o un conector remoto a
 * cada entorno, no su clave. En vez de escribirla otra vez, main le pide al
 * Engine de origen la clave sellada para la clave pública del destino
 * (`secret.export`) y se la entrega al destino (`secret.import`), que es el
 * único que la abre. La clave pública sale del `hello` del destino, nunca de
 * la ventana; ni la clave ni el sobre vuelven al renderer.
 */

import type { SecretCopyRequest, SecretCopyResult } from '../../shared/contracts'
import { EngineCommandError, type EngineStatus } from '../engine/EngineSupervisor'

export const SECRET_COPY_CAPABILITY = 'secret_copy_v1'

/** Lo justo del grupo de Engines: pedir a uno y saber su estado. */
export interface SecretCopyEngines {
  get(id: string): { status(): EngineStatus; request(method: string, params?: unknown): Promise<unknown> }
}

function ready(status: EngineStatus, role: 'source' | 'destination'): void {
  if (status.state !== 'ready') {
    throw new EngineCommandError('ENGINE_OFFLINE', role === 'source' ? 'The environment with the key is not connected' : 'That environment is not connected')
  }
  if (status.capabilities?.[SECRET_COPY_CAPABILITY] !== true) {
    throw new EngineCommandError('SECRET_COPY_UNSUPPORTED', 'Update Rinari in that environment to copy keys')
  }
}

export async function copySecret(engines: SecretCopyEngines, request: SecretCopyRequest): Promise<SecretCopyResult> {
  if (request.from === request.to) throw new EngineCommandError('INVALID_PARAMS', 'The key is already there')
  const source = engines.get(request.from)
  const destination = engines.get(request.to)
  ready(source.status(), 'source')
  const status = destination.status()
  ready(status, 'destination')
  const environment = status.environment
  if (!environment?.id || !environment.public_key) {
    throw new EngineCommandError('NO_PUBLIC_KEY', 'That environment has no key to receive a secret')
  }
  const exported = (await source.request('secret.export', {
    kind: request.kind,
    key: request.key,
    to: { id: environment.id, public_key: environment.public_key },
  })) as { envelope?: unknown } | null
  if (!exported || typeof exported.envelope !== 'object' || exported.envelope === null) {
    throw new EngineCommandError('INVALID_ENVELOPE', 'The environment with the key did not seal it')
  }
  const imported = (await destination.request('secret.import', { envelope: exported.envelope })) as {
    kind?: unknown
    key?: unknown
    filled?: unknown
  } | null
  const filled = Array.isArray(imported?.filled) ? imported.filled.filter((field): field is string => typeof field === 'string') : []
  return { kind: request.kind, key: request.key, filled }
}
