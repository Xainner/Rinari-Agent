// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge } from '../../platform/testBridge'
import { resetEnvironmentsForTests } from '../../platform/environments'
import { engineApi } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'

const moved = vi.hoisted(() => vi.fn())
vi.mock('../environments/continueElsewhere', async (original) => ({
  ...(await original<typeof import('../environments/continueElsewhere')>()),
  movePresence: moved,
}))

import PresenceMoveOffer, { serverToOffer } from './PresenceMoveOffer'

const CAN = { session_continue_v1: true, presence_v1: true }
const pc: EnvironmentView = { engine: 'local', name: 'PC de casa', machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: CAN }
const server: EnvironmentView = { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', server: 'https://srv.example.test', capabilities: CAN }

let restore: (() => void) | undefined

function serverHas(enabled: boolean) {
  // Once moved, she is on there and off here, as the Engines would say.
  return vi.spyOn(engineApi, 'presenceGet').mockImplementation(async (engine) => {
    const there = enabled || moved.mock.calls.length > 0
    return { presence: { enabled: engine === 'srv' ? there : !there, session: null } } as never
  })
}

function mount() {
  return render(<I18nProvider lang="es"><PresenceMoveOffer /></I18nProvider>)
}

beforeEach(() => {
  resetEnvironmentsForTests()
  restore = setPlatformForTests(createTestBridge())
  useEnvironments.setState({ environments: [pc, server] })
  usePresenceStore.setState({ supported: true, loaded: true, enabled: true, engine: 'local', sessionId: 'ses_presence' })
  moved.mockReset()
  moved.mockResolvedValue({ id: 'ses_there' })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  restore?.()
  resetEnvironmentsForTests()
  localStorage.clear()
})

describe('offering to move her when a server connects (vivir en el servidor, pieza 2)', () => {
  it('offers a connected server that can have her and was not asked', () => {
    expect(serverToOffer([pc, server], [])?.engine).toBe('srv')
    expect(serverToOffer([pc, server], ['env_srv'])).toBeNull()
    expect(serverToOffer([pc, { ...server, state: 'restarting' }], [])).toBeNull()
    expect(serverToOffer([pc, { ...server, capabilities: { presence_v1: true } }], [])).toBeNull()
    expect(serverToOffer([{ ...pc, capabilities: {} }, server], [])).toBeNull()
  })

  it('asks once and, with a yes, moves her there', async () => {
    serverHas(false)
    mount()
    expect(await screen.findByText('¿Mudar a Rinari a Servidor?')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Mudarla' }))
    await waitFor(() => expect(moved).toHaveBeenCalledWith('local', 'srv', 'es', 'Este equipo', expect.any(Function)))
    await waitFor(() => expect(usePresenceStore.getState().engine).toBe('srv'))
    cleanup()
    usePresenceStore.setState({ engine: 'local', enabled: true })
    mount()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText('¿Mudar a Rinari a Servidor?')).toBeNull()
  })

  it('once moved, asks whether she may use this computer from there', async () => {
    serverHas(false)
    useEnvironments.setState({ environments: [{ ...pc, capabilities: { ...CAN, environment_direct_v1: true } }, server] })
    vi.spyOn(engineApi, 'environmentGet').mockResolvedValue({ environment: { id: 'env_pc', name: 'PC de casa', name_set: true, public_key: null, direct: false } })
    const update = vi.spyOn(engineApi, 'environmentUpdate').mockResolvedValue({ environment: { id: 'env_pc', name: 'PC de casa', name_set: true, public_key: null, direct: true } })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Mudarla' }))
    expect(await screen.findByText('¿Dejar que Rinari use esta PC desde Servidor?')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Permitir' }))
    await waitFor(() => expect(update).toHaveBeenCalledWith('local', { direct: true }))
  })

  it('a no leaves her here and is not asked again', async () => {
    serverHas(false)
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Ahora no' }))
    expect(moved).not.toHaveBeenCalled()
    cleanup()
    mount()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText('¿Mudar a Rinari a Servidor?')).toBeNull()
  })

  it('on in two places, it lets go of the one that is not on the server and says so', async () => {
    serverHas(true)
    const release = vi.spyOn(engineApi, 'presenceRelease').mockResolvedValue({ presence: { enabled: false, session: null }, released: { id: 'ses_old' } } as never)
    usePresenceStore.setState({ engine: 'srv', duplicates: ['local'] })
    mount()
    await waitFor(() => expect(release).toHaveBeenCalledWith('local', 'es'))
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('never offers when the server already has her, nor when she lives elsewhere or is off', async () => {
    const get = serverHas(true)
    mount()
    await waitFor(() => expect(get).toHaveBeenCalledWith('srv'))
    expect(screen.queryByText('¿Mudar a Rinari a Servidor?')).toBeNull()
    cleanup()
    localStorage.clear()
    get.mockClear()
    usePresenceStore.setState({ enabled: false })
    mount()
    usePresenceStore.setState({ enabled: true, engine: 'srv' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(get).not.toHaveBeenCalled()
  })
})
