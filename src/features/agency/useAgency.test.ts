// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  agencyAgents: vi.fn(),
  agencyStatus: vi.fn(async () => null),
}))
const events = vi.hoisted(() => ({ emit: (_event: { event: string; engine?: string; payload: unknown }) => {} }))
vi.mock('../../services/engine', () => ({
  engineApi: api,
  onEngineEvent: vi.fn(async (listener: typeof events.emit) => {
    events.emit = listener
    return () => {}
  }),
}))

import { useAgency } from './useAgency'
import { useProfileStore } from '../profiles/profileStore'
import { useAgencyStore } from '../../stores/agency'
import { resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'

const writer = { id: 'w', name: 'Writer', session_id: 'ses_w' }

it('keeps the last good answer when a newer reload fails', async () => {
  let answer: (value: unknown) => void = () => {}
  api.agencyAgents
    .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    .mockImplementationOnce(async () => { throw new Error('reiniciando') })
  const { result } = renderHook(() => useAgency(true))
  await waitFor(() => expect(api.agencyAgents).toHaveBeenCalledTimes(1))
  await act(async () => { await result.current.reload() })
  await act(async () => { answer({ agents: [writer] }) })
  await waitFor(() => expect(result.current.agents).toEqual([writer]))
  expect(result.current.loaded).toBe(true)
})

it('keeps the answer that arrives once the active profile becomes known, and reloads on a switch', async () => {
  // Startup: the app does not know its profile yet when it asks.
  useProfileStore.setState({ activeId: null })
  let answer: (value: unknown) => void = () => {}
  api.agencyAgents.mockReset()
  api.agencyAgents
    .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    .mockImplementation(() => new Promise(() => {}))
  const { result } = renderHook(() => useAgency(true))
  await waitFor(() => expect(api.agencyAgents).toHaveBeenCalledTimes(1))
  // The profiles load (the owner's is «test»), then the Engine answers.
  act(() => { useProfileStore.setState({ activeId: 'test' }) })
  await act(async () => { answer({ agents: [writer] }) })
  await waitFor(() => expect(api.agencyAgents.mock.calls.length).toBeGreaterThanOrEqual(2))
  // The first answer is kept (it was for the Engine's active profile, «test»).
  await waitFor(() => expect(result.current.agents).toEqual([writer]))
})

it('the agents listed belong to one environment: what happens there reads them again there', async () => {
  api.agencyAgents.mockReset()
  api.agencyAgents.mockImplementation(async (_options: unknown, engine: string) => ({ agents: [{ ...writer, id: `w-${engine}`, session_id: `ses_${engine}` }] }))
  const { result } = renderHook(() => useAgency(true))
  await waitFor(() => expect(result.current).toMatchObject({ engine: 'local', agents: [{ id: 'w-local' }] }))
  expect(api.agencyStatus).toHaveBeenLastCalledWith('local')

  // The chat in use is now in a server: its Agency is the one shown, because
  // what the Agency's screens ask goes there.
  act(() => setContextEngine('srv'))
  await waitFor(() => expect(result.current).toMatchObject({ engine: 'srv', agents: [{ id: 'w-srv' }] }))
  const read = () => api.agencyAgents.mock.calls.length
  const before = read()
  act(() => events.emit({ event: 'agency.agent.changed', engine: 'srv', payload: {} }))
  await waitFor(() => expect(read()).toBe(before + 1))

  // One nobody is looking at is no news here.
  act(() => events.emit({ event: 'agency.agent.changed', engine: 'local', payload: {} }))
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(read()).toBe(before + 1)
  resetEnvironmentsForTests()
})

it('what happened on the environment just left does not bring its Agency back', async () => {
  const listOf = (engine: string) => ({ agents: [{ ...writer, id: `w-${engine}`, session_id: `ses_${engine}` }] })
  let answer: () => void = () => {}
  api.agencyAgents.mockReset()
  api.agencyAgents.mockImplementation((_options: unknown, engine: string) => new Promise((resolve) => {
    if (engine === 'srv') answer = () => resolve(listOf(engine))
    else resolve(listOf(engine))
  }))
  const { result } = renderHook(() => useAgency(true))
  await waitFor(() => expect(result.current).toMatchObject({ engine: 'local' }))

  // Just before opening a chat of a server, and while that server answers.
  act(() => events.emit({ event: 'agency.agent.changed', engine: 'local', payload: {} }))
  act(() => setContextEngine('srv'))
  act(() => events.emit({ event: 'agency.agent.changed', engine: 'local', payload: {} }))
  await new Promise((resolve) => setTimeout(resolve, 500))
  await act(async () => { answer() })
  await waitFor(() => expect(result.current).toMatchObject({ engine: 'srv', agents: [{ id: 'w-srv' }] }))
  expect(api.agencyAgents.mock.calls.map((call) => call[1])).toEqual(['local', 'srv'])
  resetEnvironmentsForTests()
})

it('a chat of this computer keeps its agent and its name while a server is listed', async () => {
  api.agencyAgents.mockReset()
  api.agencyAgents.mockImplementation(async (_options: unknown, engine: string) => ({ agents: [{ id: `w-${engine}`, name: engine, session_id: `ses_${engine}` }] }))
  const { result } = renderHook(() => useAgency(true))
  await waitFor(() => expect(result.current).toMatchObject({ engine: 'local' }))
  act(() => setContextEngine('srv'))
  await waitFor(() => expect(result.current).toMatchObject({ engine: 'srv' }))
  expect(useAgencyStore.getState()).toMatchObject({
    agentSessions: { ses_local: 'w-local', ses_srv: 'w-srv' },
    sessionLabels: { ses_local: 'local', ses_srv: 'srv' },
  })
  resetEnvironmentsForTests()
})

it('the list on screen is still read again when the environment in use cannot be', async () => {
  api.agencyAgents.mockReset()
  api.agencyAgents.mockImplementation(async (_options: unknown, engine: string) => {
    if (engine === 'srv') throw new Error('offline')
    return { agents: [writer] }
  })
  const { result } = renderHook(() => useAgency(true))
  await waitFor(() => expect(result.current).toMatchObject({ engine: 'local' }))
  // A chat of a server that is off (or has an older Rinari) is open.
  await act(async () => setContextEngine('srv'))
  const before = api.agencyAgents.mock.calls.length
  act(() => events.emit({ event: 'agency.agent.changed', engine: 'local', payload: {} }))
  await waitFor(() => expect(api.agencyAgents.mock.calls.length).toBe(before + 1))
  expect(api.agencyAgents).toHaveBeenLastCalledWith(undefined, 'local')
  resetEnvironmentsForTests()
})
