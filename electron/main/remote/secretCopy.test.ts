import { describe, expect, it, vi } from 'vitest'
import type { EngineStatus } from '../engine/EngineSupervisor'
import { copySecret, type SecretCopyEngines } from './secretCopy'

function status(environment: { id: string; public_key?: string } | null, extra: Partial<EngineStatus> = {}): EngineStatus {
  return {
    state: 'ready',
    capabilities: { secret_copy_v1: true },
    environment: environment ? { name: 'x', name_set: true, ...environment } : null,
    ...extra,
  } as unknown as EngineStatus
}

function pool(entries: Record<string, { status: EngineStatus; answer?: (method: string, params: unknown) => unknown }>) {
  const calls: Array<[string, string, unknown]> = []
  const engines: SecretCopyEngines = {
    get: (id) => ({
      status: () => entries[id].status,
      request: vi.fn(async (method: string, params?: unknown) => {
        calls.push([id, method, params])
        return entries[id].answer?.(method, params) ?? null
      }),
    }),
  }
  return { engines, calls }
}

describe('copySecret', () => {
  it('seals for the key the destination brought and returns only what was filled', async () => {
    const { engines, calls } = pool({
      local: {
        status: status({ id: 'env-pc', public_key: 'x25519:pc' }),
        answer: () => ({ envelope: { v: 1, to: 'env-srv', data: 'sealed' }, fields: ['api_key'] }),
      },
      srv: {
        status: status({ id: 'env-srv', public_key: 'x25519:srv' }),
        answer: () => ({ kind: 'provider', key: 'id:abc', filled: ['api_key'], from: 'env-pc' }),
      },
    })
    const result = await copySecret(engines, { from: 'local', to: 'srv', kind: 'provider', key: 'id:abc' })
    expect(result).toEqual({ kind: 'provider', key: 'id:abc', filled: ['api_key'] })
    expect(calls).toEqual([
      ['local', 'secret.export', { kind: 'provider', key: 'id:abc', to: { id: 'env-srv', public_key: 'x25519:srv' } }],
      ['srv', 'secret.import', { envelope: { v: 1, to: 'env-srv', data: 'sealed' } }],
    ])
    expect(JSON.stringify(result)).not.toContain('sealed')
  })

  it('reads nothing for a destination that cannot open it', async () => {
    const { engines, calls } = pool({
      local: { status: status({ id: 'env-pc', public_key: 'x25519:pc' }) },
      old: { status: status({ id: 'env-old' }) },
      off: { status: status({ id: 'env-off', public_key: 'x25519:off' }, { state: 'failed' }) },
      bare: { status: status({ id: 'env-bare', public_key: 'x25519:bare' }, { capabilities: {} }) },
    })
    await expect(copySecret(engines, { from: 'local', to: 'old', kind: 'mcp_remote', key: 'docs' })).rejects.toMatchObject({ code: 'NO_PUBLIC_KEY' })
    await expect(copySecret(engines, { from: 'local', to: 'off', kind: 'mcp_remote', key: 'docs' })).rejects.toMatchObject({ code: 'ENGINE_OFFLINE' })
    await expect(copySecret(engines, { from: 'local', to: 'bare', kind: 'mcp_remote', key: 'docs' })).rejects.toMatchObject({ code: 'SECRET_COPY_UNSUPPORTED' })
    await expect(copySecret(engines, { from: 'local', to: 'local', kind: 'mcp_remote', key: 'docs' })).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
    expect(calls).toEqual([])
  })
})
