// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { engineApi, type McpServer } from '../../services/engine'
import { connectorCapabilities } from './connectorModel'
import { useEnvironments } from '../../stores/environments'
import { connectorsOf, resetConnectorEvents, useConnectorEvents } from './connectorStore'
import { useConnectors } from './useConnectors'

afterEach(() => { cleanup(); vi.restoreAllMocks(); resetConnectorEvents(); useEnvironments.setState({ settingsEngine: null }) })

const server = (name: string): McpServer => ({ name, transport: 'stdio', command: 'npx x', url: '', scope: 'global', enabled: true, connected: false, updated_at: null })

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

it('runs one more load when a reload is asked while another is in flight, and the caller waits for it', async () => {
  const first = deferred<{ servers: McpServer[] }>()
  const list = vi.spyOn(engineApi, 'mcpList')
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue({ servers: [server('fresh')] })
  const caps = connectorCapabilities({})
  const { result } = renderHook(() => useConnectors(caps))
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1))

  // A Remove/Toggle ends and asks for the list while the first load is still out.
  let settled = false
  let again!: Promise<void>
  act(() => { again = result.current.reload().then(() => { settled = true }) })
  const twice = result.current.reload()
  await act(async () => { first.resolve({ servers: [server('stale')] }); await again; await twice })
  expect(settled).toBe(true)
  expect(list).toHaveBeenCalledTimes(2)
  expect(result.current.items.map((item) => item.server.name)).toEqual(['fresh'])
})

it('reloads with the capabilities that arrive during a load', async () => {
  const first = deferred<{ servers: McpServer[] }>()
  vi.spyOn(engineApi, 'mcpList').mockImplementationOnce(() => first.promise).mockResolvedValue({ servers: [server('a')] })
  const catalog = vi.spyOn(engineApi, 'mcpCatalogList').mockResolvedValue({ version: 1, entries: [] })
  const { rerender } = renderHook(({ caps }) => useConnectors(caps), { initialProps: { caps: connectorCapabilities({}) } })
  rerender({ caps: connectorCapabilities({ mcp_catalog_v1: true }) })
  await act(async () => { first.resolve({ servers: [] }) })
  await waitFor(() => expect(catalog).toHaveBeenCalledTimes(1))
})

it('drops the live status of servers the list no longer has', async () => {
  useConnectorEvents.getState().apply({ type: 'event', event: 'mcp.status.changed', payload: { name: 'removed', status: 'connected' } })
  vi.spyOn(engineApi, 'mcpList').mockResolvedValue({ servers: [server('kept')] })
  renderHook(() => useConnectors(connectorCapabilities({})))
  await waitFor(() => expect(connectorsOf(useConnectorEvents.getState(), 'local').live.removed).toBeUndefined())
})

it('shows the state of the environment whose list it reads, not of another with the same name', async () => {
  const list = vi.spyOn(engineApi, 'mcpList').mockResolvedValue({ servers: [server('notion')] })
  const heard = (engine: string, status: string) => useConnectorEvents.getState().apply({ type: 'event', event: 'mcp.status.changed', engine, payload: { name: 'notion', status } })
  const { result } = renderHook(() => useConnectors(connectorCapabilities({})))
  await waitFor(() => expect(result.current.items).toHaveLength(1))
  act(() => { heard('local', 'connected') })
  act(() => { heard('srv', 'error') })
  expect(result.current.items[0]).toMatchObject({ engine: 'local', state: 'connected' })
  expect(list).toHaveBeenCalledWith('local')

  // Settings of the other one: its list and its state.
  act(() => useEnvironments.setState({ settingsEngine: 'srv' }))
  await waitFor(() => expect(list).toHaveBeenLastCalledWith('srv'))
  expect(result.current.items[0]).toMatchObject({ engine: 'srv', state: 'error' })
})
