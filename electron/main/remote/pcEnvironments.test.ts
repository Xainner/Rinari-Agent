// Las PCs que un servidor emparejado ofrece desde fuera (D3).
import { describe, expect, it, vi } from 'vitest'

import { PcEnvironments, fetchEnvironments, parseEnvironments, pcEngineId } from './pcEnvironments'

const LIST = {
  environments: [
    { id: 'env-srv', name: 'Servidor', kind: 'server', state: 'online', engine_version: '0.9.0', protocol_version: 1 },
    { id: 'env-pc', name: 'PC de casa', kind: 'pc', state: 'online', engine_version: '0.9.0', protocol_version: 1, last_seen: 10 },
    { id: 'env-me', name: 'Este portátil', kind: 'pc', state: 'online', engine_version: '0.9.0', protocol_version: 1 },
    { id: 7, kind: 'pc' },
    'basura',
  ],
}

describe('pcEngineId', () => {
  it('is stable, distinct per server and looks like a paired server id', () => {
    const id = pcEngineId('srv-1', 'env-pc')
    expect(id).toBe(pcEngineId('srv-1', 'env-pc'))
    expect(id).not.toBe(pcEngineId('srv-2', 'env-pc'))
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('PcEnvironments', () => {
  it('lists the PCs of each server except this computer', () => {
    const pcs = new PcEnvironments()
    pcs.setOwn('env-me')
    expect(pcs.apply('srv-1', LIST)).toBe(true)
    expect(pcs.views()).toEqual([
      {
        id: pcEngineId('srv-1', 'env-pc'),
        remote: 'srv-1',
        environment_id: 'env-pc',
        name: 'PC de casa',
        state: 'online',
        engine_version: '0.9.0',
        last_seen: 10,
      },
    ])
    // La misma lista otra vez no cambia nada.
    expect(pcs.apply('srv-1', LIST)).toBe(false)
  })

  it('notices a PC that goes offline, a renewed own id and a forgotten server', () => {
    const pcs = new PcEnvironments()
    pcs.apply('srv-1', LIST)
    expect(pcs.views()).toHaveLength(2)
    expect(pcs.setOwn('env-me')).toBe(true)
    const offline = { environments: LIST.environments.map((row) => (typeof row === 'object' && row.id === 'env-pc' ? { ...row, state: 'offline' } : row)) }
    expect(pcs.apply('srv-1', offline)).toBe(true)
    expect(pcs.view(pcEngineId('srv-1', 'env-pc'))?.state).toBe('offline')
    expect(pcs.forgetRemote('srv-1')).toBe(true)
    expect(pcs.engineIds()).toEqual([])
  })

  it('knows the upload limit each server says (E6b)', () => {
    const pcs = new PcEnvironments()
    const limited = { environments: LIST.environments.map((row) => (typeof row === 'object' && typeof row.id === 'string' ? { ...row, upload_limit_bytes: 1_073_741_824 } : row)) }
    pcs.apply('srv-1', limited)
    pcs.apply('srv-2', LIST)
    expect(pcs.uploadLimits()).toEqual({ 'srv-1': 1_073_741_824 })
    expect(parseEnvironments({ environments: [{ id: 'x', kind: 'pc', upload_limit_bytes: -1 }] })[0].upload_limit_bytes).toBeNull()
  })

  it('ignores rows it does not understand', () => {
    expect(parseEnvironments(LIST).map((row) => row.id)).toEqual(['env-srv', 'env-pc', 'env-me'])
    expect(parseEnvironments(null)).toEqual([])
  })
})

describe('fetchEnvironments', () => {
  it('asks the list with the device token; an older Gateway has none', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(LIST), { status: 200 }))
    const rows = await fetchEnvironments(fetchFn as unknown as typeof fetch, 'https://rinari.example.test', 'tok')
    expect(rows).toHaveLength(3)
    const [url, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit]
    expect(url.toString()).toBe('https://rinari.example.test/remote/v1/environments')
    expect(init.headers).toEqual({ authorization: 'Bearer tok' })

    const old = vi.fn(async () => new Response('{}', { status: 404 }))
    expect(await fetchEnvironments(old as unknown as typeof fetch, 'https://rinari.example.test', 'tok')).toEqual([])
  })
})
