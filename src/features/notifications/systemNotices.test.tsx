// @vitest-environment jsdom
// Settings → Notifications with everyone who sends a system notice on its own
// (tasks, connectors, Presence) and the real service: the switch and the
// privacy hold for each one. Conversations are in turnNotifications.test.tsx.
import { installMockPlatform } from '../../test/mockPlatform'
const platform = installMockPlatform()
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn() }) }))

import { I18nProvider } from '../../i18n'
import { APP_NAME } from '../../lib/channel'
import { notificationSupport } from '../../services/notifications'
import { resetNotificationCenterForTests, useNotificationCenter } from '../../stores/notificationCenter'
import { resetNotificationPrefsForTests } from '../../stores/notificationPrefs'
import { usePresenceStore } from '../../stores/presence'
import ReconnectNotifier from '../connectors/ReconnectNotifier'
import AutonomyNotifier from '../presence/AutonomyNotifier'
import ScheduleNotifier from '../schedules/ScheduleNotifier'
import { resetMissedRunsForTests } from '../schedules/missedRuns'

const SECRET = 'el código es 4417'
const proposal = {
  id: 'rep_1', inbox_id: 'inb_1', inbox_name: 'Correo', who: 'Ana', thread: '', incoming: '¿Cuál es?', text: SECRET, kind: 'proposal', status: 'pending',
  how: null, rule_id: null, action_id: null, error: null, created_at: '2026-12-16T15:00:00Z', updated_at: '2026-12-16T15:00:00Z',
}
const item = { category: 'system', session_id: null, detail: '', attention: 'now', status: 'filed', order_id: null, action_id: null, repeats: 1 }
const EVENTS: Array<[string, Record<string, unknown>]> = [
  ['schedule.run.needs_you', { task_id: 'sch_1', run_id: 'run_1', name: 'Copia', reason: SECRET }],
  ['schedule.run.completed', { task_id: 'sch_2', run_id: 'run_2', name: 'Agua', kind: 'reminder', status: 'completed', summary: SECRET }],
  ['schedule.run.completed', { task_id: 'sch_3', run_id: 'run_3', name: 'Informe', kind: 'agent', status: 'completed', summary: SECRET }],
  ['mcp.status.changed', { name: 'gmail', status: 'reauth_required' }],
  ['presence.attention', { kind: 'proposal', proposal }],
  ['presence.attention', { kind: 'action', action: { id: 'act_1', summary: SECRET } }],
  ['presence.attention', { kind: 'event', item: { ...item, id: 'it_1', event: 'presence.note', title: SECRET } }],
  ['presence.attention', { kind: 'event', item: { ...item, id: 'it_2', event: 'repo.pr.failed', title: 'Panel', detail: SECRET } }],
  // An Engine newer than the app: nobody knows what its title carries.
  ['presence.attention', { kind: 'event', item: { ...item, id: 'it_3', event: 'something.new', title: SECRET, session_id: 'ses_new' } }],
]

async function happen() {
  render(
    <I18nProvider lang="es">
      <ScheduleNotifier onOpenSession={() => {}} />
      <ReconnectNotifier />
      <AutonomyNotifier onOpenReplies={() => {}} />
    </I18nProvider>,
  )
  await act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve() })
  await act(async () => { for (const [event, payload] of EVENTS) platform.bridge.emitEngineEvent({ type: 'event', event, payload }) })
  // The bell gets every one of them, whatever the settings say.
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(EVENTS.length))
  return platform.bridge.sentNotifications
}

beforeEach(() => {
  platform.bridge.sentNotifications.length = 0
  platform.invoke.mockImplementation(async (name: string) => {
    if (name === 'schedule_list') return { tasks: [], now: 0 }
    throw new Error(`${name} is not part of this test`)
  })
  resetNotificationCenterForTests()
  resetNotificationPrefsForTests()
  resetMissedRunsForTests()
  notificationSupport.canSend = true
  usePresenceStore.setState({ engine: 'local', enabled: true, sessionId: null, autonomy: { paused: false } as never, replies: [], messages: null })
  Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false })
})
afterEach(() => cleanup())

it('today’s texts stay as they are: each notice carries its content', async () => {
  const sent = await happen()
  expect(sent).toHaveLength(EVENTS.length)
  expect(sent.filter((notice) => `${notice.title} ${notice.body}`.includes(SECRET))).toHaveLength(EVENTS.length - 1)
  expect(sent.find((notice) => notice.target?.proposalId)?.actions).toEqual([{ id: 'send-reply', label: 'Enviar' }])
})

it('each one says what its click opens and in which environment: nothing of it is only in memory', async () => {
  const sent = await happen()
  const her = { kind: 'bell' }
  expect(sent.map((notice) => notice.target)).toEqual([
    { kind: 'schedules', taskId: 'sch_1', engine: 'local' },
    { kind: 'schedules', taskId: 'sch_2', engine: 'local' },
    { kind: 'schedules', taskId: 'sch_3', engine: 'local' },
    { kind: 'connector', name: 'gmail', engine: 'local' },
    { proposalId: 'rep_1', engine: 'local' },
    // She has no conversation yet: the bell has what she said.
    her, her, her,
    { kind: 'session', sessionId: 'ses_new', engine: 'local' },
  ])
})

it('with «Notificaciones del sistema» off none of them goes out, and the bell keeps them all', async () => {
  resetNotificationPrefsForTests({ system: false })
  expect(await happen()).toEqual([])
})

it('with the content hidden each one says who and what kind, never its text', async () => {
  resetNotificationPrefsForTests({ showContent: false })
  const sent = await happen()
  expect(sent.map((notice) => `${notice.title} | ${notice.body}`).filter((text) => text.includes(SECRET))).toEqual([])
  expect(sent.filter((notice) => notice.title === APP_NAME).map((notice) => notice.body)).toEqual([
    '«Copia» te necesita',
    'Recordatorio: Agua',
    'Informe: Completada',
    'Respuesta para Ana · Correo',
    'Rinari tiene algo que contarte.',
    'Rinari tiene algo que contarte.',
    'No se pudo abrir un PR: «Panel»',
    'Rinari tiene algo que contarte.',
  ])
  // This one never had anything of the owner's in it.
  expect(sent.filter((notice) => notice.title !== APP_NAME).map((notice) => notice.title)).toEqual(['Hay que reconectar gmail'])
  // «Enviar» would send a text that is not on screen: it is opened to read it. Writing another one stays.
  const reply = sent.find((notice) => notice.target?.proposalId)
  expect(reply?.actions).toBeUndefined()
  expect(reply?.reply).toEqual({ placeholder: 'Escribe otra respuesta…' })
})
