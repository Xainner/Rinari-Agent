/**
 * Ciclo de vida del Engine (documento 02 §4.1 y §4.3).
 *
 * Supervisor compatible con el host 0.1.3: los mismos estados, los mismos
 * códigos de error y la misma tabla de plazos por método —que el §4.2 pide
 * conservar en vez de aplanar a 60 s—.
 *
 * Una instancia por aplicación, no una por panel: los eventos salen por un
 * único canal hacia el store de runtime del renderer.
 */

import { locateEngine, EngineNotFound, type EngineCommand } from './engineLocator'
import { NdjsonTransport, TransportError } from './NdjsonTransport'
import { CLOSE_ENVIRONMENT_OFFLINE, CLOSE_UNPAIRED, WebSocketTransport, type SocketFactory } from './WebSocketTransport'
import type { EngineTarget } from '../remote/engineTargets'
import type { EngineEvent, Hello } from '../../shared/protocol'
import type { EngineState, EngineStatus } from '../../shared/contracts'

export type { EngineState, EngineStatus } from '../../shared/contracts'

export interface CommandError {
  code: string
  message: string
  /** Lo que el Engine dijo del error: si reintentar sirve y sus datos (proveedor, HTTP…). */
  retryable?: boolean
  details?: Record<string, unknown>
}

export class EngineCommandError extends Error implements CommandError {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable?: boolean,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'EngineCommandError'
  }

  toJSON(): CommandError {
    return {
      code: this.code,
      message: this.message,
      ...(this.retryable !== undefined ? { retryable: this.retryable } : {}),
      ...(this.details ? { details: this.details } : {}),
    }
  }
}

function plainDetails(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

/** La capability sin la que este desktop no puede ejecutar un turno. */
export const REQUIRED_CAPABILITY = 'desktop_turn_runtime_v3'

/**
 * Capabilities exigidas al conectar. Un Engine viejo se rechaza aquí, con un
 * mensaje que dice qué hacer, en vez de fallar luego a mitad de un turno.
 */
export const REQUIRED_CAPABILITIES = [
  REQUIRED_CAPABILITY,
  'tool_contracts_v1',
  'desktop_workspace_v1',
  'interactive_questions_v1',
  'web_preview_v1',
  'plan_read_scope_v1',
  'persistent_context_compaction_v1',
  'recoverable_tool_results_v1',
] as const

const INCOMPATIBLE_MESSAGE =
  'The active Rinari Engine is outdated and does not support the desktop turn runtime required ' +
  'by this app. Rebuild the packaged engine or use the current Rinari-CLI checkout.'

/**
 * Plazo por método del protocolo. Los 60 s son el techo de compatibilidad, no
 * la respuesta por defecto a toda operación.
 */
const TEN_SECOND_METHODS = new Set([
  'session.list',
  'session.get',
  'session.create',
  'session.open',
  'session.rename',
  'session.archive',
  'session.restore',
  'session.fork',
  'session.close',
  'project.status',
])
const FIVE_SECOND_METHODS = new Set(['model.discovery.start'])
/**
 * Abrir una conversación larga en un equipo lento (#70): margen, no 10 s.
 * Empezar un turno también: con el Engine ocupado (compactando, guardando),
 * la respuesta llegaba a los 6 s y se tiraba un turno que sí había empezado
 * (auditoría 2026-11 A8).
 */
const THIRTY_SECOND_METHODS = new Set(['session.history', 'session.timeline', 'session.turn.start'])

export function deadlineFor(method: string): number {
  if (FIVE_SECOND_METHODS.has(method)) return 5_000
  if (TEN_SECOND_METHODS.has(method)) return 10_000
  if (THIRTY_SECOND_METHODS.has(method)) return 30_000
  return 60_000
}

function toCommandError(error: unknown): EngineCommandError {
  if (error instanceof EngineCommandError) return error
  if (error instanceof EngineNotFound) return new EngineCommandError(error.code, error.message)
  if (error instanceof TransportError) {
    switch (error.kind) {
      case 'engine':
        return new EngineCommandError(
          error.engineError?.code ?? 'ENGINE_ERROR',
          error.engineError?.message ?? error.message,
          error.engineError?.retryable,
          plainDetails(error.engineError?.details),
        )
      case 'timeout':
        return new EngineCommandError('ENGINE_TIMEOUT', error.message)
      case 'shutdown':
        return new EngineCommandError('ENGINE_DOWN', 'engine is not running')
      case 'spawn':
        return new EngineCommandError('ENGINE_SPAWN', error.message)
      case 'handshake':
        return new EngineCommandError('ENGINE_HANDSHAKE', error.message)
      default:
        return new EngineCommandError('ENGINE_IO', error.message)
    }
  }
  return new EngineCommandError('ENGINE_ERROR', error instanceof Error ? error.message : String(error))
}

/** Lo que el supervisor usa de un transporte: el NDJSON local o el WebSocket de un servidor. */
type EngineTransport = Pick<NdjsonTransport, 'epoch' | 'engineHello' | 'request' | 'isRunning' | 'shutdown'>

/** Reconexión a un servidor caído: 1 s, 2 s, 4 s… hasta 30 s. */
const RECONNECT_MAX_MS = 30_000
/**
 * Un Engine local que muere solo se vuelve a arrancar una vez, tras una pausa
 * corta. Si vuelve a morir antes de este plazo, queda caído con su aviso: un
 * Engine que se cae al arrancar no entra en un bucle de reinicios.
 */
const LOCAL_RESTART_DELAY_MS = 1_500
const LOCAL_RESTART_WINDOW_MS = 60_000

export interface SupervisorOptions {
  /**
   * Qué Engine es en el grupo (plan «Entornos», E2): `local` o el id del
   * servidor emparejado. Va en cada estado.
   */
  id?: string
  /** Reenvío al renderer. Un solo canal, no un lector por panel. */
  onEvent: (event: EngineEvent, epoch: number) => void
  onStderr?: (line: string) => void
  /** Cambio de estado observable: la UI no puede seguir en «ready» tras un exit. */
  onStatus?: (status: EngineStatus) => void
  resourceDir?: string
  packaged?: boolean
  env?: NodeJS.ProcessEnv
  /** Plazo del saludo, leído en cada arranque (#70). Por defecto, el del transporte. */
  handshakeTimeoutMs?: () => number
  /** Variables para el proceso del Engine, leídas en cada arranque. */
  engineEnv?: () => Record<string, string>
  /** Lo que tardó el saludo: el host lo recuerda para el próximo límite (#70, #91). */
  onStarted?: (ms: number) => void
  /** Con qué Engine arrancar, leído en cada arranque. Por defecto, el de este equipo. */
  target?: () => EngineTarget
  /** Solo pruebas: el WebSocket del transporte remoto. */
  socket?: SocketFactory
}

/** Un arranque que falla así merece un segundo intento antes de mostrar el error (#70). */
const RETRYABLE_START = new Set(['ENGINE_HANDSHAKE', 'ENGINE_SPAWN', 'ENGINE_IO'])

export class EngineSupervisor {
  private state: EngineState = 'stopped'
  private detail: string | null = null
  private transport: EngineTransport | null = null
  /** El servidor del último arranque, o `null` con el Engine de este equipo. */
  private remote: { id: string; name: string; server: string } | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private reconnectDelay = 1_000
  /** El último arranque local, para volver a arrancarlo igual si muere. */
  private lastCommand: EngineCommand | null = null
  private localRestartTimer: NodeJS.Timeout | null = null
  private lastLocalRestart = 0
  private hello: Hello | null = null
  /** Época de conexión: distingue esta instancia de las anteriores. */
  private epoch = 0
  /** Serializa start/shutdown/restart: dos arranques a la vez dejarían huérfano a uno. */
  private lifecycle: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: SupervisorOptions) {}

  /** `local` o el id del servidor: su lugar en el grupo de Engines. */
  get id(): string {
    return this.options.id ?? 'local'
  }

  status(): EngineStatus {
    let state = this.state
    let detail = this.detail
    // El hijo murió sin pasar por shutdown(): se muestra «degraded» en vez de
    // un «ready» rancio, para que la UI pueda ofrecer reiniciar.
    if (state === 'ready' && !this.transport?.isRunning()) {
      state = 'degraded'
      detail = 'engine process exited'
    }
    return {
      state,
      engine_version: this.hello?.engine_version ?? null,
      protocol_version: this.hello?.protocol_version ?? null,
      detail,
      capabilities: this.hello?.capabilities ?? {},
      home_id: this.hello?.home_id ?? null,
      remote: this.remote,
      engine: this.id,
      environment: this.hello?.environment ?? null,
      // La época de la conexión viva: con cada arranque, reinicio, cambio de
      // servidor o reconexión es otra. Sin conexión no hay nada que nombrar.
      connection: this.transport ? this.epoch : null,
    }
  }

  private setState(state: EngineState, detail: string | null): void {
    this.state = state
    this.detail = detail
    this.options.onStatus?.(this.status())
  }

  /** Encola una operación de ciclo de vida tras la anterior. */
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.lifecycle.then(operation, operation)
    this.lifecycle = next.catch(() => {})
    return next
  }

  start(): Promise<EngineStatus> {
    return this.serialize(async () => {
      if (this.status().state === 'ready') return this.status()
      this.cancelReconnect()
      const target = this.options.target?.() ?? { kind: 'local' }
      this.remote = target.kind === 'remote' ? { id: target.id, name: target.name, server: target.server } : null
      this.setState('starting', null)
      if (target.kind === 'remote') return this.connectOrRetry(target)
      let command: EngineCommand
      try {
        command = locateEngine({
          resourceDir: this.options.resourceDir,
          packaged: this.options.packaged ?? false,
          env: this.options.env,
        })
      } catch (reason) {
        const error = toCommandError(reason)
        this.setState('failed', error.message)
        throw error
      }
      return this.startOrRetry(command)
    })
  }

  /** Un equipo lento o un antivirus que retiene el primer arranque: un segundo intento antes del error (#70). */
  private async startOrRetry(command: EngineCommand): Promise<EngineStatus> {
    try {
      return await this.startWith(command)
    } catch (error) {
      if (!(error instanceof EngineCommandError) || !RETRYABLE_START.has(error.code)) throw error
      this.options.onStderr?.(`engine start failed (${error.code}); retrying once`)
      return this.startWith(command)
    }
  }

  private async connectOrRetry(target: Extract<EngineTarget, { kind: 'remote' }>): Promise<EngineStatus> {
    try {
      return await this.connectRemote(target)
    } catch (error) {
      if (!(error instanceof EngineCommandError) || !RETRYABLE_START.has(error.code)) throw error
      this.options.onStderr?.(`server connection failed (${error.code}); retrying once`)
      return this.connectRemote(target)
    }
  }

  /** «Conectar a mi servidor»: el Engine del Gateway, por WebSocket. */
  private async connectRemote(target: Extract<EngineTarget, { kind: 'remote' }>): Promise<EngineStatus> {
    this.setState('handshaking', `connecting to ${target.server}`)
    this.epoch += 1
    const epoch = this.epoch
    let transport: WebSocketTransport
    try {
      transport = await WebSocketTransport.connect({
        server: target.server,
        token: target.token,
        environment: target.environment,
        epoch,
        handshakeTimeoutMs: this.options.handshakeTimeoutMs?.(),
        socket: this.options.socket,
        onEvent: (event, at) => {
          if (at !== this.epoch) return
          this.options.onEvent(event, at)
        },
        onExit: (info) => {
          if (info.epoch !== this.epoch) return
          this.remoteClosed(info.closeCode)
        },
      })
    } catch (reason) {
      const error = toCommandError(reason)
      this.setState('failed', error.message)
      // Con varios entornos a la vez (E2), un servidor apagado al abrir la app
      // vuelve solo cuando responda; uno que revocó este equipo, no. Una PC
      // sin conexión (E3) vuelve cuando la lista del servidor dice que volvió.
      if (error.code !== 'REMOTE_UNPAIRED' && error.code !== 'ENVIRONMENT_OFFLINE') this.scheduleReconnect()
      throw error
    }
    return this.accept(transport, Date.now())
  }

  /** El servidor cerró: revocado se queda así; lo demás reconecta solo. */
  private remoteClosed(code: number): void {
    if (code === CLOSE_UNPAIRED) {
      this.setState('failed', 'REMOTE_UNPAIRED: this computer is no longer paired with the server')
      return
    }
    if (code === CLOSE_ENVIRONMENT_OFFLINE) {
      this.setState('failed', 'ENVIRONMENT_OFFLINE: that computer is not connected now')
      return
    }
    if (this.state === 'ready') this.setState('degraded', 'server connection lost')
    this.scheduleReconnect()
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return
    const delay = this.reconnectDelay
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.remote || this.state === 'stopped' || this.state === 'ready') return
      this.start().then(
        () => {
          this.reconnectDelay = 1_000
        },
        (error: unknown) => {
          if (error instanceof EngineCommandError && (error.code === 'REMOTE_UNPAIRED' || error.code === 'ENVIRONMENT_OFFLINE')) return
          this.scheduleReconnect()
        },
      )
    }, delay)
    // Un reintento pendiente no retiene el proceso al salir (ni las pruebas).
    this.reconnectTimer.unref?.()
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
  }

  /** Arranque explícito: sidecar, override o un engine falso en tests. */
  private async startWith(command: EngineCommand): Promise<EngineStatus> {
    this.lastCommand = command
    this.setState('handshaking', `spawning ${command.program}`)
    this.epoch += 1
    const epoch = this.epoch
    const startedAt = Date.now()
    let transport: EngineTransport
    try {
      transport = await NdjsonTransport.spawn({
        program: command.program,
        args: command.args,
        cwd: command.cwd,
        epoch,
        handshakeTimeoutMs: this.options.handshakeTimeoutMs?.(),
        env: this.options.engineEnv?.(),
        onEvent: (event, at) => {
          // Un evento de una instancia anterior no puede pasar por nuevo.
          if (at !== this.epoch) return
          this.options.onEvent(event, at)
        },
        onStderr: this.options.onStderr,
        onExit: (info) => {
          if (info.epoch !== this.epoch) return
          if (this.state !== 'ready') return
          this.setState('degraded', 'engine process exited')
          this.restartAfterCrash()
        },
      })
    } catch (reason) {
      const error = toCommandError(reason)
      this.setState('failed', error.message)
      throw error
    }

    return this.accept(transport, startedAt)
  }

  /**
   * El Engine local murió sin que nadie lo cerrara (auditoría 2026-11 A1):
   * se vuelve a arrancar una vez y el renderer, al ver una conexión nueva,
   * recarga conversaciones y turnos. Una segunda caída en el mismo minuto lo
   * deja caído, con «Reintentar» en el aviso.
   */
  private restartAfterCrash(): void {
    const command = this.lastCommand
    if (this.remote || !command || this.localRestartTimer) return
    const now = Date.now()
    if (now - this.lastLocalRestart < LOCAL_RESTART_WINDOW_MS) {
      this.setState('failed', 'ENGINE_EXITED: Rinari stopped again right after restarting')
      return
    }
    this.lastLocalRestart = now
    this.options.onStderr?.('engine process exited; restarting it once')
    this.localRestartTimer = setTimeout(() => {
      this.localRestartTimer = null
      void this.serialize(async () => {
        // Cerrado, reiniciado o arrancado por otro camino mientras tanto.
        if (this.state !== 'degraded') return this.status()
        return this.startOrRetry(command)
      }).catch(() => undefined)
    }, LOCAL_RESTART_DELAY_MS)
    this.localRestartTimer.unref?.()
  }

  private cancelLocalRestart(): void {
    if (this.localRestartTimer) clearTimeout(this.localRestartTimer)
    this.localRestartTimer = null
  }

  /** El saludo llegó: se comprueban las capabilities y se da por listo. */
  private async accept(transport: EngineTransport, startedAt: number): Promise<EngineStatus> {
    const capabilities = transport.engineHello.capabilities
    const missing = REQUIRED_CAPABILITIES.filter((name) => capabilities[name] !== true)
    if (missing.length > 0) {
      await transport.shutdown()
      this.setState('failed', INCOMPATIBLE_MESSAGE)
      throw new EngineCommandError('ENGINE_INCOMPATIBLE', INCOMPATIBLE_MESSAGE)
    }

    this.transport = transport
    this.hello = transport.engineHello
    // El tiempo de un arranque local guía el plazo del próximo; el de un servidor no.
    if (!this.remote) this.options.onStarted?.(Date.now() - startedAt)
    this.reconnectDelay = 1_000
    this.setState('ready', null)
    return this.status()
  }

  /** Con un Engine de servidor: su id, nombre y dirección. */
  remoteTarget(): { id: string; name: string; server: string } | null {
    return this.remote
  }

  /**
   * Cierre coordinado: se bloquean los comandos nuevos, se termina el proceso
   * y se limpian sus recursos. Solo mata lo propio: nunca todos los
   * `python.exe` de la máquina.
   */
  shutdown(): Promise<EngineStatus> {
    return this.serialize(async () => {
      this.cancelReconnect()
      this.cancelLocalRestart()
      const transport = this.transport
      this.transport = null
      this.hello = null
      // Un cierre pedido no es una caída (#91): sin cambiar de época, la
      // salida del proceso pasaba por «degraded» y dejaba un ERROR en app.log.
      this.epoch += 1
      if (transport) await transport.shutdown()
      this.setState('stopped', null)
      return this.status()
    })
  }

  async restart(): Promise<EngineStatus> {
    this.setState('restarting', null)
    await this.shutdown()
    return this.start()
  }

  /**
   * Una petición al Engine con el plazo de su método. El renderer no elige
   * el plazo ni el binario: solo el método permitido y sus parámetros.
   */
  async request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown> {
    const transport = this.transport
    if (!transport) throw new EngineCommandError('ENGINE_DOWN', 'engine is not running')
    try {
      return await transport.request(method, params, timeoutMs ?? deadlineFor(method))
    } catch (reason) {
      throw toCommandError(reason)
    }
  }

  /** Solo para tests y para el arranque con sidecar explícito. */
  startWithCommand(command: EngineCommand): Promise<EngineStatus> {
    return this.serialize(async () => {
      if (this.status().state === 'ready') return this.status()
      return this.startOrRetry(command)
    })
  }
}
