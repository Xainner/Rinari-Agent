// @vitest-environment jsdom
// A click on a system notice opens what it talks about, also when the click is
// what started Rinari.
import { installMockPlatform } from '../../test/mockPlatform'
const { bridge } = installMockPlatform()
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { warning: vi.fn() } }))

import { toast } from 'sonner'
import { I18nProvider } from '../../i18n'
import type { NotificationTarget } from '../../platform'
import { useUIStore } from '../../stores/ui'
import NoticeRouter, { LISTEN_ANYWAY_MS } from './NoticeRouter'

const onOpen = vi.fn()
const onOpenReplies = vi.fn()
const router = (ready: boolean) => (
  <I18nProvider lang="es">
    <NoticeRouter ready={ready} onOpen={onOpen} onOpenReplies={onOpenReplies} />
    <span>app</span>
  </I18nProvider>
)
const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve() })
const click = (target: NotificationTarget) => act(() => bridge.activateNotification(target))
const bellRequests = () => useUIStore.getState().bellRequest

beforeEach(() => {
  bridge.noticesListening = null
  onOpen.mockClear()
  onOpenReplies.mockClear()
  vi.mocked(toast.warning).mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('opens the task, the connector, the conversation or the replies it names, in its environment', async () => {
  render(router(true))
  await settle()
  const before = bellRequests()
  click({ kind: 'schedules', taskId: 'sch_1', engine: 'srv' })
  click({ kind: 'connector', name: 'gmail', engine: 'srv' })
  click({ kind: 'session', sessionId: 'ses_1', engine: 'srv' })
  // From the window before this one: who sent it no longer knows.
  click({ sessionId: 'ses_2', engine: 'srv', earlier: true })
  expect(onOpen.mock.calls.map(([target]) => target)).toEqual([
    { kind: 'schedules', taskId: 'sch_1', engine: 'srv' },
    { kind: 'connector', name: 'gmail', engine: 'srv' },
    { kind: 'session', sessionId: 'ses_1', engine: 'srv' },
    { kind: 'session', sessionId: 'ses_2', engine: 'srv' },
  ])
  click({ kind: 'replies', engine: 'srv' })
  expect(onOpenReplies).toHaveBeenCalledTimes(1)
  expect(bellRequests()).toBe(before)
})

it('one about several things opens the bell; a conversation’s turn and a proposal are answered by their senders', async () => {
  render(router(true))
  await settle()
  const before = bellRequests()
  click({ kind: 'bell' })
  expect(bellRequests()).toBe(before + 1)
  // One whose name did not survive: the bell has what it said.
  click({ kind: 'connector', earlier: true })
  expect(bellRequests()).toBe(before + 2)
  click({ sessionId: 'ses_1', turnId: 'turn_1' })
  click({ proposalId: 'rep_1' })
  expect(bellRequests()).toBe(before + 2)
  expect(onOpen).not.toHaveBeenCalled()
})

it('the host keeps the clicks until what they name is known here, and only once is it told', async () => {
  const view = render(router(false))
  await settle()
  expect(bridge.noticesListening).toBeNull()
  view.rerender(router(true))
  await settle()
  expect(bridge.noticesListening).toBe(true)
  // A connection lost later does not take it back: what is opened then says what happens.
  bridge.noticesListening = null
  view.rerender(router(false))
  view.rerender(router(true))
  await settle()
  expect(bridge.noticesListening).toBeNull()
})

it('a click does not wait for ever for Rinari to start', async () => {
  vi.useFakeTimers()
  render(router(false))
  await settle()
  await act(async () => { vi.advanceTimersByTime(LISTEN_ANYWAY_MS - 1) })
  expect(bridge.noticesListening).toBeNull()
  await act(async () => { vi.advanceTimersByTime(1) })
  await settle()
  expect(bridge.noticesListening).toBe(true)
  expect(screen.getByText('app')).toBeTruthy()
})

it('what was written in a notice nobody remembers is given back, not lost in silence', async () => {
  render(router(true))
  await settle()
  const before = bellRequests()
  act(() => bridge.replyNotification({ target: { kind: 'bell', earlier: true }, text: 'Voy tarde' }))
  expect(toast.warning).toHaveBeenCalledWith('Tu respuesta no se envió', expect.objectContaining({ description: 'Voy tarde' }))
  expect(bellRequests()).toBe(before + 1)
  // Those of a conversation or of a proposal go where they are answered.
  act(() => bridge.replyNotification({ target: { sessionId: 'ses_1' }, text: 'Sí' }))
  act(() => bridge.replyNotification({ target: { proposalId: 'rep_1' }, text: 'Sí' }))
  expect(toast.warning).toHaveBeenCalledTimes(1)
})
