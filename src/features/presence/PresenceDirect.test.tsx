// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { resetEnvironmentsForTests } from '../../platform/environments'
import { engineApi, type EnvironmentIdentity } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import PresenceDirect, { offerDirectUse } from './PresenceDirect'

const CAN = { environment_direct_v1: true, presence_v1: true }
const pc: EnvironmentView = { engine: 'local', name: 'PC de casa', machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: CAN }
const server: EnvironmentView = { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', server: 'https://srv.example.test', capabilities: CAN }
const identity = (direct: boolean): EnvironmentIdentity => ({ id: 'env_pc', name: 'PC de casa', name_set: true, public_key: null, direct })

let bridge: TestBridge
let restore: (() => void) | undefined

beforeEach(() => {
  resetEnvironmentsForTests()
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  useEnvironments.setState({ environments: [pc, server] })
  usePresenceStore.setState({ supported: true, loaded: true, enabled: true, engine: 'srv', sessionId: 'ses_presence' })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  restore?.()
  resetEnvironmentsForTests()
})

function mount() {
  return render(<I18nProvider lang="es"><PresenceDirect /></I18nProvider>)
}

describe('letting Rinari use this computer from the server (idea-presencia §7.2)', () => {
  it('is this computer’s switch: on, it also offers the computer through that server', async () => {
    vi.spyOn(engineApi, 'environmentGet').mockResolvedValue({ environment: identity(false) })
    const update = vi.spyOn(engineApi, 'environmentUpdate').mockImplementation(async (_engine, change) => ({ environment: identity(change.direct === true) }))
    mount()
    const toggle = await screen.findByTestId('presence-direct-toggle')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await userEvent.click(toggle)
    await waitFor(() => expect(update).toHaveBeenCalledWith('local', { direct: true }))
    await waitFor(() => expect(bridge.outsidePatches).toEqual([{ remote: 'srv' }]))
    expect(screen.getByTestId('presence-direct-toggle').getAttribute('aria-checked')).toBe('true')
    await userEvent.click(screen.getByTestId('presence-direct-toggle'))
    await waitFor(() => expect(update).toHaveBeenLastCalledWith('local', { direct: false }))
    expect(bridge.outsidePatches).toHaveLength(1)  // turning it off leaves the offer as it was
  })

  it('says what is missing when the computer is not offered through the server', async () => {
    vi.spyOn(engineApi, 'environmentGet').mockResolvedValue({ environment: identity(true) })
    mount()
    expect(await screen.findByTestId('presence-direct-outside')).toBeTruthy()
  })

  it('stays out without a server or with a Rinari that cannot do it', async () => {
    const get = vi.spyOn(engineApi, 'environmentGet').mockResolvedValue({ environment: identity(false) })
    useEnvironments.setState({ environments: [pc] })
    const { unmount } = mount()
    expect(screen.queryByTestId('presence-direct')).toBeNull()
    unmount()
    // Only a PC that a server offers: that is not a server of this computer.
    useEnvironments.setState({ environments: [pc, { ...server, engine: 'pc-2', via: 'srv-off' }] })
    const second = mount()
    expect(screen.queryByTestId('presence-direct')).toBeNull()
    second.unmount()
    useEnvironments.setState({ environments: [{ ...pc, capabilities: { presence_v1: true } }, server] })
    mount()
    expect(screen.queryByTestId('presence-direct')).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('is asked once she moved to a server, and a yes turns it on', async () => {
    vi.spyOn(engineApi, 'environmentGet').mockResolvedValue({ environment: identity(false) })
    const update = vi.spyOn(engineApi, 'environmentUpdate').mockResolvedValue({ environment: identity(true) })
    const t = (key: string, values?: Record<string, unknown>) => `${key}${values?.name ? `:${values.name}` : ''}`
    const ask = vi.fn().mockResolvedValue(true)
    await offerDirectUse(server, ask, t as never)
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'presence.direct.askTitle:Servidor', confirmLabel: 'presence.direct.allow' }))
    expect(update).toHaveBeenCalledWith('local', { direct: true })
    expect(bridge.outsidePatches).toEqual([{ remote: 'srv' }])
    // Already on, a move to this computer or an old Rinari: nothing is asked.
    ask.mockClear()
    vi.spyOn(engineApi, 'environmentGet').mockResolvedValue({ environment: identity(true) })
    await offerDirectUse(server, ask, t as never)
    await offerDirectUse(pc, ask, t as never)
    // Moving her to a PC another server offers is not living on a server.
    vi.spyOn(engineApi, 'environmentGet').mockResolvedValue({ environment: identity(false) })
    await offerDirectUse({ ...server, engine: 'pc-2', via: 'srv' }, ask, t as never)
    useEnvironments.setState({ environments: [{ ...pc, capabilities: {} }, server] })
    await offerDirectUse(server, ask, t as never)
    expect(ask).not.toHaveBeenCalled()
  })

  it('a no leaves everything as it was', async () => {
    vi.spyOn(engineApi, 'environmentGet').mockResolvedValue({ environment: identity(false) })
    const update = vi.spyOn(engineApi, 'environmentUpdate')
    await offerDirectUse(server, vi.fn().mockResolvedValue(false), ((key: string) => key) as never)
    expect(update).not.toHaveBeenCalled()
    expect(bridge.outsidePatches).toEqual([])
  })
})
