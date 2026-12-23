// @vitest-environment jsdom
// «Hay que reconectar» sin pantalla (conectores C8): un aviso del sistema y
// del centro al pasar a reauth_required, una vez por caída, y fuera de la
// campana cuando ya no hay nada que reconectar.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { useEnvironments } from '../../stores/environments'
import { NOTIFICATION_CENTER_KEY, reloadNotificationCenterForTests, resetNotificationCenterForTests, useNotificationCenter } from '../../stores/notificationCenter'

type ConnectorEvent = { event: string; engine?: string; payload: unknown }
let listener: ((event: ConnectorEvent) => void) | null = null
const sendSystemNotification = vi.fn(async (_notification: unknown) => true)
const mcpList = vi.fn(async (_engine?: string): Promise<{ servers: Array<{ name: string; status?: string }> }> => ({ servers: [] }))
vi.mock('../../services/engine', () => ({
  onEngineEvent: vi.fn(async (callback: (event: ConnectorEvent) => void) => {
    listener = callback
    return () => { listener = null }
  }),
  engineApi: { mcpList: (engine?: string) => mcpList(engine) },
}))
vi.mock('../../services/notifications', () => ({
  sendSystemNotification: (notification: unknown) => sendSystemNotification(notification),
}))

import ReconnectNotifier from './ReconnectNotifier'

const status = (name: string, value: string, engine?: string) => act(() => listener!({ event: 'mcp.status.changed', engine, payload: { name, status: value } }))
const bell = () => useNotificationCenter.getState().items.map((item) => item.id).sort()
const environments = (states: Record<string, string>) => useEnvironments.setState({
  environments: Object.entries(states).map(([engine, state]) => ({
    engine, name: null, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state, environmentId: null, capabilities: {},
  }) as never),
})
async function open() {
  render(<I18nProvider lang="es"><ReconnectNotifier /></I18nProvider>)
  await vi.waitFor(() => expect(listener).not.toBeNull())
}

beforeEach(() => {
  sendSystemNotification.mockClear()
  mcpList.mockReset()
  resetNotificationCenterForTests()
  environments({ local: 'ready' })
})
afterEach(() => cleanup())

it('tells once when a connector needs to sign in again, also with the app in the tray', async () => {
  await open()
  status('gmail', 'connected')
  expect(sendSystemNotification).not.toHaveBeenCalled()
  status('gmail', 'reauth_required')
  status('gmail', 'reauth_required')
  // Another attempt that asks for the same sign-in is not another fall.
  status('gmail', 'connecting')
  status('gmail', 'reauth_required')
  expect(sendSystemNotification).toHaveBeenCalledTimes(1)
  const target = { kind: 'connector', name: 'gmail', engine: 'local' }
  // The system's one opens the same as its row in the bell.
  expect(sendSystemNotification).toHaveBeenCalledWith(expect.objectContaining({ title: 'Hay que reconectar gmail', needsYou: true, target }))
  expect(useNotificationCenter.getState().items).toEqual([expect.objectContaining({ id: 'reauth:gmail', tone: 'warning', target })])
  status('gmail', 'connected')
  status('gmail', 'reauth_required')
  expect(sendSystemNotification).toHaveBeenCalledTimes(2)
  expect(bell()).toEqual(['reauth:gmail'])
})

it.each(['connected', 'disabled', 'idle'])('with nothing left to reconnect (%s) the notice leaves the bell', async (settled) => {
  await open()
  status('gmail', 'reauth_required')
  status('drive', 'reauth_required')
  status('gmail', settled)
  expect(bell()).toEqual(['reauth:drive'])
})

it('an attempt under way, or another error, does not say it was solved', async () => {
  await open()
  status('gmail', 'reauth_required')
  status('gmail', 'connecting')
  status('gmail', 'error')
  expect(bell()).toEqual(['reauth:gmail'])
})

it('the connector of the same name in another environment is another one', async () => {
  await open()
  status('gmail', 'reauth_required')
  status('gmail', 'reauth_required', 'srv')
  expect(sendSystemNotification).toHaveBeenCalledTimes(2)
  expect(bell()).toEqual(['reauth:gmail', 'reauth:srv:gmail'])
  // Each one opens the connector it talks about.
  const targets = [{ kind: 'connector', name: 'gmail', engine: 'srv' }, { kind: 'connector', name: 'gmail', engine: 'local' }]
  expect(useNotificationCenter.getState().items.map((item) => item.target)).toEqual(targets)
  expect(sendSystemNotification.mock.calls.map(([notice]) => (notice as { target?: unknown }).target)).toEqual([...targets].reverse())
  status('gmail', 'connected', 'srv')
  expect(bell()).toEqual(['reauth:gmail'])
})

it('what an earlier window left is asked for when its environment connects, and leaves if it was solved since', async () => {
  const saved = (id: string, name: string) => ({ id, module: 'system', title: `Hay que reconectar ${name}`, at: 1, read: false, target: { kind: 'connector', name } })
  window.localStorage.setItem(NOTIFICATION_CENTER_KEY, JSON.stringify([
    saved('reauth:gmail', 'gmail'), saved('reauth:drive', 'drive'), saved('reauth:slack', 'slack'), saved('reauth:gone', 'gone'), saved('reauth:srv:gmail', 'gmail'),
  ]))
  reloadNotificationCenterForTests()
  mcpList.mockImplementation(async (engine) => ({
    servers: engine === 'srv'
      ? [{ name: 'gmail', status: 'connected' }]
      // An Engine that does not say the state of one: nobody knows.
      : [{ name: 'gmail', status: 'connected' }, { name: 'drive', status: 'reauth_required' }, { name: 'slack' }],
  }))
  environments({ local: 'ready', srv: 'stopped' })
  await open()
  await vi.waitFor(() => expect(bell()).toEqual(['reauth:drive', 'reauth:slack', 'reauth:srv:gmail']))
  expect(mcpList.mock.calls).toEqual([['local']])
  // The server answers for its own when it connects.
  act(() => environments({ local: 'ready', srv: 'ready' }))
  await vi.waitFor(() => expect(bell()).toEqual(['reauth:drive', 'reauth:slack']))
  expect(sendSystemNotification).not.toHaveBeenCalled()
})

it('with nothing of the kind in the bell nobody is asked', async () => {
  await open()
  expect(mcpList).not.toHaveBeenCalled()
})
