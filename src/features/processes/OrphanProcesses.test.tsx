// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { installMockPlatform } from '../../test/mockPlatform'
import { I18nProvider } from '../../i18n'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import OrphanProcesses from './OrphanProcesses'
import StopAllButton from './StopAllButton'
import type { ProcessPresentation } from './processesModel'

const { invoke, bridge } = installMockPlatform()
afterEach(() => {
  cleanup()
  vi.mocked(invoke).mockReset()
  resetEnvironmentsForTests()
})

const orphan = (id: string, session_id: string, extra: Record<string, unknown> = {}) => ({
  id, session_id, handle: 'proc_001', pid: 4242, command: 'python -m http.server 8099', cwd: 'C:/app', name: null, port: 8099, ...extra,
})

it('lists what an earlier Engine left running and stops it (#90)', async () => {
  let alive = [orphan('o1', 's1'), orphan('o2', 's2', { name: 'vite', port: 5173 })]
  vi.mocked(invoke).mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === 'process_orphans_list') return { orphans: alive }
    if (command === 'process_orphan_stop') {
      alive = alive.filter((item) => item.id !== args?.id)
      return { stopped: true }
    }
    throw new Error(`Unexpected ${command}`)
  })
  render(<I18nProvider lang="es"><OrphanProcesses sessionId="s1" /></I18nProvider>)
  expect(await screen.findByText('Huérfanos · 2')).toBeTruthy()
  expect(screen.getByText(':5173')).toBeTruthy()
  expect(screen.getByText('otra conversación')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Detener vite' }))
  await waitFor(() => expect(screen.getByText('Huérfanos · 1')).toBeTruthy())
  expect(invoke).toHaveBeenCalledWith('process_orphan_stop', { id: 'o2' })
  cleanup()
  // En el dock, solo los de la conversación.
  alive = [orphan('o3', 's2')]
  render(<I18nProvider lang="es"><OrphanProcesses sessionId="s1" onlySession /></I18nProvider>)
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('process_orphans_list', {}))
  expect(screen.queryByTestId('orphan-processes')).toBeNull()
})

it('the ones of a server are asked for and stopped there, and asked again when it is back', async () => {
  const server = (state: EnvironmentView['state']): EnvironmentView => ({ engine: 'srv_1', name: 'Taller', machineName: null, kind: 'remote', state, environmentId: null, capabilities: {} })
  const before = useEnvironments.getState().environments
  rememberSessionEngine('s1', 'srv_1')
  useEnvironments.setState({ environments: [server('degraded')] })
  vi.mocked(invoke).mockImplementation(async (command: string) => (command === 'process_orphans_list' ? { orphans: [orphan('o1', 's1')] } : { stopped: true }))
  const command = vi.spyOn(bridge, 'command')
  const where = (name: string) => command.mock.calls.filter(([called]) => called === name).map(([, , options]) => options?.engine)
  render(<I18nProvider lang="es"><OrphanProcesses sessionId="s1" onlySession /></I18nProvider>)
  // Nobody to ask yet.
  expect(command).not.toHaveBeenCalled()
  act(() => useEnvironments.setState({ environments: [server('ready')] }))
  fireEvent.click(await screen.findByRole('button', { name: /Detener/ }))
  await waitFor(() => expect(where('process_orphans_list')).toEqual(['srv_1', 'srv_1']))
  expect(where('process_orphan_stop')).toEqual(['srv_1'])
  command.mockRestore()
  act(() => useEnvironments.setState({ environments: before }))
})

it('«Stop all» asks for a second click and stops only what Rinari runs', () => {
  const item = (id: string, kind: string, running = true) => ({ resource: { id, kind, command: id, cwd: '', running, can_stop: running } }) as unknown as ProcessPresentation
  const stop = vi.fn()
  render(<I18nProvider lang="es"><StopAllButton items={[item('a', 'process'), item('b', 'preview'), item('c', 'pty'), item('d', 'process', false)]} stop={stop} /></I18nProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Detener todos' }))
  expect(stop).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '¿Detener los 2?' }))
  expect(stop.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
})
