// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { resetEnvironmentsForTests } from '../../platform/environments'
import { engineApi } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { recoveredFrom, usePresenceStore } from '../../stores/presence'
import { holdWhileAway, usePresenceOutbox } from '../../stores/presenceOutbox'
import PresenceCopyKeeper, { PresenceRecover } from './PresenceCopyKeeper'
import PresenceMoveOffer from './PresenceMoveOffer'
import { COPY_EVERY_MS, copyIsDue, copySlot, presenceCopyOf, takePresenceCopy, type PresenceCopy } from './presenceCopy'

const CAN = { session_continue_v1: true, presence_v1: true }
const pc: EnvironmentView = { engine: 'local', name: 'PC de casa', machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: CAN }
const server: EnvironmentView = { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_SRV.1', server: 'https://srv.example.test', capabilities: CAN }
const down: EnvironmentView = { ...server, state: 'failed' }

let bridge: TestBridge
let restore: (() => void) | undefined

function exportSpy() {
  return vi.spyOn(engineApi, 'sessionExport').mockResolvedValue({
    check: {} as never,
    package: { export_id: 'exp_1', uri: 'artifact://ses_srv/exports/exp_1.zip', path: '/srv/exp_1.zip', size: 10, sha256: 'x' },
  })
}

function session(id: string, last = '2026-12-17T10:00:00Z') {
  return { id, title: 'Rinari', last_active_at: last }
}

beforeEach(() => {
  resetEnvironmentsForTests()
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  usePresenceOutbox.setState({ entries: [] })
  usePresenceStore.setState({ supported: true, loaded: true, enabled: true, away: false, duplicates: [], contested: null, engine: 'srv', sessionId: 'ses_srv', session: null })
  useEnvironments.setState({ environments: [pc, server] })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  restore?.()
  resetEnvironmentsForTests()
  localStorage.clear()
})

describe('a copy of her on this PC and recovering her here (vivir en el servidor, pieza 4)', () => {
  it('one slot per server, and a new copy only when she talked since', () => {
    expect(copySlot('env_SRV.1')).toBe('presence-env-srv-1')
    expect(copySlot('***')).toBe('presence-server')
    const copy: PresenceCopy = { engine: 'srv', environmentId: 'env', sessionId: 'ses', path: 'C:/kept/x.zip', size: 1, at: 1_000, lastActiveAt: 'a' }
    expect(copyIsDue(null, 'ses', 'a', 2_000, false)).toBe(true)
    expect(copyIsDue(copy, 'other', 'a', 2_000, false)).toBe(true)
    expect(copyIsDue(copy, 'ses', 'a', 2_000 + COPY_EVERY_MS, true)).toBe(false)
    expect(copyIsDue(copy, 'ses', 'b', 2_000, true)).toBe(true)
    expect(copyIsDue(copy, 'ses', 'b', 2_000, false)).toBe(false)
    expect(copyIsDue(copy, 'ses', 'b', 1_000 + COPY_EVERY_MS, false)).toBe(true)
  })

  it('takes the package from the server and keeps it out of the cache', async () => {
    const exported = exportSpy()
    const copy = await takePresenceCopy('srv', 'env_SRV.1', 'ses_srv', 'a')
    expect(exported).toHaveBeenCalledWith('ses_srv')
    expect(bridge.keptFiles['presence-env-srv-1']).toBe('artifact://ses_srv/exports/exp_1.zip')
    expect(copy).toMatchObject({ engine: 'srv', sessionId: 'ses_srv', path: 'C:/kept/presence-env-srv-1.zip', lastActiveAt: 'a' })
    expect(presenceCopyOf('srv')).toMatchObject({ path: 'C:/kept/presence-env-srv-1.zip' })
  })

  it('copies on connection, and not again while she has not talked', async () => {
    const exported = exportSpy()
    vi.spyOn(engineApi, 'presenceGet').mockResolvedValue({ presence: { enabled: true, session: session('ses_srv') } } as never)
    const view = render(<PresenceCopyKeeper />)
    await waitFor(() => expect(presenceCopyOf('srv')).not.toBeNull())
    expect(exported).toHaveBeenCalledTimes(1)
    view.unmount()
    // Reconnecting with nothing new does not copy again.
    render(<PresenceCopyKeeper />)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(exported).toHaveBeenCalledTimes(1)
  })

  it('never copies a Rinari that lives on this PC', async () => {
    const exported = exportSpy()
    usePresenceStore.setState({ engine: 'local', sessionId: 'ses_pc' })
    render(<PresenceCopyKeeper />)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(exported).not.toHaveBeenCalled()
  })

  it('with her server gone, brings her here from the copy, says from when, and sends what waited', async () => {
    exportSpy()
    await takePresenceCopy('srv', 'env_SRV.1', 'ses_srv', 'a')
    useEnvironments.setState({ environments: [pc, down] })
    usePresenceStore.setState({ away: true })
    holdWhileAway('ses_srv', 'hola', 0)
    const imported = vi.spyOn(engineApi, 'sessionImport').mockResolvedValue({ session: session('ses_here') } as never)
    const adopted = vi.spyOn(engineApi, 'presenceAdopt').mockResolvedValue({ presence: { enabled: true, session: session('ses_here') }, previous: null } as never)
    vi.spyOn(engineApi, 'presenceGet').mockImplementation(async (engine) => ({
      presence: engine === 'local' ? { enabled: true, session: session('ses_here') } : { enabled: false, session: null },
    }) as never)

    render(<I18nProvider lang="es"><PresenceRecover /></I18nProvider>)
    expect(screen.getByTestId('presence-recover').textContent).toContain('Rinari está en Servidor y no responde')
    await userEvent.click(screen.getByTestId('presence-recover-action'))
    expect(await screen.findByText('¿Recuperar a Rinari en esta PC?')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Recuperar' }))

    await waitFor(() => expect(adopted).toHaveBeenCalledWith('local', 'ses_here', 'es'))
    expect(imported).toHaveBeenCalledWith('local', 'C:/kept/presence-env-srv-1.zip')
    expect(recoveredFrom()).toMatchObject({ from: 'srv', environmentId: 'env_SRV.1' })
    await waitFor(() => expect(usePresenceStore.getState()).toMatchObject({ engine: 'local', away: false, sessionId: 'ses_here' }))
    expect(usePresenceOutbox.getState().entries).toMatchObject([{ sessionId: 'ses_here', engine: 'local', text: 'hola' }])
  })

  it('without a copy, or with her server answering, it offers nothing', () => {
    usePresenceStore.setState({ away: true })
    const view = render(<I18nProvider lang="es"><PresenceRecover /></I18nProvider>)
    expect(screen.queryByTestId('presence-recover')).toBeNull()
    view.unmount()
    localStorage.setItem('rinari.presence.copy.v1', JSON.stringify({ srv: { engine: 'srv', environmentId: 'e', sessionId: 'ses_srv', path: 'C:/kept/a.zip', size: 1, at: 1, lastActiveAt: null } }))
    usePresenceStore.setState({ away: false })
    render(<I18nProvider lang="es"><PresenceRecover /></I18nProvider>)
    expect(screen.queryByTestId('presence-recover')).toBeNull()
  })

  it('when that server comes back with its own, the owner chooses; closing does not choose', async () => {
    localStorage.setItem('rinari.presence.recovered.v1', JSON.stringify({ from: 'srv', environmentId: 'env_SRV.1', at: Date.UTC(2026, 11, 17, 9) }))
    vi.spyOn(engineApi, 'presenceGet').mockImplementation(async (engine) => ({
      presence: { enabled: true, session: session(`ses_${engine}`) },
    }) as never)
    await usePresenceStore.getState().load(['local', 'srv'])
    expect(usePresenceStore.getState()).toMatchObject({ engine: 'local', contested: 'srv', duplicates: [] })

    const release = vi.spyOn(engineApi, 'presenceRelease').mockResolvedValue({ presence: { enabled: false, session: null }, released: { id: 'x' } } as never)
    render(<I18nProvider lang="es"><PresenceMoveOffer /></I18nProvider>)
    expect(await screen.findByText('Servidor volvió con su Rinari')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    expect(screen.getByText('Servidor volvió con su Rinari')).toBeTruthy()
    expect(release).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'La de esta PC' }))
    await waitFor(() => expect(release).toHaveBeenCalledWith('srv', 'es'))
    expect(recoveredFrom()).toBeNull()
  })

  it('a server that comes back without her just ends the recovery', async () => {
    localStorage.setItem('rinari.presence.recovered.v1', JSON.stringify({ from: 'srv', environmentId: 'env_SRV.1', at: 1 }))
    vi.spyOn(engineApi, 'presenceGet').mockImplementation(async (engine) => ({
      presence: engine === 'local' ? { enabled: true, session: session('ses_local') } : { enabled: false, session: null },
    }) as never)
    await usePresenceStore.getState().load(['local', 'srv'])
    expect(usePresenceStore.getState()).toMatchObject({ engine: 'local', contested: null })
    expect(recoveredFrom()).toBeNull()
  })
})
