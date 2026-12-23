// @vitest-environment jsdom
// D-2: a chain that stopped is said with its team's name and kept in the bell,
// and opens in the environment that said it.
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ agencyTeam: vi.fn() }))
const events = vi.hoisted(() => ({ emit: (_event: { event: string; engine?: string; payload: unknown }) => {} }))
vi.mock('../../services/engine', () => ({
  engineApi: api,
  onEngineEvent: vi.fn(async (listener: typeof events.emit) => {
    events.emit = listener
    return () => {}
  }),
}))
vi.mock('sonner', () => ({ toast: { warning: vi.fn() } }))

import { toast } from 'sonner'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { useChainStopNotices } from './useChainStopNotices'

beforeEach(() => useNotificationCenter.setState({ items: [] }))

it('is asked and opened where its team lives', async () => {
  api.agencyTeam.mockImplementation(async (id: string, engine: string) => {
    if (engine !== 'srv') throw new Error('unknown team')
    return { team: { id, name: 'Ventas', rinari_profile_id: 'work' } }
  })
  const open = vi.fn()
  renderHook(() => useChainStopNotices('es', open))
  const stopped = { event: 'agency.chain.stopped', engine: 'srv', payload: { team_id: 'team_1', chain_id: 'chain_1', reason: 'no_chief' } }
  await act(async () => { events.emit(stopped) })
  await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1))
  const [title, options] = vi.mocked(toast.warning).mock.calls[0]
  expect(title).toBe('Se detuvo una cadena en Ventas')
  const target = { kind: 'agency-office', teamId: 'team_1', engine: 'srv' }
  expect(useNotificationCenter.getState().items[0]).toMatchObject({ id: 'chain:chain_1', profileId: 'work', target })
  act(() => (options as unknown as { action: { onClick(): void } }).action.onClick())
  expect(open).toHaveBeenCalledWith(target)
})
