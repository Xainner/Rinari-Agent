/**
 * «Usar este equipo desde fuera» (plan «Entornos», E3): la conexión de salida
 * de esta PC a su Gateway, con la que se registra como entorno.
 *
 * No se abre ningún puerto aquí. El Gateway reenvía por esta conexión las
 * peticiones de cada ventana remota, la apertura y el cierre de las ventanas y
 * las lecturas de archivos; las respuestas, los eventos (repartidos por
 * `HostDispatch`) y los bytes vuelven por ella. El Engine admite un solo
 * cliente: las peticiones de fuera pasan por el mismo transporte que las del
 * renderer de este equipo.
 *
 * Contrato: `docs/conexion-remota.md` del Gateway, «Entornos».
 */

import type { OutsideLinkStatus, OutsideState, OutsideUse } from '../../shared/contracts'
import type { EnvironmentIdentity, Hello } from '../../shared/protocol'
import type { SocketFactory, SocketLike } from '../engine/WebSocketTransport'
import { CHANNELS_WINDOW, HostDispatch, TURN_ENDS, toSessions, toVia, type RemoteWindow, type WindowVia } from './hostDispatch'
import { HostFileError, type HostFiles } from './hostFiles'

/** Cierres del Gateway en la conexión de host. */
export const CLOSE_UNPAIRED = 4401
export const CLOSE_DUPLICATE = 4409
export const CLOSE_REPLACED = 4000
export const CLOSE_REMOVED = 4411

const RETRY_MIN_MS = 1_000
const RETRY_MAX_MS = 60_000
/** Otra conexión de este mismo entorno tomó el relevo: no se pelea por él. */
const REPLACED_RETRY_MS = 60_000
/** Más que esto sin salir y la conexión se da por atascada: se corta y se vuelve. */
export const MAX_BUFFERED = 64 * 1024 * 1024

/** Métodos que llevan el origen del mensaje (`message_via_v1`). */
const VIA_METHODS = new Set(['session.turn.start', 'session.turn.steer', 'operation.start'])
/** Lo de anfitrión es de esta app, no de una ventana de fuera. */
const BLOCKED_PREFIXES = ['host.']
/**
 * De los secretos, desde fuera solo se alcanza copiar una clave sellada
 * (E7c, D30), por nombre exacto: el Gateway pone la clave pública del destino.
 * Cualquier otro método `secret.`, de hoy o futuro, sigue cerrado.
 */
const SECRET_PREFIX = 'secret.'
export const SECRET_METHODS_FROM_OUTSIDE: ReadonlySet<string> = new Set(['secret.export', 'secret.import'])

/** ¿Una ventana de fuera puede pedir `method` a este equipo? */
export function reachableFromOutside(method: string, params?: Record<string, unknown>): boolean {
  if (BLOCKED_PREFIXES.some((prefix) => method.startsWith(prefix))) return false
  if (method.startsWith(SECRET_PREFIX)) return SECRET_METHODS_FROM_OUTSIDE.has(method)
  // Dejar que Rinari use este equipo desde el servidor solo lo decide su dueño aquí.
  if (method === 'environment.update' && params && 'direct' in params) return false
  return true
}

export type { OutsideLinkStatus, OutsideState, OutsideUse, OutsideWindow } from '../../shared/contracts'

export interface HostLinkTarget {
  remote: string
  server: string
  token: string
}

/** Otro entorno del dueño al que este equipo puede mandar un encargo (E6a). */
export interface OutsideEnvironment {
  id: string
  name: string
  online: boolean
}

/** El servidor por el que se ofrece este equipo, para `host.declare` de su Engine (E4). */
export interface OutsideServer {
  name: string
  online: boolean
  /** Los chats del dueño que tiene ese servidor: el Engine entrega por ellos. */
  channels: string[]
  /** Los otros entornos que alcanza por ese servidor (el servidor y las demás PCs). */
  environments: OutsideEnvironment[]
}

type ServerCard = Omit<OutsideServer, 'online'>

function environmentList(value: unknown): OutsideEnvironment[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const list: OutsideEnvironment[] = []
  for (const item of value.slice(0, 32)) {
    const raw = item !== null && typeof item === 'object' && !Array.isArray(item) ? (item as Record<string, unknown>) : null
    if (!raw || typeof raw.id !== 'string' || !raw.id || raw.id.length > 128 || seen.has(raw.id)) continue
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 64) : ''
    if (!name) continue
    seen.add(raw.id)
    list.push({ id: raw.id, name, online: raw.online === true })
  }
  return list
}

function serverCard(value: unknown): ServerCard | null {
  const raw = value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  if (!raw || typeof raw.name !== 'string' || !raw.name.trim()) return null
  const channels = Array.isArray(raw.channels) ? raw.channels.filter((item): item is string => typeof item === 'string' && item !== '') : []
  return { name: raw.name.trim().slice(0, 120), channels: [...new Set(channels)].sort(), environments: environmentList(raw.environments) }
}

/** La ventana del puente se abre siempre; cuenta como uso solo con chats atados aquí. */
function inUse(window: RemoteWindow): boolean {
  return window.via.window !== CHANNELS_WINDOW || window.sessions === null || window.sessions.size > 0
}

export interface HostLinkDeps {
  socket: SocketFactory
  /** El `hello` del Engine de este equipo, con su identidad actual; `null` si no está listo. */
  hello(): Hello | null
  request(method: string, params: Record<string, unknown>): Promise<unknown>
  /** `environment.renew`: un id y un par de claves nuevos, conservando nombre y secretos. */
  renew(): Promise<EnvironmentIdentity | null>
  files: HostFiles
  onStatus(status: OutsideLinkStatus): void
  onUse(entry: OutsideUse): void
  /** El servidor (o nada) cambió: el Engine de este equipo lo sabe por `host.declare`. */
  onServer?(server: OutsideServer | null): void
  log(level: 'info' | 'warn', message: string): void
  now?: () => Date
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

type Frame = Record<string, unknown>

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** `https://host` → `wss://host/remote/v1/host` (y `http` → `ws` en la red privada). */
export function hostSocketUrl(server: string): string {
  const url = new URL(server)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = '/remote/v1/host'
  url.search = ''
  url.hash = ''
  return url.toString()
}

function errorOf(error: unknown): { code: string; message: string; retryable: boolean; details: Record<string, unknown> } {
  const value = record(error) ?? {}
  const code = typeof value.code === 'string' ? value.code : error instanceof HostFileError ? error.code : 'HOST_ERROR'
  const message = error instanceof Error ? error.message : typeof value.message === 'string' ? value.message : String(error)
  return {
    code,
    message,
    retryable: value.retryable === true,
    details: record(value.details) ?? {},
  }
}

export class HostLink {
  /** Turnos pedidos desde fuera en marcha (sus `turn_id`). */
  private readonly outside = new Set<string>()
  private outsideIdle: Array<() => void> = []
  private target: HostLinkTarget | null = null
  private socket: SocketLike | null = null
  /** Distingue el socket vivo de los anteriores: lo de uno viejo se ignora. */
  private generation = 0
  private state: OutsideState = 'off'
  private detail: string | null = null
  /** Ya se renovó el id en este intento: si vuelve a salir repetido, se para. */
  private renewed = false
  /** El id con el que se registró la conexión viva. */
  private registeredId: string | null = null
  /**
   * Si además de vinculada se ofrece este equipo (D11). Sin ofrecerlo, la
   * conexión solo sirve para entregar a los chats del dueño por ese servidor:
   * no es un entorno y fuera se ve «apagado».
   */
  private offered = true
  private retryDelay = RETRY_MIN_MS
  private retryTimer: unknown = null
  /** Lo que el servidor dijo de sí mismo al registrarse (`registered.server`). */
  private server: ServerCard | null = null
  /** Lo último que se contó con `onServer`; nunca ofrecido, no se cuenta nada. */
  private reportedServer = 'null'
  private readonly dispatch: HostDispatch
  private readonly setTimer: (callback: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  constructor(private readonly deps: HostLinkDeps) {
    this.setTimer = deps.setTimer ?? ((callback, ms) => {
      const handle = setTimeout(callback, ms)
      handle.unref?.()
      return handle
    })
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout))
    this.dispatch = new HostDispatch((frame) => this.send(frame), {
      setTimer: this.setTimer,
      clearTimer: this.clearTimer,
    })
  }

  status(): OutsideLinkStatus {
    if (!this.offered) return { state: 'off', remote: null, windows: [], detail: null }
    return {
      state: this.state,
      remote: this.target?.remote ?? null,
      windows: this.dispatch.windows().filter(inUse).map((window) => ({
        id: window.id,
        label: window.via.label || window.via.device || window.via.window,
        window: window.via.window,
      })),
      detail: this.detail,
    }
  }

  private setState(state: OutsideState, detail: string | null = null): void {
    this.state = state
    this.detail = detail
    this.deps.onStatus(this.status())
    this.reportServer()
  }

  /** El servidor por el que se ofrece este equipo, y si está conectado ahora; `null` sin ofrecerlo. */
  serverInfo(): OutsideServer | null {
    if (!this.target || !this.server) return null
    const online = this.state === 'online'
    // Sin la conexión no hay adónde mandar un encargo. Sin ofrecer este equipo
    // (D11) puede pedirlos igual; lo que no hace es recibirlos.
    const environments = this.server.environments.map((item) => ({ ...item, online: item.online && online }))
    return { ...this.server, online, environments }
  }

  private reportServer(): void {
    const info = this.serverInfo()
    const key = JSON.stringify(info)
    if (key === this.reportedServer) return
    this.reportedServer = key
    this.deps.onServer?.(info)
  }

  /**
   * Se vincula con `target`; con `offered`, además ofrece este equipo. Si ya
   * estaba con otro servidor, o cambia lo de ofrecerlo, se registra otra vez.
   */
  enable(target: HostLinkTarget, offered = true): void {
    const same =
      this.target && this.target.remote === target.remote && this.target.server === target.server && this.offered === offered
    this.target = target
    this.offered = offered
    if (same && (this.state === 'online' || this.state === 'connecting')) return
    this.renewed = false
    this.retryDelay = RETRY_MIN_MS
    this.connect()
  }

  /** «Cortar» o apagar el interruptor: se cierra y no vuelve. */
  disable(): void {
    this.target = null
    this.server = null
    this.drop(1000, 'turned off')
    this.setState('off')
  }

  /** El Engine de este equipo está listo con una conexión nueva: se registra otra vez con su `hello`. */
  engineReady(): void {
    if (!this.target) return
    if (this.state === 'duplicate' || this.state === 'removed' || this.state === 'unpaired') return
    this.connect()
  }

  /** El Engine de este equipo se cayó: fuera se ve «sin conexión» hasta que vuelva. */
  engineDown(): void {
    // Un Engine que se cae termina sus turnos, también los pedidos desde fuera.
    this.outside.clear()
    this.settleOutside()
    if (!this.target || this.state === 'off') return
    if (this.state === 'duplicate' || this.state === 'removed' || this.state === 'unpaired') return
    this.drop(1001, 'engine restarting')
    this.setState('waiting-engine')
  }

  /** Un evento del Engine de este equipo (el canal privado del navegador ya se descartó). */
  engineEvent(frame: Frame): void {
    this.trackOutsideTurn(frame)
    if (this.state !== 'online') {
      // Sin conexión no sale nada, pero el estado de cada conversación sigue
      // al día para el primer resumen de la próxima ventana.
      this.dispatch.event(frame)
      return
    }
    if (frame.event === 'environment.changed') {
      const environment = record(record(frame.payload)?.environment)
      const registered = this.registeredId
      if (registered && environment && environment.id !== registered) {
        // Otro id: se vuelve a registrar con él.
        this.connect()
        return
      }
      if (this.dispatch.windows().length === 0) {
        // Sin ventanas no se reparte nada, pero el Gateway sí tiene que
        // enterarse del nombre nuevo.
        this.send({ type: 'event', to: [], frame })
        return
      }
    }
    this.dispatch.event(frame)
  }

  /** Turnos pedidos desde fuera que siguen en marcha (llevan `via`). */
  outsideTurns(): number {
    return this.outside.size
  }

  /**
   * Cuando no quede ningún turno pedido desde fuera (plan «Entornos», §10):
   * una actualización espera a que terminen en vez de cortarlos.
   */
  outsideTurnsDone(): Promise<void> {
    if (this.outside.size === 0) return Promise.resolve()
    return new Promise((resolve) => this.outsideIdle.push(resolve))
  }

  private trackOutsideTurn(frame: Frame): void {
    const payload = record(frame.payload)
    const turnId = payload?.turn_id
    if (typeof turnId !== 'string' || !turnId) return
    if (frame.event === 'turn.started') {
      // Solo los turnos de fuera llevan `via`: la app de este equipo no lo manda.
      if (record(payload?.via)) this.outside.add(turnId)
    } else if (typeof frame.event === 'string' && TURN_ENDS.has(frame.event)) {
      if (this.outside.delete(turnId)) this.settleOutside()
    }
  }

  private settleOutside(): void {
    if (this.outside.size > 0) return
    const waiting = this.outsideIdle
    this.outsideIdle = []
    for (const resolve of waiting) resolve()
  }

  // -- la conexión ------------------------------------------------------------------

  private connect(): void {
    this.drop(1000, 'reconnecting')
    const target = this.target
    if (!target) return
    const hello = this.deps.hello()
    if (!hello) {
      this.setState('waiting-engine')
      return
    }
    if (!hello.environment?.id) {
      this.setState('off', 'ENGINE_TOO_OLD: this Engine does not say which environment it is')
      return
    }
    this.setState('connecting')
    const generation = ++this.generation
    let socket: SocketLike
    try {
      socket = this.deps.socket(hostSocketUrl(target.server), { authorization: `Bearer ${target.token}` })
    } catch (reason) {
      this.retry(reason instanceof Error ? reason.message : String(reason))
      return
    }
    this.socket = socket
    socket.addEventListener('open', () => {
      if (generation !== this.generation) return
      this.registeredId = hello.environment?.id ?? null
      this.sendRaw({ type: 'register', hello, offered: this.offered })
    })
    socket.addEventListener('message', (event) => {
      if (generation !== this.generation) return
      if (typeof event.data !== 'string') return
      let frame: unknown
      try {
        frame = JSON.parse(event.data)
      } catch {
        return
      }
      const value = record(frame)
      if (value) void this.handle(value, generation)
    })
    socket.addEventListener('close', (event) => {
      if (generation !== this.generation) return
      this.socket = null
      void this.closed(event.code, event.reason)
    })
    socket.addEventListener('error', () => {
      // El cierre llega después con su código.
    })
  }

  /** Cierra el socket vivo sin tratarlo como una caída. */
  private drop(code: number, reason: string): void {
    this.generation += 1
    if (this.retryTimer !== null) {
      this.clearTimer(this.retryTimer)
      this.retryTimer = null
    }
    const socket = this.socket
    this.socket = null
    this.endWindows()
    if (socket) {
      try {
        socket.close(code, reason)
      } catch {
        // ya estaba cerrado
      }
    }
  }

  /** Las ventanas de la conexión que se fue: quedan en el registro y se olvidan. */
  private endWindows(): void {
    const windows = this.dispatch.windows()
    this.dispatch.reset()
    void this.deps.files.closeAll()
    for (const window of windows) this.use('closed', window.via)
  }

  private async closed(code: number, reason: string): Promise<void> {
    this.endWindows()
    if (!this.target) return
    if (code === CLOSE_DUPLICATE) {
      if (this.renewed) {
        this.deps.log('warn', 'outside: the server still sees this environment id on another computer')
        this.setState('duplicate', 'DUPLICATE_ENVIRONMENT: another computer uses this environment id')
        return
      }
      this.renewed = true
      this.deps.log('info', 'outside: environment id seen on another computer; renewing it')
      this.setState('connecting', 'renewing the environment id')
      try {
        await this.deps.renew()
      } catch (error) {
        this.setState('duplicate', `RENEW_FAILED: ${errorOf(error).message}`)
        return
      }
      if (this.target) this.connect()
      return
    }
    if (code === CLOSE_REMOVED) {
      this.setState('removed', 'ENVIRONMENT_REMOVED: the server owner removed this computer')
      return
    }
    if (code === CLOSE_UNPAIRED) {
      this.setState('unpaired', 'REMOTE_UNPAIRED: this computer is no longer paired with the server')
      return
    }
    if (code === CLOSE_REPLACED) {
      this.retry(reason || 'another connection of this computer took over', REPLACED_RETRY_MS)
      return
    }
    this.retry(reason || `connection closed (${code})`)
  }

  private retry(detail: string, delay?: number): void {
    if (!this.target) return
    const wait = delay ?? this.retryDelay
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS)
    this.setState('retrying', detail)
    if (this.retryTimer !== null) this.clearTimer(this.retryTimer)
    this.retryTimer = this.setTimer(() => {
      this.retryTimer = null
      if (this.target) this.connect()
    }, wait)
  }

  private sendRaw(frame: Frame): void {
    const socket = this.socket
    if (!socket || socket.readyState !== 1) return
    const buffered = (socket as unknown as { bufferedAmount?: number }).bufferedAmount ?? 0
    if (buffered > MAX_BUFFERED) {
      // Atascada: se corta y se vuelve. El Engine nunca deja de leerse.
      this.deps.log('warn', 'outside: the connection to the server is stuck; reconnecting')
      this.drop(4000, 'stuck')
      this.retry('connection stuck', RETRY_MIN_MS)
      return
    }
    try {
      socket.send(JSON.stringify(frame))
    } catch {
      // El cierre llega con su código.
    }
  }

  private send(frame: Frame): void {
    if (this.state === 'online') this.sendRaw(frame)
  }

  // -- lo que llega del Gateway ------------------------------------------------------

  private async handle(frame: Frame, generation: number): Promise<void> {
    const kind = frame.type
    if (kind === 'registered') {
      this.renewed = false
      this.retryDelay = RETRY_MIN_MS
      this.server = serverCard(frame.server) ?? this.server
      this.setState('online')
      this.deps.log('info', `outside: registered (${String(frame.verdict ?? 'ok')})`)
      return
    }
    if (kind === 'server.changed') {
      const server = serverCard(frame.server)
      if (server) this.server = server
      this.reportServer()
      return
    }
    if (kind === 'window.open') {
      const id = String(frame.window ?? '')
      if (!id) return
      const via = toVia(frame.via)
      this.dispatch.open(id, via, toSessions(frame.sessions))
      // El puente de canales vuelve a abrirse con cada conexión: no es un uso.
      if (via.window !== CHANNELS_WINDOW) this.use('opened', via)
      this.deps.onStatus(this.status())
      return
    }
    if (kind === 'window.update') {
      this.dispatch.update(String(frame.window ?? ''), toSessions(frame.sessions))
      this.deps.onStatus(this.status())
      return
    }
    if (kind === 'window.close') {
      const id = String(frame.window ?? '')
      const window = this.dispatch.get(id)
      this.dispatch.close(id)
      if (window && window.via.window !== CHANNELS_WINDOW) this.use('closed', window.via)
      this.deps.onStatus(this.status())
      return
    }
    if (kind === 'request') {
      await this.request(frame, generation)
      return
    }
    await this.fileFrame(frame, generation)
  }

  private async request(frame: Frame, generation: number): Promise<void> {
    const id = frame.id
    const method = typeof frame.method === 'string' ? frame.method : ''
    let params = record(frame.params) ?? {}
    const window = this.dispatch.get(String(frame.window ?? ''))
    const reply = (answer: Frame) => {
      if (generation === this.generation) this.send({ type: 'response', id, ...answer })
    }
    if (!method) {
      reply({ ok: false, error: { code: 'INVALID_FRAME', message: 'A request needs a method', retryable: false, details: {} } })
      return
    }
    if (!reachableFromOutside(method, params)) {
      reply({
        ok: false,
        error: { code: 'REMOTE_FORBIDDEN', message: `${method} is only for this computer's app`, retryable: false, details: {} },
      })
      return
    }
    if (window && VIA_METHODS.has(method) && params.via === undefined) {
      params = { ...params, via: window.via }
    }
    if (window && (method === 'session.turn.start' || method === 'session.turn.steer') && typeof params.session_id === 'string') {
      this.use('message', window.via, params.session_id)
    }
    try {
      const result = await this.deps.request(method, params)
      reply({ ok: true, result })
    } catch (error) {
      reply({ ok: false, error: errorOf(error) })
    }
  }

  private async fileFrame(frame: Frame, generation: number): Promise<void> {
    const kind = typeof frame.type === 'string' ? frame.type : ''
    const id = frame.id
    const files = this.deps.files
    const answer = (value: Frame) => {
      if (generation === this.generation) this.send({ id, ...value })
    }
    try {
      switch (kind) {
        case 'file.open':
          answer({ type: 'file.opened', ...(await files.open(frame.kind, frame.params)) })
          return
        case 'file.read':
          answer({ type: 'file.data', ...(await files.read(frame.handle, frame.offset, frame.length)) })
          return
        case 'file.close':
          await files.close(frame.handle)
          return
        case 'upload.begin':
          answer({ type: 'upload.ready', handle: await files.beginUpload(frame.name) })
          return
        case 'upload.chunk':
          await files.chunk(frame.handle, frame.data)
          answer({ type: 'upload.ack' })
          return
        case 'upload.end':
          answer({ type: 'upload.done', ...(await files.endUpload(frame.handle)) })
          return
        case 'upload.abort':
          await files.abortUpload(frame.handle)
          return
        default:
          return
      }
    } catch (error) {
      const failed = errorOf(error)
      answer({ type: `${kind}.error`, error: { code: failed.code, message: failed.message } })
    }
  }

  /** Una línea del registro: quién (su nombre y desde dónde) y qué hizo. */
  private use(kind: OutsideUse['kind'], via: WindowVia, sessionId?: string): void {
    const entry: OutsideUse = {
      at: (this.deps.now?.() ?? new Date()).toISOString(),
      kind,
      label: via.label || via.device || via.window,
      window: via.window,
    }
    if (sessionId) entry.session_id = sessionId
    this.deps.onUse(entry)
  }
}
