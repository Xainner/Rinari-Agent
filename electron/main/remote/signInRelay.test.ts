import { createServer } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import type { EngineStatus } from '../engine/EngineSupervisor'
import { SignInRelay, loopbackRedirect, type RelayEngine } from './signInRelay'

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function engine(port: number, answers: Array<{ status: number; text: string }> = [], capable = true) {
  const calls: Array<[string, unknown]> = []
  const fake: RelayEngine = {
    status: () => ({ state: 'ready', capabilities: capable ? { oauth_relay_v1: true } : {} }) as unknown as EngineStatus,
    request: vi.fn(async (method: string, params?: unknown) => {
      calls.push([method, params])
      if (method === 'mcp.auth.start') {
        return {
          name: 'notion',
          flow_id: 'flow-1',
          authorize_url: 'https://auth.example.test/authorize?x=1',
          redirect_uri: `http://127.0.0.1:${port}/callback`,
          browser_opened: false,
          client: 'registered',
          expires_at: new Date(Date.now() + 300_000).toISOString(),
        }
      }
      if (method === 'mcp.auth.callback') return { name: 'notion', ...(answers.shift() ?? { status: 200, text: 'Rinari is connected. You can close this tab.' }) }
      return { name: 'notion', cancelled: true }
    }),
  }
  return { fake, calls }
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('SignInRelay', () => {
  it('opens the browser here and hands the callback to the other Engine', async () => {
    const port = await freePort()
    const { fake, calls } = engine(port)
    const opened: string[] = []
    const relay = new SignInRelay({ engine: () => fake, openExternal: async (url) => void opened.push(url) })
    const start = await relay.start({ engine: 'srv', name: 'notion' })
    expect(calls[0]).toEqual(['mcp.auth.start', { name: 'notion', open_browser: false }])
    expect(start).toMatchObject({ flow_id: 'flow-1', browser_opened: true })
    expect(opened).toEqual(['https://auth.example.test/authorize?x=1'])

    const response = await fetch(`http://127.0.0.1:${port}/callback?code=abc&state=s1&state=ignored`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('Rinari is connected.')
    expect(calls[1]).toEqual(['mcp.auth.callback', { name: 'notion', flow_id: 'flow-1', query: { code: 'abc', state: 's1' } }])
    await settle()
    expect(relay.waiting()).toBe(0)
    await expect(fetch(`http://127.0.0.1:${port}/callback?code=again`)).rejects.toThrow()
  })

  it('keeps waiting after a callback that is not this sign-in, and ignores other paths', async () => {
    const port = await freePort()
    const { fake, calls } = engine(port, [{ status: 400, text: 'This sign-in link does not belong to the sign-in Rinari is waiting for.' }])
    const relay = new SignInRelay({ engine: () => fake, openExternal: async () => undefined })
    await relay.start({ engine: 'srv', name: 'notion' })
    expect((await fetch(`http://127.0.0.1:${port}/favicon.ico`)).status).toBe(404)
    const wrong = await fetch(`http://127.0.0.1:${port}/callback?code=x&state=other`)
    expect(wrong.status).toBe(400)
    await settle()
    expect(relay.waiting()).toBe(1)
    const right = await fetch(`http://127.0.0.1:${port}/callback?code=x&state=s1`)
    expect(right.status).toBe(200)
    await settle()
    expect(relay.waiting()).toBe(0)
    expect(calls.filter(([method]) => method === 'mcp.auth.callback')).toHaveLength(2)
  })

  it('says the port is busy here and cancels the sign-in there', async () => {
    const port = await freePort()
    const blocker = createServer()
    await new Promise<void>((resolve) => blocker.listen(port, '127.0.0.1', () => resolve()))
    try {
      const { fake, calls } = engine(port)
      const relay = new SignInRelay({ engine: () => fake, openExternal: async () => undefined })
      await expect(relay.start({ engine: 'srv', name: 'notion' })).rejects.toMatchObject({
        code: 'MCP_AUTH_FAILED',
        details: { code: 'OAUTH_PORT_IN_USE', hint: 'relay_port_busy' },
      })
      expect(calls.map(([method]) => method)).toEqual(['mcp.auth.start', 'mcp.auth.cancel'])
      expect(relay.waiting()).toBe(0)
    } finally {
      blocker.close()
    }
  })

  it('refuses an environment that cannot finish a sign-in from here', async () => {
    const { fake, calls } = engine(1, [], false)
    const relay = new SignInRelay({ engine: () => fake, openExternal: async () => undefined })
    await expect(relay.start({ engine: 'srv', name: 'notion' })).rejects.toMatchObject({ details: { hint: 'relay_unsupported' } })
    expect(calls).toEqual([])
  })

  it('stops listening when the sign-in ends there or is cancelled here', async () => {
    const port = await freePort()
    const { fake, calls } = engine(port)
    const relay = new SignInRelay({ engine: () => fake, openExternal: async () => undefined })
    await relay.start({ engine: 'srv', name: 'notion' })
    relay.engineEvent('other', { event: 'mcp.auth.finished', payload: { flow_id: 'flow-1' } })
    expect(relay.waiting()).toBe(1)
    relay.engineEvent('srv', { event: 'mcp.auth.finished', payload: { flow_id: 'flow-1', outcome: 'timed_out' } })
    expect(relay.waiting()).toBe(0)

    await relay.start({ engine: 'srv', name: 'notion' })
    await relay.cancel({ engine: 'srv', name: 'notion' })
    expect(relay.waiting()).toBe(0)
    expect(calls.at(-1)).toEqual(['mcp.auth.cancel', { name: 'notion' }])
    await expect(fetch(`http://127.0.0.1:${port}/callback?code=x`)).rejects.toThrow()
  })

  it('escapes what the other Engine says before showing it', async () => {
    const port = await freePort()
    const { fake } = engine(port, [{ status: 200, text: '<script>alert(1)</script>' }])
    const relay = new SignInRelay({ engine: () => fake, openExternal: async () => undefined })
    await relay.start({ engine: 'srv', name: 'notion' })
    const page = await (await fetch(`http://127.0.0.1:${port}/callback?code=x&state=s1`)).text()
    expect(page).not.toContain('<script>')
    expect(page).toContain('&#60;script&#62;')
  })
})

describe('SignInRelay with a provider subscription', () => {
  function providerEngine(port: number, capable = true) {
    const calls: Array<[string, unknown]> = []
    const fake: RelayEngine = {
      status: () => ({ state: 'ready', capabilities: capable ? { provider_auth_relay_v1: true } : { oauth_relay_v1: true } }) as unknown as EngineStatus,
      request: vi.fn(async (method: string, params?: unknown) => {
        calls.push([method, params])
        if (method === 'provider.auth.start') {
          return {
            operation_id: 'op-1',
            provider_id: 'prov_1',
            status: 'waiting',
            authorization_url: 'https://auth.example.test/oauth/authorize?state=s1',
            user_code: null,
            expires_at: Date.now() / 1000 + 900,
            detail: '',
            redirect_uri: `http://localhost:${port}/auth/callback`,
          }
        }
        if (method === 'provider.auth.callback') return { provider_id: 'prov_1', status: 200, text: 'Rinari is connected. You can close this tab.' }
        return { provider_id: 'prov_1', status: 'cancelled' }
      }),
    }
    return { fake, calls }
  }

  it('starts with relay on that Engine, listens here and hands the return over', async () => {
    const port = await freePort()
    const { fake, calls } = providerEngine(port)
    const opened: string[] = []
    const relay = new SignInRelay({ engine: () => fake, openExternal: async (url) => void opened.push(url) })
    const start = await relay.start({ engine: 'srv', name: 'chatgpt', kind: 'provider' })
    expect(calls[0]).toEqual(['provider.auth.start', { ref: 'chatgpt', method: 'browser', relay: true }])
    expect(start).toMatchObject({ flow_id: 'op-1', authorize_url: 'https://auth.example.test/oauth/authorize?state=s1', browser_opened: true })
    expect(typeof start.expires_at).toBe('string')
    expect(opened).toEqual(['https://auth.example.test/oauth/authorize?state=s1'])

    const response = await fetch(`http://127.0.0.1:${port}/auth/callback?code=abc&state=s1`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('Rinari is connected.')
    expect(calls[1]).toEqual(['provider.auth.callback', { ref: 'chatgpt', operation_id: 'op-1', query: { code: 'abc', state: 's1' } }])
    await settle()
    expect(relay.waiting()).toBe(0)
  })

  it('a connector and a provider of the same name do not share a sign-in', async () => {
    const port = await freePort()
    const { fake, calls } = providerEngine(port)
    const relay = new SignInRelay({ engine: () => fake, openExternal: async () => undefined })
    await relay.start({ engine: 'srv', name: 'chatgpt', kind: 'provider' })
    // The connector's end does not stop the provider's sign-in.
    relay.engineEvent('srv', { event: 'mcp.auth.finished', payload: { flow_id: 'op-1' } })
    expect(relay.waiting()).toBe(1)
    // Still waiting: nothing stops.
    relay.engineEvent('srv', { event: 'provider.auth.updated', payload: { operation_id: 'op-1', status: 'waiting' } })
    expect(relay.waiting()).toBe(1)
    // Connected elsewhere (or cancelled, expired): the port here closes.
    relay.engineEvent('srv', { event: 'provider.auth.updated', payload: { operation_id: 'op-1', status: 'connected' } })
    expect(relay.waiting()).toBe(0)

    await relay.start({ engine: 'srv', name: 'chatgpt', kind: 'provider' })
    await relay.cancel({ engine: 'srv', name: 'chatgpt', kind: 'provider' })
    expect(calls.at(-1)).toEqual(['provider.auth.cancel', { ref: 'chatgpt' }])
    expect(relay.waiting()).toBe(0)
  })

  it('an Engine that cannot relay a provider sign-in is told to update', async () => {
    const port = await freePort()
    const { fake, calls } = providerEngine(port, false)
    const relay = new SignInRelay({ engine: () => fake, openExternal: async () => undefined })
    await expect(relay.start({ engine: 'srv', name: 'chatgpt', kind: 'provider' })).rejects.toMatchObject({ code: 'MCP_AUTH_FAILED' })
    expect(calls).toEqual([])
  })
})

describe('loopbackRedirect', () => {
  it('only takes a return to this computer', () => {
    expect(loopbackRedirect('http://127.0.0.1:5555/callback')).toEqual({ port: 5555, path: '/callback' })
    expect(loopbackRedirect('http://localhost:8080/cb')).toEqual({ port: 8080, path: '/cb' })
    expect(loopbackRedirect('https://127.0.0.1:5555/callback')).toBeNull()
    expect(loopbackRedirect('http://192.168.0.26:5555/callback')).toBeNull()
    expect(loopbackRedirect('http://127.0.0.1/callback')).toBeNull()
    expect(loopbackRedirect(42)).toBeNull()
  })
})
