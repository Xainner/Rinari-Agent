import { beforeEach, describe, expect, it } from 'vitest'

import type { EngineStatus } from '../platform/engineStatus'
import type { EnginesView } from '../../electron/shared/contracts'
import { environmentLabel, environmentOf, useEnvironments } from './environments'

const SERVER = 'http://srv.example.test:18751'

function status(engine: string, environment: { name: string; name_set: boolean }): EngineStatus {
  return {
    engine,
    state: 'ready',
    environment: { id: `env_${engine}`, ...environment },
    capabilities: {},
  } as unknown as EngineStatus
}

function view(remotes: Array<{ id: string; name: string; server?: string }>, statuses: EngineStatus[]): EnginesView {
  return {
    active: 'local',
    remotes: remotes.map((remote) => ({ server: SERVER, device_id: 'dev', paired_at: '2026-12-08T00:00:00Z', ...remote })),
    statuses,
    pcs: [],
  } as unknown as EnginesView
}

const label = (engine: string) => environmentLabel(environmentOf(engine), 'Este equipo')

describe('environment names', () => {
  beforeEach(() => {
    useEnvironments.setState({ environments: [], defaultEngine: 'local', draftEngine: null, settingsEngine: null })
  })

  it('a server paired by its address goes by the name it gives itself', () => {
    useEnvironments.getState().applyView(view([{ id: 'srv', name: 'srv.example.test:18751' }], [status('srv', { name: 'nube', name_set: false })]))
    expect(label('srv')).toBe('nube')
  })

  it('until it says it, the address', () => {
    useEnvironments.getState().applyView(view([{ id: 'srv', name: 'srv.example.test:18751' }], []))
    expect(label('srv')).toBe('srv.example.test:18751')
  })

  it('a name chosen when pairing wins over the machine name', () => {
    useEnvironments.getState().applyView(view([{ id: 'srv', name: 'Servidor de casa' }], [status('srv', { name: 'nube', name_set: false })]))
    expect(label('srv')).toBe('Servidor de casa')
  })

  it('the name the owner gave the environment wins over everything', () => {
    useEnvironments.getState().applyView(view([{ id: 'srv', name: 'Servidor de casa' }], [status('srv', { name: 'Taller', name_set: true })]))
    expect(label('srv')).toBe('Taller')
  })

  it('a PC a server offers says which server it comes through; the server does not', () => {
    const withPc = { ...view([{ id: 'srv', name: 'Servidor de casa' }], []), pcs: [{ id: 'pc-2', name: 'Laptop', remote: 'srv' }] } as unknown as EnginesView
    useEnvironments.getState().applyView(withPc)
    expect(environmentOf('pc-2')?.via).toBe('srv')
    expect(environmentOf('srv')?.via).toBeUndefined()
    useEnvironments.getState().applyStatus(status('pc-2', { name: 'laptop', name_set: false }))
    expect(environmentOf('pc-2')?.via).toBe('srv')
  })

  it('a new status follows the machine name instead of keeping the last one', () => {
    useEnvironments.getState().applyView(view([{ id: 'srv', name: 'srv.example.test:18751' }], [status('srv', { name: 'nube', name_set: false })]))
    useEnvironments.getState().applyStatus(status('srv', { name: 'nube-2', name_set: false }))
    expect(label('srv')).toBe('nube-2')
    expect(environmentOf('srv')?.pairingName).toBe('srv.example.test:18751')
  })

  it('this computer without a name is still «Este equipo»', () => {
    useEnvironments.getState().applyView(view([], [status('local', { name: 'mi-pc', name_set: false })]))
    expect(label('local')).toBe('Este equipo')
  })
})
