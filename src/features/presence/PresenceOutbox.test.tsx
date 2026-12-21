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
import { holdWhileAway, outboxMessage, usePresenceOutbox } from '../../stores/presenceOutbox'

const commands = vi.hoisted(() => ({ sendTo: vi.fn() }))
const data = vi.hoisted(() => ({ busySessionIds: new Set<string>() }))
vi.mock('../engine/EngineContext', () => ({
  useEngineCommands: () => commands,
  useEngineData: () => data,
}))

import PresenceOutboxSender, { PresenceAwayNotice, outboxRetryDelay } from './PresenceOutbox'

const CAN = { session_continue_v1: true, presence_v1: true }
const pc: EnvironmentView = { engine: 'local', name: 'PC de casa', machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: CAN }
const server: EnvironmentView = { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', server: 'https://srv.example.test', capabilities: CAN }
const down: EnvironmentView = { ...server, state: 'restarting' }
const session = { id: 'ses_srv', title: 'Rinari' }

let restore: (() => void) | undefined

beforeEach(() => {
  resetEnvironmentsForTests()
  restore = setPlatformForTests(createTestBridge())
  usePresenceOutbox.setState({ entries: [] })
  usePresenceStore.setState({ supported: true, loaded: false, enabled: false, away: false, duplicates: [], engine: 'local', sessionId: null, session: null })
  commands.sendTo.mockReset()
  commands.sendTo.mockResolvedValue(true)
  data.busySessionIds = new Set()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  restore?.()
  resetEnvironmentsForTests()
  localStorage.clear()
})

/** She lives on the server: the Engines answer as if she were there. */
function livesOnServer() {
  return vi.spyOn(engineApi, 'presenceGet').mockImplementation(async (engine) => ({
    presence: engine === 'srv' ? { enabled: true, session } : { enabled: false, session: null },
  }) as never)
}

describe('never two at once, and a queue while her server is away (vivir en el servidor, pieza 3)', () => {
  it('when her server stops answering she stays its own, and nothing turns on here', async () => {
    livesOnServer()
    useEnvironments.setState({ environments: [pc, server] })
    await usePresenceStore.getState().load(['local', 'srv'])
    expect(usePresenceStore.getState()).toMatchObject({ engine: 'srv', enabled: true, away: false, sessionId: 'ses_srv' })
    useEnvironments.setState({ environments: [pc, down] })
    await usePresenceStore.getState().load(['local'])
    expect(usePresenceStore.getState()).toMatchObject({ engine: 'srv', enabled: true, away: true, sessionId: 'ses_srv' })
    // A forgotten server is not waited for.
    useEnvironments.setState({ environments: [pc] })
    await usePresenceStore.getState().load(['local'])
    expect(usePresenceStore.getState()).toMatchObject({ engine: 'local', enabled: false, away: false })
  })

  it('on in two places, the server one wins and the other is marked to let go', async () => {
    vi.spyOn(engineApi, 'presenceGet').mockImplementation(async (engine) => ({
      presence: { enabled: true, session: { id: `ses_${engine}`, title: 'Rinari' } },
    }) as never)
    useEnvironments.setState({ environments: [pc, server] })
    await usePresenceStore.getState().load(['local', 'srv'])
    expect(usePresenceStore.getState()).toMatchObject({ engine: 'srv', sessionId: 'ses_srv', duplicates: ['local'] })
  })

  it('holds what is written while away, refuses files, and sends it all on reconnect', async () => {
    livesOnServer()
    useEnvironments.setState({ environments: [pc, server] })
    await usePresenceStore.getState().load(['local', 'srv'])
    expect(holdWhileAway('ses_srv', 'hola', 0)).toBeNull()
    useEnvironments.setState({ environments: [pc, down] })
    await usePresenceStore.getState().load(['local'])
    expect(holdWhileAway('other', 'hola', 0)).toBeNull()
    expect(holdWhileAway('ses_srv', 'con archivo', 1)).toBe('refused')
    expect(holdWhileAway('ses_srv', '¿sigues ahí?', 0)).toBe('held')
    expect(holdWhileAway('ses_srv', 'revisa el correo', 0)).toBe('held')

    render(<I18nProvider lang="es"><PresenceAwayNotice /><PresenceOutboxSender /></I18nProvider>)
    expect(screen.getByTestId('presence-away').textContent).toContain('Rinari está en Servidor y no responde')
    expect(screen.getByTestId('presence-away').textContent).toContain('En espera: 2.')
    expect(commands.sendTo).not.toHaveBeenCalled()

    useEnvironments.setState({ environments: [pc, server] })
    await usePresenceStore.getState().load(['local', 'srv'])
    await waitFor(() => expect(commands.sendTo).toHaveBeenCalledWith('ses_srv', '¿sigues ahí?\n\nrevisa el correo'))
    await waitFor(() => expect(usePresenceOutbox.getState().entries).toEqual([]))
    await waitFor(() => expect(screen.queryByTestId('presence-away')).toBeNull())
    expect(commands.sendTo).toHaveBeenCalledTimes(1)
  })

  it('a queue that could not go out stays visible once she is back', async () => {
    useEnvironments.setState({ environments: [pc, server] })
    usePresenceStore.setState({ loaded: true, enabled: true, away: true, engine: 'srv', sessionId: 'ses_srv' })
    holdWhileAway('ses_srv', 'uno', 0)
    usePresenceStore.setState({ away: false })
    commands.sendTo.mockResolvedValue(false)
    render(<I18nProvider lang="es"><PresenceAwayNotice /><PresenceOutboxSender /></I18nProvider>)
    await waitFor(() => expect(commands.sendTo).toHaveBeenCalled())
    expect(screen.getByTestId('presence-away').textContent).toContain('aún no salieron: 1')
    await userEvent.click(screen.getByTestId('presence-away-discard'))
    expect(screen.queryByTestId('presence-away')).toBeNull()
  })

  it('a queue that could not go out tries again on its own, waiting longer each time, until it goes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      useEnvironments.setState({ environments: [pc, server] })
      usePresenceStore.setState({ loaded: true, enabled: true, away: true, engine: 'srv', sessionId: 'ses_srv' })
      holdWhileAway('ses_srv', 'uno', 0)
      usePresenceStore.setState({ away: false })
      commands.sendTo.mockResolvedValue(false)
      render(<I18nProvider lang="es"><PresenceOutboxSender /></I18nProvider>)
      await vi.waitFor(() => expect(commands.sendTo).toHaveBeenCalledTimes(1))
      await vi.advanceTimersByTimeAsync(4_000)
      expect(commands.sendTo).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1_500)
      await vi.waitFor(() => expect(commands.sendTo).toHaveBeenCalledTimes(2))
      // The second wait is longer.
      await vi.advanceTimersByTimeAsync(9_000)
      expect(commands.sendTo).toHaveBeenCalledTimes(2)
      commands.sendTo.mockResolvedValue(true)
      await vi.advanceTimersByTimeAsync(1_500)
      await vi.waitFor(() => expect(commands.sendTo).toHaveBeenCalledTimes(3))
      await vi.waitFor(() => expect(usePresenceOutbox.getState().entries).toEqual([]))
      // Gone: nothing else is tried.
      await vi.advanceTimersByTimeAsync(120_000)
      expect(commands.sendTo).toHaveBeenCalledTimes(3)
      expect([1, 2, 3, 4, 5, 6, 9].map(outboxRetryDelay)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a queue the owner discards while it waits to try again is not tried again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      useEnvironments.setState({ environments: [pc, server] })
      usePresenceStore.setState({ loaded: true, enabled: true, away: true, engine: 'srv', sessionId: 'ses_srv' })
      holdWhileAway('ses_srv', 'uno', 0)
      usePresenceStore.setState({ away: false })
      commands.sendTo.mockResolvedValue(false)
      render(<I18nProvider lang="es"><PresenceOutboxSender /></I18nProvider>)
      await vi.waitFor(() => expect(commands.sendTo).toHaveBeenCalledTimes(1))
      usePresenceOutbox.getState().clear('ses_srv')
      await vi.advanceTimersByTimeAsync(120_000)
      expect(commands.sendTo).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for her turn to end before sending, and the queue can be discarded', async () => {
    livesOnServer()
    useEnvironments.setState({ environments: [pc, down] })
    usePresenceStore.setState({ loaded: true, enabled: true, away: true, engine: 'srv', sessionId: 'ses_srv' })
    holdWhileAway('ses_srv', 'uno', 0)
    holdWhileAway('ses_srv', 'dos', 0)
    expect(outboxMessage(usePresenceOutbox.getState().entries)).toBe('uno\n\ndos')
    render(<I18nProvider lang="es"><PresenceAwayNotice /></I18nProvider>)
    await userEvent.click(screen.getByTestId('presence-away-discard'))
    expect(usePresenceOutbox.getState().entries).toEqual([])
    cleanup()

    holdWhileAway('ses_srv', 'tres', 0)
    data.busySessionIds = new Set(['ses_srv'])
    useEnvironments.setState({ environments: [pc, server] })
    usePresenceStore.setState({ away: false })
    const view = render(<I18nProvider lang="es"><PresenceOutboxSender /></I18nProvider>)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(commands.sendTo).not.toHaveBeenCalled()
    data.busySessionIds = new Set()
    view.rerender(<I18nProvider lang="es"><PresenceOutboxSender /></I18nProvider>)
    await waitFor(() => expect(commands.sendTo).toHaveBeenCalledWith('ses_srv', 'tres'))
  })
})
