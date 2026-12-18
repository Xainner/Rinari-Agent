/**
 * Engine Protocol v1, lado desktop (documento 02 §4).
 *
 * Contrato conservado del host 0.1.3. Es NDJSON con hello, envolturas
 * de petición/respuesta y eventos: **no** es JSON-RPC estándar por tener ids,
 * y tratarlo como tal rompería la compatibilidad con el Engine.
 *
 * Los campos desconocidos se ignoran al parsear, para que una adición menor
 * del Engine no tumbe un cliente viejo.
 */

export const PROTOCOL_NAME = 'rinari-engine'
/** Versión mayor que habla este cliente; otra distinta es rechazo, no aviso. */
export const PROTOCOL_VERSION = 1

export interface OutgoingRequest {
  id: string
  method: string
  params?: unknown
}

export interface Hello {
  type: string
  protocol: string
  protocol_version: number
  engine_version: string
  capabilities: Record<string, boolean>
  /**
   * Identidad estable del Engine home (digest de su ruta resuelta). A
   * diferencia de `engine_instance_id` sobrevive a los reinicios; los engines
   * antiguos la omiten.
   */
  home_id?: string | null
  /**
   * El entorno de este Engine (plan «Entornos», E1): id aleatorio del home,
   * nombre y clave pública. Los engines anteriores no lo mandan.
   */
  environment?: EnvironmentIdentity | null
}

/** Identidad de un entorno, del `hello` (`environment_identity_v1`). */
export interface EnvironmentIdentity {
  id: string
  name: string
  /** `true` cuando el dueño le puso nombre; si no, es el de la máquina. */
  name_set: boolean
  /**
   * Su clave pública X25519 (`x25519:…`). Con el id es su identidad ante un
   * Gateway (plan «Entornos», D1): dos máquinas con el mismo id se distinguen por ella.
   */
  public_key?: string | null
  /**
   * El dueño deja que Presencia, viviendo en un servidor, use este equipo
   * directamente (`environment_direct_v1`). Viaja en el registro ante el
   * Gateway: sin él, cada reconexión lo olvidaba hasta volver a tocar el interruptor.
   */
  direct?: boolean
}

export interface EngineError {
  code: string
  message: string
  retryable: boolean
  details: unknown
}

export interface IncomingResponse {
  id: string | null
  ok: boolean
  result?: unknown
  error?: EngineError
}

/** Evento asíncrono: `{"type":"event","event":"<nombre>","payload":{…}}`. */
export interface EngineEvent {
  type: string
  event: string
  payload: unknown
}

export type Frame =
  | { kind: 'hello'; hello: Hello }
  | { kind: 'response'; response: IncomingResponse }
  | { kind: 'event'; event: EngineEvent }
  | { kind: 'ignored' }

export function engineErrorMessage(error: EngineError): string {
  return `${error.code}: ${error.message}`
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function toEngineError(value: unknown): EngineError | undefined {
  const raw = asRecord(value)
  if (!raw || typeof raw.code !== 'string' || typeof raw.message !== 'string') return undefined
  return {
    code: raw.code,
    message: raw.message,
    retryable: raw.retryable === true,
    details: raw.details ?? null,
  }
}

function toHello(value: unknown): Hello | null {
  const raw = asRecord(value)
  if (!raw) return null
  if (
    typeof raw.type !== 'string' ||
    typeof raw.protocol !== 'string' ||
    typeof raw.protocol_version !== 'number' ||
    typeof raw.engine_version !== 'string'
  ) {
    return null
  }
  const capabilities: Record<string, boolean> = {}
  const rawCapabilities = asRecord(raw.capabilities)
  if (rawCapabilities) {
    for (const [name, enabled] of Object.entries(rawCapabilities)) {
      if (typeof enabled === 'boolean') capabilities[name] = enabled
    }
  }
  return {
    type: raw.type,
    protocol: raw.protocol,
    protocol_version: raw.protocol_version,
    engine_version: raw.engine_version,
    capabilities,
    home_id: typeof raw.home_id === 'string' ? raw.home_id : null,
    environment: toEnvironment(raw.environment),
  }
}

function toEnvironment(value: unknown): EnvironmentIdentity | null {
  const raw = asRecord(value)
  if (!raw || typeof raw.id !== 'string' || !raw.id || typeof raw.name !== 'string') return null
  const identity: EnvironmentIdentity = { id: raw.id, name: raw.name, name_set: raw.name_set === true }
  if (typeof raw.public_key === 'string' && raw.public_key) identity.public_key = raw.public_key
  if (raw.direct === true) identity.direct = true
  return identity
}

/** Valida el handshake. Los mensajes son los del host anterior, a propósito. */
export function parseHello(value: unknown): { ok: true; hello: Hello } | { ok: false; error: string } {
  const hello = toHello(value)
  if (!hello) return { ok: false, error: 'invalid hello' }
  if (hello.type !== 'hello') return { ok: false, error: 'first line is not a hello' }
  if (hello.protocol !== PROTOCOL_NAME) {
    return { ok: false, error: `unexpected protocol: ${hello.protocol}` }
  }
  if (hello.protocol_version !== PROTOCOL_VERSION) {
    return {
      ok: false,
      error:
        `incompatible protocol version: engine=${hello.protocol_version}, ` +
        `client=${PROTOCOL_VERSION} (refusing to connect)`,
    }
  }
  return { ok: true, hello }
}

/**
 * Clasifica una línea de stdout. Una línea ilegible se ignora y **no** es
 * fatal: el Engine puede ganar tipos de envoltura que este cliente no conoce.
 */
export function classifyLine(line: string): Frame {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return { kind: 'ignored' }
  }
  const raw = asRecord(value)
  if (!raw) return { kind: 'ignored' }

  if (raw.type === 'hello') {
    const hello = toHello(raw)
    return hello ? { kind: 'hello', hello } : { kind: 'ignored' }
  }
  if (raw.type === 'event') {
    if (typeof raw.event !== 'string') return { kind: 'ignored' }
    return {
      kind: 'event',
      event: { type: 'event', event: raw.event, payload: raw.payload ?? null },
    }
  }
  // Una respuesta necesita ambos: un `id` suelto no identifica una envoltura.
  if ('id' in raw && 'ok' in raw) {
    return {
      kind: 'response',
      response: {
        id: typeof raw.id === 'string' ? raw.id : null,
        ok: raw.ok === true,
        result: raw.result,
        error: toEngineError(raw.error),
      },
    }
  }
  return { kind: 'ignored' }
}
