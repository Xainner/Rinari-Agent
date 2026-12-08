import { describe, expect, it, vi } from 'vitest'

import { EnginePool, EngineRoutes, LOCAL_ENGINE } from './EnginePool'
import type { EngineSupervisor } from './EngineSupervisor'

function fakeEngine(id: string) {
  return {
    id,
    start: vi.fn(async () => ({ state: 'ready' })),
    shutdown: vi.fn(async () => ({ state: 'stopped' })),
    status: () => ({ state: 'ready', engine: id }),
  } as unknown as EngineSupervisor & { start: ReturnType<typeof vi.fn>; shutdown: ReturnType<typeof vi.fn> }
}

describe('EnginePool', () => {
  it('always has this computer and keeps exactly the paired servers', async () => {
    const made = new Map<string, ReturnType<typeof fakeEngine>>()
    const pool = new EnginePool((id) => {
      const engine = fakeEngine(id)
      made.set(id, engine)
      return engine
    })
    expect(pool.ids()).toEqual([LOCAL_ENGINE])
    await pool.sync(['a', 'b'])
    expect(pool.ids()).toEqual([LOCAL_ENGINE, 'a', 'b'])
    expect(made.get('a')?.start).toHaveBeenCalledOnce()
    await pool.sync(['b'])
    expect(pool.ids()).toEqual([LOCAL_ENGINE, 'b'])
    expect(made.get('a')?.shutdown).toHaveBeenCalledOnce()
    expect(made.get(LOCAL_ENGINE)?.shutdown).not.toHaveBeenCalled()
    expect(pool.statuses().map((status) => status.engine)).toEqual([LOCAL_ENGINE, 'b'])
  })

  it('names a forgotten environment instead of sending to another one', () => {
    const pool = new EnginePool(fakeEngine)
    expect(pool.get(undefined).id).toBe(LOCAL_ENGINE)
    expect(() => pool.get('gone')).toThrow(expect.objectContaining({ code: 'ENGINE_UNKNOWN' }))
  })

  it('closes every Engine on quit', async () => {
    const pool = new EnginePool(fakeEngine)
    await pool.sync(['a'], false)
    await pool.shutdownAll()
    for (const id of pool.ids()) expect((pool.get(id) as ReturnType<typeof fakeEngine>).shutdown).toHaveBeenCalled()
  })
})

describe('EngineRoutes', () => {
  it('learns whose conversation, approval and question each id is', () => {
    const routes = new EngineRoutes()
    routes.learnResult('srv', { sessions: [{ id: 's1' }, { id: 's2' }] })
    routes.learnEvent('srv', { event: 'approval.requested', payload: { session_id: 's3', approval_id: 'ap1' } })
    routes.learnEvent(LOCAL_ENGINE, { event: 'session.created', payload: { session: { id: 's4' } } })
    routes.learnResult('srv', { approvals: [{ approval_id: 'ap2' }] })
    expect(routes.ownerOf({ session_id: 's1' })).toBe('srv')
    expect(routes.ownerOf({ ref: 's2' })).toBe('srv')
    expect(routes.ownerOf({ approval_id: 'ap1' })).toBe('srv')
    expect(routes.ownerOf({ approval_id: 'ap2' })).toBe('srv')
    expect(routes.ownerOf({ session_id: 's4' })).toBe(LOCAL_ENGINE)
    expect(routes.ownerOf({ session_id: 'unknown' })).toBeNull()
    expect(routes.ownerOf(null)).toBeNull()
  })

  it('remembers what the renderer sent to an environment by name, and forgets a removed one', () => {
    const routes = new EngineRoutes()
    routes.learnParams('srv', { session_id: 's9', message: 'hola' })
    expect(routes.sessionOwner('s9')).toBe('srv')
    routes.learnResult('srv', { session: { id: 's10' } })
    routes.forget('srv')
    expect(routes.sessionOwner('s9')).toBeNull()
    expect(routes.ownerOf({ session_id: 's10' })).toBeNull()
  })
})
