// «Usar este equipo desde fuera»: la conexión de salida contra un Gateway falso.
import { describe, expect, it, vi } from 'vitest'

import type { Hello } from '../../shared/protocol'
import type { SocketLike } from '../engine/WebSocketTransport'
import { CLOSE_DUPLICATE, CLOSE_REMOVED, CLOSE_UNPAIRED, HostLink, SECRET_METHODS_FROM_OUTSIDE, hostSocketUrl, reachableFromOutside, type HostLinkDeps } from './hostLink'
import { ENGINE_METHODS } from '../../../src/types/protocol.generated'
import type { HostFiles } from './hostFiles'

type Listener = (event: never) => void

class GatewaySocket implements SocketLike {
  readyState = 0
  readonly sent: Array<Record<string, unknown>> = []
  closedWith: number | null = null
  private readonly listeners = new Map<string, Listener[]>()

  constructor(
    readonly url: string,
    readonly headers: Record<string, string>,
  ) {}

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) (listener as (e: unknown) => void)(event)
  }

  open(): void {
    this.readyState = 1
    this.emit('open', {})
  }

  frame(value: Record<string, unknown>): void {
    this.emit('message', { data: JSON.stringify(value) })
  }

  drop(code: number, reason = ''): void {
    this.readyState = 3
    this.emit('close', { code, reason })
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>)
  }

  close(code?: number): void {
    this.closedWith = code ?? 1000
    this.readyState = 3
  }
}

const hello = (id = 'env-pc'): Hello => ({
  type: 'hello',
  protocol: 'rinari-engine',
  protocol_version: 1,
  engine_version: '0.9.0',
  capabilities: {},
  home_id: 'home',
  environment: { id, name: 'PC de casa', name_set: true, public_key: 'x25519:k' },
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup(overrides: Partial<HostLinkDeps> = {}) {
  const sockets: GatewaySocket[] = []
  const timers: Array<() => void> = []
  let identity = hello()
  const files = {
    open: vi.fn(async () => ({ handle: 'f1', size: 3, mtime: 1, name: 'a.txt', mime: 'text/plain' })),
    read: vi.fn(async () => ({ data: 'YWJj', sha256: 'abc' })),
    close: vi.fn(async () => undefined),
    beginUpload: vi.fn(async () => 'u1'),
    chunk: vi.fn(async () => undefined),
    endUpload: vi.fn(async () => ({ path: 'C:/up/a.txt', name: 'a.txt' })),
    abortUpload: vi.fn(async () => undefined),
    closeAll: vi.fn(async () => undefined),
  }
  const deps: HostLinkDeps = {
    socket: (url, headers) => {
      const socket = new GatewaySocket(url, headers)
      sockets.push(socket)
      return socket
    },
    hello: () => identity,
    request: vi.fn(async (method: string) => ({ echo: method })),
    renew: vi.fn(async () => {
      identity = hello('env-renewed')
      return identity.environment ?? null
    }),
    files: files as unknown as HostFiles,
    onStatus: vi.fn(),
    onUse: vi.fn(),
    log: vi.fn(),
    setTimer: (callback) => {
      timers.push(callback)
      return timers.length
    },
    clearTimer: () => undefined,
    ...overrides,
  }
  const link = new HostLink(deps)
  return { link, deps, sockets, timers, files, setIdentity: (next: Hello | null) => (identity = next as Hello) }
}

function online(link: HostLink, sockets: GatewaySocket[]) {
  link.enable({ remote: 'srv', server: 'https://rinari.example.test', token: 'tok' })
  const socket = sockets.at(-1) as GatewaySocket
  socket.open()
  socket.frame({ type: 'registered', verdict: 'new' })
  return socket
}

describe('HostLink', () => {
  it('registers with the hello of this computer, with the device token, and comes online', () => {
    const { link, sockets } = setup()
    const socket = online(link, sockets)
    expect(hostSocketUrl('https://rinari.example.test')).toBe('wss://rinari.example.test/remote/v1/host')
    expect(socket.url).toBe('wss://rinari.example.test/remote/v1/host')
    expect(socket.headers).toEqual({ authorization: 'Bearer tok' })
    expect(socket.sent[0]).toEqual({ type: 'register', hello: hello(), offered: true })
    expect(link.status()).toMatchObject({ state: 'online', remote: 'srv', windows: [] })
  })

  it('waits for the Engine when it is not ready', () => {
    const { link, sockets, setIdentity } = setup()
    setIdentity(null)
    link.enable({ remote: 'srv', server: 'https://rinari.example.test', token: 'tok' })
    expect(sockets).toHaveLength(0)
    expect(link.status().state).toBe('waiting-engine')
    setIdentity(hello())
    link.engineReady()
    expect(sockets).toHaveLength(1)
  })

  it('answers a window with its own id, puts its origin on a message and logs it', async () => {
    const { link, sockets, deps } = setup()
    const socket = online(link, sockets)
    socket.frame({ type: 'window.open', window: 'w1', via: { window: 'desktop', device: 'dev_1', label: 'Portátil' }, sessions: null })
    expect(link.status().windows).toEqual([{ id: 'w1', label: 'Portátil', window: 'desktop' }])
    socket.frame({ type: 'request', id: 'rm1-1', window: 'w1', method: 'session.turn.start', params: { session_id: 's1', message: 'hola' } })
    await flush()
    expect(deps.request).toHaveBeenCalledWith('session.turn.start', {
      session_id: 's1',
      message: 'hola',
      via: { window: 'desktop', device: 'dev_1', label: 'Portátil' },
    })
    expect(socket.sent.at(-1)).toEqual({ type: 'response', id: 'rm1-1', ok: true, result: { echo: 'session.turn.start' } })
    const kinds = (deps.onUse as ReturnType<typeof vi.fn>).mock.calls.map(([entry]) => [entry.kind, entry.label, entry.window, entry.session_id])
    expect(kinds).toEqual([
      ['opened', 'Portátil', 'desktop', undefined],
      ['message', 'Portátil', 'desktop', 's1'],
    ])
  })

  it('keeps host methods for this app and reports Engine errors as they are', async () => {
    const { link, sockets } = setup({
      request: vi.fn(async () => {
        throw Object.assign(new Error('no such session'), { code: 'SESSION_NOT_FOUND', retryable: false })
      }),
    })
    const socket = online(link, sockets)
    socket.frame({ type: 'request', id: 1, window: 'w1', method: 'host.declare', params: {} })
    socket.frame({ type: 'request', id: 2, window: 'w1', method: 'session.get', params: {} })
    await flush()
    expect(socket.sent.find((frame) => frame.id === 1)).toMatchObject({ ok: false, error: { code: 'REMOTE_FORBIDDEN' } })
    expect(socket.sent.find((frame) => frame.id === 2)).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND', message: 'no such session' } })
  })

  it('lets a window from outside reach only the sealed key copy of the secrets', async () => {
    const request = vi.fn(async () => ({ ok: true }))
    const { link, sockets } = setup({ request })
    const socket = online(link, sockets)
    socket.frame({ type: 'request', id: 1, window: 'w1', method: 'secret.import', params: { envelope: {} } })
    socket.frame({ type: 'request', id: 2, window: 'w1', method: 'secret.reveal', params: {} })
    await flush()
    expect(socket.sent.find((frame) => frame.id === 1)).toMatchObject({ ok: true })
    expect(socket.sent.find((frame) => frame.id === 2)).toMatchObject({ ok: false, error: { code: 'REMOTE_FORBIDDEN' } })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('fails when a secret method of the schema is reachable from outside without being on the list', () => {
    // A new `secret.` method stays closed from outside until it is named here on purpose.
    const secrets = ENGINE_METHODS.filter((method) => method.startsWith('secret.'))
    expect(secrets.length).toBeGreaterThan(0)
    const reachable = secrets.filter((method) => reachableFromOutside(method))
    expect(reachable.every((method) => SECRET_METHODS_FROM_OUTSIDE.has(method))).toBe(true)
    expect([...SECRET_METHODS_FROM_OUTSIDE].every((method) => secrets.includes(method as (typeof secrets)[number]))).toBe(true)
    expect(reachableFromOutside('secret.reveal')).toBe(false)
    expect(reachableFromOutside('secret.export.plain')).toBe(false)
    expect(reachableFromOutside('host.declare')).toBe(false)
    expect(reachableFromOutside('session.get')).toBe(true)
  })

  it('never lets a window from outside turn on using this computer from the server', () => {
    expect(reachableFromOutside('environment.update', { direct: true })).toBe(false)
    expect(reachableFromOutside('environment.update', { direct: false })).toBe(false)
    expect(reachableFromOutside('environment.update', { name: 'Mi PC' })).toBe(true)
    expect(reachableFromOutside('environment.tool.run', {})).toBe(true)
  })

  it('sends events to the windows that watch them', () => {
    const { link, sockets } = setup()
    const socket = online(link, sockets)
    socket.frame({ type: 'window.open', window: 'w1', via: { window: 'mobile' }, sessions: ['s1'] })
    link.engineEvent({ type: 'event', event: 'turn.started', payload: { session_id: 's1' } })
    expect(socket.sent.at(-1)).toEqual({ type: 'event', to: ['w1'], frame: { type: 'event', event: 'turn.started', payload: { session_id: 's1' } } })
    socket.frame({ type: 'window.close', window: 'w1' })
    expect(link.status().windows).toEqual([])
  })

  it('tells the server a new name even with no window open, and registers again with a new id', () => {
    const { link, sockets } = setup()
    const socket = online(link, sockets)
    const renamed = { type: 'event', event: 'environment.changed', payload: { environment: { id: 'env-pc', name: 'Estudio' } } }
    link.engineEvent(renamed)
    expect(socket.sent.at(-1)).toEqual({ type: 'event', to: [], frame: renamed })
    link.engineEvent({ type: 'event', event: 'environment.changed', payload: { environment: { id: 'env-other', name: 'Estudio' } } })
    expect(sockets).toHaveLength(2)
  })

  it('renews the id once when the server sees it on another computer, and stops if it happens again', async () => {
    const { link, sockets, deps } = setup()
    link.enable({ remote: 'srv', server: 'https://rinari.example.test', token: 'tok' })
    sockets[0].open()
    sockets[0].drop(CLOSE_DUPLICATE)
    await flush()
    expect(deps.renew).toHaveBeenCalledTimes(1)
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    expect(sockets[1].sent[0]).toMatchObject({ type: 'register', hello: { environment: { id: 'env-renewed' } } })
    sockets[1].drop(CLOSE_DUPLICATE)
    await flush()
    expect(deps.renew).toHaveBeenCalledTimes(1)
    expect(sockets).toHaveLength(2)
    expect(link.status()).toMatchObject({ state: 'duplicate' })
  })

  it('stops when removed or unpaired, and retries otherwise', async () => {
    const removed = setup()
    online(removed.link, removed.sockets).drop(CLOSE_REMOVED)
    await flush()
    expect(removed.link.status().state).toBe('removed')
    expect(removed.timers).toHaveLength(0)

    const unpaired = setup()
    online(unpaired.link, unpaired.sockets).drop(CLOSE_UNPAIRED)
    await flush()
    expect(unpaired.link.status().state).toBe('unpaired')

    const flaky = setup()
    online(flaky.link, flaky.sockets).drop(1006)
    await flush()
    expect(flaky.link.status().state).toBe('retrying')
    flaky.timers[0]()
    expect(flaky.sockets).toHaveLength(2)
  })

  it('knows the turns asked from outside, so an update can wait for them', async () => {
    const { link, sockets } = setup()
    online(link, sockets)
    // A turn of this computer's app carries no `via`: it does not count.
    link.engineEvent({ type: 'event', event: 'turn.started', payload: { session_id: 's1', turn_id: 't-local' } })
    expect(link.outsideTurns()).toBe(0)
    await expect(link.outsideTurnsDone()).resolves.toBeUndefined()

    link.engineEvent({ type: 'event', event: 'turn.started', payload: { session_id: 's1', turn_id: 't1', via: { window: 'mobile', label: 'Portátil' } } })
    link.engineEvent({ type: 'event', event: 'turn.started', payload: { session_id: 's2', turn_id: 't2', via: { window: 'desktop' } } })
    expect(link.outsideTurns()).toBe(2)
    let done = false
    const waiting = link.outsideTurnsDone().then(() => (done = true))
    link.engineEvent({ type: 'event', event: 'turn.completed', payload: { session_id: 's1', turn_id: 't1' } })
    link.engineEvent({ type: 'event', event: 'turn.completed', payload: { session_id: 's1', turn_id: 't-local' } })
    await Promise.resolve()
    expect(done).toBe(false)
    link.engineEvent({ type: 'event', event: 'turn.failed', payload: { session_id: 's2', turn_id: 't2' } })
    await waiting
    expect(link.outsideTurns()).toBe(0)

    // An Engine that goes down ends its turns too, even with the link off.
    link.engineEvent({ type: 'event', event: 'turn.started', payload: { session_id: 's3', turn_id: 't3', via: { window: 'mobile' } } })
    const pending = link.outsideTurnsDone()
    link.disable()
    link.engineDown()
    await pending
    expect(link.outsideTurns()).toBe(0)
  })

  it('goes offline with the Engine and back when it is ready', () => {
    const { link, sockets } = setup()
    const socket = online(link, sockets)
    link.engineDown()
    expect(socket.closedWith).toBe(1001)
    expect(link.status().state).toBe('waiting-engine')
    link.engineReady()
    expect(sockets).toHaveLength(2)
  })

  it('serves files by ranges and uploads, and reports what failed', async () => {
    const { link, sockets, files } = setup()
    const socket = online(link, sockets)
    socket.frame({ type: 'file.open', id: 'h1', kind: 'artifact', params: { uri: 'artifact://a' } })
    socket.frame({ type: 'file.read', id: 'h2', handle: 'f1', offset: 0, length: 3 })
    socket.frame({ type: 'upload.begin', id: 'h3', name: 'a.txt', size: 3 })
    socket.frame({ type: 'upload.chunk', id: 'h4', handle: 'u1', data: 'YWJj' })
    socket.frame({ type: 'upload.end', id: 'h5', handle: 'u1' })
    await flush()
    expect(socket.sent.find((frame) => frame.id === 'h1')).toMatchObject({ type: 'file.opened', handle: 'f1', size: 3 })
    expect(socket.sent.find((frame) => frame.id === 'h2')).toEqual({ type: 'file.data', id: 'h2', data: 'YWJj', sha256: 'abc' })
    expect(socket.sent.find((frame) => frame.id === 'h3')).toEqual({ type: 'upload.ready', id: 'h3', handle: 'u1' })
    expect(socket.sent.find((frame) => frame.id === 'h4')).toEqual({ type: 'upload.ack', id: 'h4' })
    expect(socket.sent.find((frame) => frame.id === 'h5')).toEqual({ type: 'upload.done', id: 'h5', path: 'C:/up/a.txt', name: 'a.txt' })

    files.open.mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'NOT_FOUND' }))
    socket.frame({ type: 'file.open', id: 'h6', kind: 'artifact', params: { uri: 'artifact://gone' } })
    await flush()
    expect(socket.sent.find((frame) => frame.id === 'h6')).toEqual({ type: 'file.open.error', id: 'h6', error: { code: 'NOT_FOUND', message: 'gone' } })
  })

  it('tells its Engine the server it is offered through, its chats and whether it is connected', () => {
    const onServer = vi.fn()
    const { link, sockets } = setup({ onServer })
    link.enable({ remote: 'srv', server: 'https://rinari.example.test', token: 'tok' })
    expect(onServer).not.toHaveBeenCalled() // nothing known yet
    const socket = sockets.at(-1) as GatewaySocket
    socket.open()
    socket.frame({ type: 'registered', verdict: 'same', server: { name: 'Mi servidor', channels: ['whatsapp', 'telegram'] } })
    expect(onServer).toHaveBeenLastCalledWith({ name: 'Mi servidor', online: true, channels: ['telegram', 'whatsapp'], environments: [] })
    expect(link.serverInfo()).toEqual({ name: 'Mi servidor', online: true, channels: ['telegram', 'whatsapp'], environments: [] })
    socket.frame({ type: 'server.changed', server: { name: 'Mi servidor', channels: ['telegram'] } })
    expect(onServer).toHaveBeenLastCalledWith({ name: 'Mi servidor', online: true, channels: ['telegram'], environments: [] })
    socket.drop(1006)
    expect(onServer).toHaveBeenLastCalledWith({ name: 'Mi servidor', online: false, channels: ['telegram'], environments: [] })
    link.disable()
    expect(onServer).toHaveBeenLastCalledWith(null)
    expect(link.serverInfo()).toBeNull()
  })

  it('tells its Engine where an errand can go, reachable only while connected (E6a)', () => {
    const onServer = vi.fn()
    const { link, sockets } = setup({ onServer })
    link.enable({ remote: 'srv', server: 'https://rinari.example.test', token: 'tok' })
    const socket = sockets.at(-1) as GatewaySocket
    socket.open()
    const environments = [
      { id: 'env-srv', name: 'Servidor', online: true },
      { id: 'env-pc2', name: 'Portátil', online: false },
      { id: 'env-srv', name: 'Repetido', online: true },
      { id: '', name: 'Sin id', online: true },
      'raro',
    ]
    socket.frame({ type: 'registered', verdict: 'same', server: { name: 'Servidor', channels: [], environments } })
    expect(link.serverInfo()?.environments).toEqual([
      { id: 'env-srv', name: 'Servidor', online: true },
      { id: 'env-pc2', name: 'Portátil', online: false },
    ])
    socket.drop(1006)
    expect(onServer.mock.lastCall?.[0].environments).toEqual([
      { id: 'env-srv', name: 'Servidor', online: false },
      { id: 'env-pc2', name: 'Portátil', online: false },
    ])
  })

  it('links without offering this computer: it registers so, and outside it reads off', () => {
    const onServer = vi.fn()
    const { link, sockets } = setup({ onServer })
    link.enable({ remote: 'srv', server: 'https://rinari.example.test', token: 'tok' }, false)
    const socket = sockets.at(-1) as GatewaySocket
    socket.open()
    expect(socket.sent[0]).toEqual({ type: 'register', hello: hello(), offered: false })
    socket.frame({ type: 'registered', verdict: 'same', server: { name: 'Mi servidor', channels: ['telegram'], environments: [{ id: 'env-srv', name: 'Mi servidor', online: true }] } })
    expect(link.status()).toEqual({ state: 'off', remote: null, windows: [], detail: null })
    // Its Engine can still deliver through that server and ask it for errands;
    // the server sends it none (D11).
    expect(onServer).toHaveBeenLastCalledWith({ name: 'Mi servidor', online: true, channels: ['telegram'], environments: [{ id: 'env-srv', name: 'Mi servidor', online: true }] })
    // Offering it registers again, now offered.
    link.enable({ remote: 'srv', server: 'https://rinari.example.test', token: 'tok' }, true)
    const offered = sockets.at(-1) as GatewaySocket
    expect(offered).not.toBe(socket)
    offered.open()
    expect(offered.sent[0]).toEqual({ type: 'register', hello: hello(), offered: true })
  })

  it('shows the server chats window as a use only while a chat is bound here', () => {
    const { link, sockets, deps } = setup()
    const socket = online(link, sockets)
    socket.frame({ type: 'window.open', window: 'bridge', via: { window: 'channels' }, sessions: [] })
    expect(link.status().windows).toEqual([])
    expect(deps.onUse).not.toHaveBeenCalled()
    socket.frame({ type: 'window.update', window: 'bridge', sessions: ['s1'] })
    expect(link.status().windows).toEqual([{ id: 'bridge', label: 'channels', window: 'channels' }])
  })

  it('«Cortar» closes the connection, logs the windows and stays off', () => {
    const { link, sockets, deps } = setup()
    const socket = online(link, sockets)
    socket.frame({ type: 'window.open', window: 'w1', via: { window: 'web', label: 'Navegador' }, sessions: null })
    link.disable()
    expect(socket.closedWith).toBe(1000)
    expect(link.status()).toMatchObject({ state: 'off', remote: null, windows: [] })
    const last = (deps.onUse as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]
    expect(last).toMatchObject({ kind: 'closed', label: 'Navegador' })
  })
})
