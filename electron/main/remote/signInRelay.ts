/**
 * Iniciar sesión en un conector o en la suscripción de un proveedor de otro
 * equipo con el navegador de este (plan «Entornos», E7c, D31).
 *
 * El Engine de un servidor o de otra PC prepara el inicio de sesión
 * (`mcp.auth.start` sin abrir navegador): su `redirect_uri` apunta a un puerto
 * de 127.0.0.1 de *su* equipo, al que el navegador de aquí no llega. Main
 * escucha ese mismo puerto aquí, abre el navegador del sistema y, cuando el
 * servicio vuelve, le pasa la consulta a ese Engine (`mcp.auth.callback`), que
 * comprueba el estado y canjea el código con su verificador como si la vuelta
 * hubiera llegado a su propio puerto. La página que ve el navegador es la que
 * él contesta. El código y el estado no se guardan ni se registran aquí.
 *
 * Con un proveedor (ChatGPT por suscripción) es lo mismo con sus métodos:
 * `provider.auth.start {relay: true}`, `provider.auth.callback` y
 * `provider.auth.cancel`.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { SignInRelayRequest, SignInRelayStart } from '../../shared/contracts'
import { EngineCommandError, type EngineStatus } from '../engine/EngineSupervisor'

export const SIGN_IN_RELAY_CAPABILITY = 'oauth_relay_v1'
export const PROVIDER_RELAY_CAPABILITY = 'provider_auth_relay_v1'

const DEFAULT_WAIT_MS = 5 * 60_000
const MIN_WAIT_MS = 30_000
const MAX_WAIT_MS = 30 * 60_000
/** Una vuelta de OAuth cabe de sobra; más es otra cosa. */
const MAX_QUERY_CHARS = 16 * 1024

export interface RelayEngine {
  status(): EngineStatus
  request(method: string, params?: unknown): Promise<unknown>
}

export interface Listening {
  close(): void
}

export type RelayHandler = (request: IncomingMessage, response: ServerResponse) => void

export interface SignInRelayOptions {
  engine(id: string): RelayEngine
  openExternal(url: string): Promise<void>
  /** Escucha en 127.0.0.1:`port`; falla si el puerto está ocupado. */
  listen?: (port: number, handler: RelayHandler) => Promise<Listening>
  now?: () => number
  log?: (level: 'info' | 'warn', message: string) => void
}

interface Flow {
  engine: string
  name: string
  kind: 'mcp' | 'provider'
  flowId: string
  path: string
  listening: Listening
  timer: ReturnType<typeof setTimeout>
}

function failure(code: string, hint: string, message: string): EngineCommandError {
  // La misma forma que los errores de `mcp.auth.start` del Engine: la ventana los explica igual.
  return new EngineCommandError('MCP_AUTH_FAILED', message, false, { code, hint, message })
}

/** El puerto y la ruta de una vuelta a 127.0.0.1; `null` si no lo es. */
export function loopbackRedirect(uri: unknown): { port: number; path: string } | null {
  if (typeof uri !== 'string') return null
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return null
  }
  const port = Number(url.port)
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) return null
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return { port, path: url.pathname || '/' }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

function page(response: ServerResponse, status: number, text: string): void {
  const body =
    "<!doctype html><html><head><meta charset='utf-8'><title>Rinari</title></head>" +
    "<body style='font-family:system-ui,sans-serif;margin:3rem'>" +
    `<p>${escapeHtml(text)}</p></body></html>`
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    Connection: 'close',
    'Content-Length': Buffer.byteLength(body),
  })
  response.end(body)
}

export function listenLoopback(port: number, handler: RelayHandler): Promise<Listening> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler)
    server.once('error', reject)
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      server.off('error', reject)
      resolve({
        close: () => {
          server.close()
          server.closeAllConnections?.()
        },
      })
    })
  })
}

function keyOf(request: SignInRelayRequest): string {
  return `${request.engine}\u0000${request.kind ?? 'mcp'}\u0000${request.name}`
}

/** Los métodos de ese Engine para cada clase de inicio de sesión. */
const METHODS = {
  mcp: {
    capability: SIGN_IN_RELAY_CAPABILITY,
    start: (name: string) => ['mcp.auth.start', { name, open_browser: false }] as const,
    cancel: (name: string) => ['mcp.auth.cancel', { name }] as const,
    callback: (name: string, flowId: string, query: Record<string, string>) => ['mcp.auth.callback', { name, flow_id: flowId, query }] as const,
  },
  provider: {
    capability: PROVIDER_RELAY_CAPABILITY,
    start: (name: string) => ['provider.auth.start', { ref: name, method: 'browser', relay: true }] as const,
    cancel: (name: string) => ['provider.auth.cancel', { ref: name }] as const,
    callback: (name: string, flowId: string, query: Record<string, string>) => ['provider.auth.callback', { ref: name, operation_id: flowId, query }] as const,
  },
}

/** Un método de ese Engine con sus parámetros. */
function send(engine: RelayEngine, call: readonly [string, unknown]): Promise<unknown> {
  return engine.request(call[0], call[1])
}

/** Lo que contestó el inicio de un proveedor, con los nombres del de un conector. */
function providerStart(view: Record<string, unknown> | null): Partial<SignInRelayStart> | null {
  if (!view || view.status !== 'waiting') return null
  const seconds = typeof view.expires_at === 'number' ? view.expires_at : null
  return {
    flow_id: typeof view.operation_id === 'string' ? view.operation_id : undefined,
    authorize_url: typeof view.authorization_url === 'string' ? view.authorization_url : undefined,
    redirect_uri: typeof view.redirect_uri === 'string' ? view.redirect_uri : undefined,
    ...(seconds !== null ? { expires_at: new Date(seconds * 1000).toISOString() } : {}),
  }
}

export class SignInRelay {
  private readonly flows = new Map<string, Flow>()

  constructor(private readonly options: SignInRelayOptions) {}

  async start(request: SignInRelayRequest): Promise<SignInRelayStart> {
    const key = keyOf(request)
    this.stop(key)
    const kind = request.kind ?? 'mcp'
    const methods = METHODS[kind]
    const engine = this.options.engine(request.engine)
    if (engine.status().capabilities?.[methods.capability] !== true) {
      throw failure('OAUTH_RELAY_UNSUPPORTED', 'relay_unsupported', 'Update Rinari in that environment to sign in from here')
    }
    const answered = (await send(engine, methods.start(request.name))) as Record<string, unknown> | null
    const start = kind === 'provider' ? providerStart(answered) : (answered as Partial<SignInRelayStart> | null)
    const redirect = loopbackRedirect(start?.redirect_uri)
    if (!start || typeof start.flow_id !== 'string' || typeof start.authorize_url !== 'string' || !redirect) {
      await send(engine, methods.cancel(request.name)).catch(() => undefined)
      throw failure('OAUTH_RELAY_UNSUPPORTED', 'relay_unsupported', 'That environment did not prepare a sign-in this computer can finish')
    }
    const flowId = start.flow_id
    let listening: Listening
    try {
      listening = await (this.options.listen ?? listenLoopback)(redirect.port, (incoming, response) => {
        void this.answer(key, incoming, response)
      })
    } catch (error) {
      await send(engine, methods.cancel(request.name)).catch(() => undefined)
      this.options.log?.('warn', `sign-in relay: port ${redirect.port} is busy here (${error instanceof Error ? error.message : String(error)})`)
      throw failure('OAUTH_PORT_IN_USE', 'relay_port_busy', 'The port the sign-in returns to is busy on this computer')
    }
    const timer = setTimeout(() => this.stop(key), this.waitMs(start.expires_at))
    timer.unref?.()
    this.flows.set(key, { engine: request.engine, name: request.name, kind, flowId, path: redirect.path, listening, timer })
    let opened = false
    try {
      await this.options.openExternal(start.authorize_url)
      opened = true
    } catch {
      opened = false
    }
    return {
      name: typeof start.name === 'string' ? start.name : request.name,
      flow_id: flowId,
      authorize_url: start.authorize_url,
      redirect_uri: start.redirect_uri as string,
      browser_opened: opened,
      ...(typeof start.client === 'string' ? { client: start.client } : {}),
      ...(typeof start.expires_at === 'string' ? { expires_at: start.expires_at } : {}),
    }
  }

  /** Cerrar el diálogo: aquí se deja de escuchar y ese Engine cancela su inicio de sesión. */
  async cancel(request: SignInRelayRequest): Promise<void> {
    const had = this.stop(keyOf(request))
    if (!had) return
    await send(this.options.engine(request.engine), METHODS[request.kind ?? 'mcp'].cancel(request.name)).catch(() => undefined)
  }

  /** Un evento de un Engine del grupo: el final de un inicio de sesión cierra su escucha. */
  engineEvent(engine: string, event: unknown): void {
    const frame = event as { event?: unknown; payload?: { flow_id?: unknown; operation_id?: unknown; status?: unknown } } | null
    let kind: Flow['kind']
    let flowId: unknown
    if (frame?.event === 'mcp.auth.finished') {
      kind = 'mcp'
      flowId = frame.payload?.flow_id
    } else if (frame?.event === 'provider.auth.updated' && frame.payload?.status !== 'waiting') {
      // Conectado, cancelado, vencido o con error: ya nadie vuelve a ese puerto.
      kind = 'provider'
      flowId = frame.payload?.operation_id
    } else {
      return
    }
    for (const [key, flow] of [...this.flows]) {
      if (flow.engine === engine && flow.kind === kind && flow.flowId === flowId) this.stop(key)
    }
  }

  /** Un entorno que ya no está: lo suyo se deja de escuchar. */
  forget(engine: string): void {
    for (const [key, flow] of [...this.flows]) if (flow.engine === engine) this.stop(key)
  }

  closeAll(): void {
    for (const key of [...this.flows.keys()]) this.stop(key)
  }

  /** Solo pruebas. */
  waiting(): number {
    return this.flows.size
  }

  private waitMs(expiresAt: unknown): number {
    const at = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN
    if (!Number.isFinite(at)) return DEFAULT_WAIT_MS
    const left = at - (this.options.now ?? Date.now)() + 5_000
    return Math.min(Math.max(left, MIN_WAIT_MS), MAX_WAIT_MS)
  }

  private stop(key: string): boolean {
    const flow = this.flows.get(key)
    if (!flow) return false
    this.flows.delete(key)
    clearTimeout(flow.timer)
    try {
      flow.listening.close()
    } catch {
      // ya cerrado
    }
    return true
  }

  private async answer(key: string, incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const flow = this.flows.get(key)
    if (!flow) {
      page(response, 410, 'Rinari is not waiting for this sign-in. Return to Rinari.')
      return
    }
    if (incoming.method !== 'GET') {
      page(response, 405, 'Not allowed.')
      return
    }
    const raw = incoming.url ?? '/'
    if (raw.length > MAX_QUERY_CHARS) {
      page(response, 414, 'The sign-in link is too long. Return to Rinari.')
      return
    }
    const url = new URL(raw, 'http://127.0.0.1')
    if (url.pathname !== flow.path) {
      page(response, 404, 'Not found.')
      return
    }
    const query: Record<string, string> = {}
    for (const [name, value] of url.searchParams) if (!(name in query)) query[name] = value
    let status = 502
    let text = 'Rinari could not reach that computer to finish the sign-in. Return to Rinari.'
    try {
      const result = (await send(this.options.engine(flow.engine), METHODS[flow.kind].callback(flow.name, flow.flowId, query))) as { status?: unknown; text?: unknown } | null
      if (typeof result?.status === 'number' && result.status >= 100 && result.status < 600) status = result.status
      if (typeof result?.text === 'string' && result.text) text = result.text
    } catch (error) {
      this.options.log?.('warn', `sign-in relay: the callback did not reach ${flow.engine} (${error instanceof Error ? error.message : String(error)})`)
    }
    // Un 400 es otra vuelta (otro estado, otro enlace): la buena aún puede
    // llegar. Lo demás termina este inicio de sesión, una vez enviada la página.
    if (status !== 400 && status !== 502) {
      response.once('close', () => {
        if (this.flows.get(key) === flow) this.stop(key)
      })
    }
    page(response, status, text)
  }
}
