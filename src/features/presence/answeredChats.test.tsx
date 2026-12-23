// @vitest-environment jsdom
// What Presence tells about a chat that waits for a permission or an answer
// leaves the bell once it was given, whoever gave it and from wherever.
import { installMockPlatform } from '../../test/mockPlatform'
const platform = installMockPlatform()
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { I18nProvider } from '../../i18n'
import { desktopApi } from '../../services/desktop'
import { engineApi, type PresenceInboxItem } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { resetNotificationCenterForTests, useNotificationCenter } from '../../stores/notificationCenter'
import { usePresenceStore } from '../../stores/presence'
import AutonomyNotifier from './AutonomyNotifier'

const environment = (engine: string, state = 'ready') => ({ engine, name: engine, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state, environmentId: null, capabilities: {} }) as EnvironmentView
const happened = (id: string, event: string, session: string | null, action: string | null = null): PresenceInboxItem => ({
  id, event, category: 'chat_waiting', session_id: session, title: session ?? '', detail: '', attention: 'now', status: action ? 'woke' : 'filed',
  order_id: null, action_id: action, repeats: 1, created_at: '2026-12-22T10:00:00Z', updated_at: '2026-12-22T10:00:00Z',
})

/** The Engine's side: what she kept, and what waits for the owner now. */
let inbox: PresenceInboxItem[] = []
let permissions: string[] = []
let questions: Record<string, 'pending' | 'answered'> = {}
/** An environment that does not answer. */
let silent = ''

const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const emit = async (event: string, payload: Record<string, unknown>, engine = 'local') => {
  act(() => platform.bridge.emitEngineEvent({ type: 'event', event, payload, engine }))
  await settled()
}
const tell = async (item: PresenceInboxItem, engine?: string) => { inbox.unshift(item); await emit('presence.attention', { kind: 'event', item }, engine) }
const act1 = { id: 'act_1', summary: 'Dos chats esperan tu respuesta.' }
const bell = () => useNotificationCenter.getState().items.map((item) => item.id).sort()
const open = async () => {
  render(<I18nProvider lang="es"><AutonomyNotifier onOpenReplies={() => {}} /></I18nProvider>)
  await settled()
}

beforeEach(() => {
  inbox = []
  permissions = []
  questions = {}
  silent = ''
  vi.spyOn(engineApi, 'presenceInbox').mockImplementation(async () => ({ items: inbox }))
  vi.spyOn(engineApi, 'approvalList').mockImplementation(async (engine) => {
    if (engine === silent) throw { code: 'ENGINE_DOWN', message: 'engine is not running' }
    return { approvals: permissions.map((session_id) => ({ approval_id: `apr_${session_id}`, session_id })) }
  })
  vi.spyOn(desktopApi, 'questions').mockImplementation(async (session_id) => ({
    questions: questions[session_id] ? [{ request_id: 'q', session_id, turn_id: 't', questions: [], status: questions[session_id] }] : [],
  }) as never)
  resetNotificationCenterForTests()
  useEnvironments.setState({ environments: [environment('local')] })
  usePresenceStore.setState({ engine: 'local', enabled: true, sessionId: 'ses_her', autonomy: { paused: false } as never, replies: [], messages: null })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useEnvironments.setState({ environments: [environment('local')] })
})

it('a permission or a question leaves the bell when it is answered, wherever that was', async () => {
  await open()
  permissions = ['ses_panel']
  questions = { ses_web: 'pending' }
  await tell(happened('inb_1', 'approval.requested', 'ses_panel'))
  await tell(happened('inb_2', 'question.requested', 'ses_web'))
  expect(bell()).toEqual(['presence:inb_1', 'presence:inb_2'])

  // Another chat got its answer: these two still wait.
  await emit('approval.resolved', { session_id: 'ses_other', approval_id: 'apr_x', decision: 'allow_once' })
  expect(bell()).toEqual(['presence:inb_1', 'presence:inb_2'])
  // From the chat, the orb or the phone it is the same: the Engine says it was answered.
  permissions = []
  await emit('approval.resolved', { session_id: 'ses_panel', approval_id: 'apr_ses_panel', decision: 'allow_once' })
  expect(bell()).toEqual(['presence:inb_2'])
  questions = { ses_web: 'answered' }
  await emit('question.resolved', { session_id: 'ses_web', request_id: 'q', status: 'answered' })
  expect(bell()).toEqual([])
})

it('what she tells on her own about chats that wait stays until none of them does', async () => {
  await open()
  inbox = [happened('inb_1', 'approval.requested', 'ses_panel', 'act_1'), happened('inb_2', 'question.requested', 'ses_web', 'act_1')]
  permissions = ['ses_panel']
  questions = { ses_web: 'pending' }
  await emit('presence.attention', { kind: 'action', action: act1 })
  expect(bell()).toEqual(['presence:act_1'])
  permissions = []
  await emit('approval.resolved', { session_id: 'ses_panel', approval_id: 'apr_ses_panel', decision: 'deny' })
  expect(bell()).toEqual(['presence:act_1'])
  // Its turn was stopped: nothing asks any more.
  questions = {}
  await emit('turn.cancelled', { session_id: 'ses_web' })
  expect(bell()).toEqual([])
})

it('answered while she was still writing it, it does not stay', async () => {
  await open()
  inbox = [happened('inb_1', 'approval.requested', 'ses_panel', 'act_1')]
  await emit('presence.attention', { kind: 'action', action: act1 })
  expect(bell()).toEqual([])
})

it('what tells anything else stays, also about a chat that got its answer', async () => {
  await open()
  inbox = [
    happened('inb_1', 'approval.requested', 'ses_panel', 'act_1'), happened('inb_2', 'turn.failed', 'ses_web', 'act_1'),
    // Kept for later and never told: it has no row.
    happened('inb_3', 'approval.requested', 'ses_panel'),
  ]
  await tell(happened('inb_pr', 'repo.pr.failed', 'ses_panel'))
  await tell(happened('inb_note', 'presence.note', 'ses_her'))
  await emit('presence.attention', { kind: 'action', action: act1 })
  await emit('presence.attention', { kind: 'action', action: { id: 'act_pulse', summary: 'Ordené la bandeja.' } })
  await emit('approval.resolved', { session_id: 'ses_panel', approval_id: 'apr_ses_panel', decision: 'allow_once' })
  expect(bell()).toEqual(['presence:act_1', 'presence:act_pulse', 'presence:inb_note', 'presence:inb_pr'])
})

it('one saved by an earlier window leaves when its environment answers, and stays while nobody can say', async () => {
  const saved = (id: string, engine: string) => useNotificationCenter.getState().push({ id, module: 'system', title: 'Un chat pide permiso', target: { kind: 'session', sessionId: 'ses_panel', engine } })
  saved('presence:inb_far', 'srv')
  saved('presence:inb_wait', 'local')
  saved('presence:inb_gone', 'local')
  inbox = [happened('inb_far', 'approval.requested', 'ses_far'), happened('inb_wait', 'question.requested', 'ses_wait'), happened('inb_gone', 'question.requested', 'ses_gone')]
  questions = { ses_wait: 'pending' }
  const ask = vi.mocked(desktopApi.questions).getMockImplementation()!
  vi.mocked(desktopApi.questions).mockImplementation(async (id, engine) => {
    // Deleted since: it asks nothing.
    if (id === 'ses_gone') throw { code: 'NOT_FOUND', message: 'no such session' }
    return ask(id, engine)
  })
  const server = async (state: string) => {
    await act(async () => useEnvironments.setState({ environments: [environment('local'), environment('srv', state)] }))
    await settled()
  }
  await server('starting')
  await open()
  expect(bell()).toEqual(['presence:inb_far', 'presence:inb_wait'])
  expect(vi.mocked(engineApi.presenceInbox).mock.calls.map(([, engine]) => engine)).toEqual(['local'])

  // Its server is back but does not say: not known is not answered.
  silent = 'srv'
  await server('ready')
  expect(bell()).toEqual(['presence:inb_far', 'presence:inb_wait'])
  silent = ''
  await server('restarting')
  await server('ready')
  expect(bell()).toEqual(['presence:inb_wait'])
  expect(vi.mocked(desktopApi.questions)).toHaveBeenCalledWith('ses_far', 'srv')
})

it('an answer in one environment settles nothing of another', async () => {
  useEnvironments.setState({ environments: [environment('local'), environment('srv')] })
  usePresenceStore.setState({ engine: 'srv' })
  await open()
  permissions = ['ses_far']
  await tell(happened('inb_far', 'approval.requested', 'ses_far'), 'srv')
  permissions = []
  const answer = { session_id: 'ses_far', approval_id: 'apr_far', decision: 'allow_once' }
  await emit('approval.resolved', answer)
  expect(bell()).toEqual(['presence:inb_far'])
  await emit('approval.resolved', answer, 'srv')
  expect(bell()).toEqual([])
})
