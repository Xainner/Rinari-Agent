// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createTestBridge } from '../../platform/testBridge'
import { setPlatformForTests } from '../../platform'
import { I18nProvider } from '../../i18n'
import ProviderAuthPanel from './ProviderAuthPanel'

let restore: (() => void) | undefined
afterEach(() => { cleanup(); restore?.(); vi.useRealTimers() })
const disconnected = { provider_id: 'account', operation_id: null, status: 'disconnected', authorization_url: null, user_code: null, expires_at: null, detail: '' }

it('opens login outside the renderer, polls and refreshes the catalog on connection', async () => {
  vi.useFakeTimers()
  const bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  let gets = 0
  bridge.mockCommand('provider_auth_get', () => (++gets === 1 ? disconnected : { ...disconnected, status: 'connected', operation_id: 'op' }))
  bridge.mockCommand('provider_auth_start', () => ({ ...disconnected, status: 'waiting', operation_id: 'op', authorization_url: 'https://auth.openai.com/oauth/authorize?state=synthetic' }))
  const changed = vi.fn()
  render(<I18nProvider lang="en"><ProviderAuthPanel providerAlias="account" onConnected={changed} /></I18nProvider>)
  await act(async () => { await Promise.resolve() })
  await act(async () => { fireEvent.click(screen.getByText('Connect account')) })
  expect(bridge.openedUrls).toEqual(['https://auth.openai.com/oauth/authorize?state=synthetic'])
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(changed).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('status').textContent).toBe('Account connected')
})

it('cancels a pending device operation and removes its public code', async () => {
  const bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  bridge.mockCommand('provider_auth_get', () => disconnected)
  bridge.mockCommand('provider_auth_start', () => ({ ...disconnected, status: 'waiting', operation_id: 'op', user_code: 'PUBLIC-CODE' }))
  bridge.mockCommand('provider_auth_cancel', () => ({ ...disconnected, status: 'cancelled' }))
  render(<I18nProvider lang="en"><ProviderAuthPanel providerAlias="account" onConnected={() => {}} /></I18nProvider>)
  await screen.findByText('Disconnected')
  fireEvent.click(screen.getByText('Use device code'))
  await screen.findByText('PUBLIC-CODE')
  fireEvent.click(screen.getByText('Cancel'))
  await screen.findByText('Authorization cancelled')
  expect(screen.queryByText('PUBLIC-CODE')).toBeNull()
})

it('on another environment it signs in with a device code only', async () => {
  const { setContextEngine } = await import('../../platform/environments')
  const bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  bridge.mockCommand('provider_auth_get', () => disconnected)
  setContextEngine('srv')
  try {
    render(<I18nProvider lang="en"><ProviderAuthPanel providerAlias="account" onConnected={() => {}} /></I18nProvider>)
    await screen.findByText('Disconnected')
    // Its browser sign-in would return to that computer's localhost, not this one.
    expect(screen.queryByText('Connect account')).toBeNull()
    expect(screen.getByText('Use device code')).toBeTruthy()
    expect(screen.getByTestId('provider-remote-login').textContent).toContain('sign in with a code')
  } finally {
    setContextEngine('local')
  }
})

it('on another environment that can relay, the browser here signs in there', async () => {
  vi.useFakeTimers()
  const { setContextEngine } = await import('../../platform/environments')
  const { useEnvironments } = await import('../../stores/environments')
  const bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  const command = vi.spyOn(bridge, 'command')
  let gets = 0
  bridge.mockCommand('provider_auth_get', () => (++gets === 1 ? disconnected : { ...disconnected, status: 'connected', operation_id: 'relay-1' }))
  useEnvironments.setState({ environments: [{ engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', capabilities: { provider_auth_relay_v1: true } }] })
  setContextEngine('srv')
  const changed = vi.fn()
  try {
    render(<I18nProvider lang="en"><ProviderAuthPanel providerAlias="account" onConnected={changed} /></I18nProvider>)
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByTestId('provider-remote-login')).toBeNull()
    // The context moving on does not split the sign-in between two Engines.
    setContextEngine('local')
    await act(async () => { fireEvent.click(screen.getByText('Connect account')) })
    expect(bridge.signInRelays).toEqual([{ engine: 'srv', name: 'account', kind: 'provider' }])
    // The app's relay opened the browser; the panel does not open it twice.
    expect(bridge.openedUrls).toEqual([])
    expect(screen.getByRole('status').textContent).toBe('Waiting for authorization')
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(command.mock.calls.filter((call) => call[0] === 'provider_auth_get').map((call) => (call[2] as { engine?: string } | undefined)?.engine)).toEqual(['srv', 'srv'])
  } finally {
    setContextEngine('local')
    useEnvironments.setState({ environments: [] })
  }
})

it('cancelling a relayed sign-in stops listening here and cancels it there', async () => {
  const { setContextEngine } = await import('../../platform/environments')
  const { useEnvironments } = await import('../../stores/environments')
  const bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  bridge.mockCommand('provider_auth_get', () => disconnected)
  bridge.mockCommand('provider_auth_cancel', () => ({ ...disconnected, status: 'cancelled' }))
  useEnvironments.setState({ environments: [{ engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', capabilities: { provider_auth_relay_v1: true } }] })
  setContextEngine('srv')
  try {
    render(<I18nProvider lang="en"><ProviderAuthPanel providerAlias="account" onConnected={() => {}} /></I18nProvider>)
    await screen.findByText('Disconnected')
    fireEvent.click(screen.getByText('Connect account'))
    await screen.findByText('Waiting for authorization')
    fireEvent.click(screen.getByText('Cancel'))
    await screen.findByText('Authorization cancelled')
    expect(bridge.signInRelayCancels).toEqual([{ engine: 'srv', name: 'account', kind: 'provider' }])
  } finally {
    setContextEngine('local')
    useEnvironments.setState({ environments: [] })
  }
})
