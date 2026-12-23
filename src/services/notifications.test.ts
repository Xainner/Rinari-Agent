// @vitest-environment jsdom
// The one way out for system notices: the owner's switches rule every sender.
import { installMockPlatform } from '../test/mockPlatform'
const platform = installMockPlatform()
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationReply, NotificationTarget } from '../platform'
import { engineOfSession, rememberSessionEngine, resetEnvironmentsForTests } from '../platform/environments'
import { useEnvironments, type EnvironmentView } from '../stores/environments'
import { resetNotificationPrefsForTests, useNotificationPrefs } from '../stores/notificationPrefs'
import { followNoticeSwitch, notificationSupport, onNoticePlace, onNotificationActivated, onNotificationReplied, sendSystemNotification } from './notifications'

const sent = () => platform.bridge.sentNotifications.map((notice) => notice.title)

beforeEach(() => {
  platform.bridge.sentNotifications.length = 0
  platform.bridge.noticesEnabled = null
  notificationSupport.canSend = true
  resetNotificationPrefsForTests()
})

it('one switch turns off every system notice, whoever sends it', async () => {
  resetNotificationPrefsForTests({ system: false })
  expect(await sendSystemNotification({ title: 'A reminder', body: 'Drink water' })).toBe(false)
  expect(await sendSystemNotification({ title: 'Reconnect the mail', body: 'It expired', needsYou: true })).toBe(false)
  expect(sent()).toEqual([])
  useNotificationPrefs.getState().set({ system: true })
  expect(await sendSystemNotification({ title: 'A reminder', body: 'Drink water' })).toBe(true)
  expect(sent()).toEqual(['A reminder'])
})

it('what waits for the owner also follows «Avisar cuando Rinari te necesita»', async () => {
  resetNotificationPrefsForTests({ needsYou: false })
  expect(await sendSystemNotification({ title: 'A task needs you', body: 'shell.exec', needsYou: true })).toBe(false)
  expect(await sendSystemNotification({ title: 'A task finished', body: 'Done' })).toBe(true)
  expect(sent()).toEqual(['A task finished'])
  // How to treat it is the app's business: the host does not get the mark.
  expect(platform.bridge.sentNotifications[0]).not.toHaveProperty('needsYou')
})

describe('where a click on a notice goes', () => {
  const environment = (engine: string, state: string) => ({ engine, name: engine, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state, environmentId: null, capabilities: {} }) as EnvironmentView
  const environments = (state: string) => useEnvironments.setState({ environments: [environment('local', 'ready'), environment('srv', state)] })
  const stops: Array<() => void> = []
  let places: NotificationTarget[]
  let others: NotificationTarget[]
  let replies: NotificationReply[]
  beforeEach(async () => {
    places = []
    others = []
    replies = []
    environments('ready')
    stops.push(
      await onNoticePlace((target) => places.push(target)),
      await onNotificationActivated((target) => others.push(target)),
      await onNotificationReplied((reply) => replies.push(reply)),
    )
  })
  afterEach(() => {
    for (const stop of stops.splice(0)) stop()
    vi.useRealTimers()
    resetEnvironmentsForTests()
    useEnvironments.setState({ environments: [environment('local', 'ready')] })
  })
  const targets = () => platform.bridge.sentNotifications.map((notice) => notice.target)

  it('each one says it by itself, with the environment it lives in; one about several things, the bell', async () => {
    rememberSessionEngine('ses_far', 'srv')
    await sendSystemNotification({ title: 'Several', body: '' })
    await sendSystemNotification({ title: 'A turn', body: '', target: { sessionId: 'ses_far', turnId: 'turn_1' } })
    await sendSystemNotification({ title: 'A task', body: '', target: { kind: 'schedules', taskId: 'sch_1', engine: 'srv' } })
    // Nobody knows where that conversation is: it is not made up.
    await sendSystemNotification({ title: 'Unknown', body: '', target: { sessionId: 'ses_new' } })
    expect(targets()).toEqual([
      { kind: 'bell' },
      { sessionId: 'ses_far', turnId: 'turn_1', engine: 'srv' },
      { kind: 'schedules', taskId: 'sch_1', engine: 'srv' },
      { sessionId: 'ses_new' },
    ])
  })

  it('a place of the app goes to one side, and what only its sender understands to the other', () => {
    const place = [{ kind: 'schedules' as const, taskId: 'sch_1' }, { kind: 'bell' as const }, { sessionId: 'ses_1', earlier: true }]
    const own = [{ sessionId: 'ses_1' }, { sessionId: 'ses_1', turnId: 'turn_1', earlier: true }, { proposalId: 'rep_1', earlier: true }]
    for (const target of [...place, ...own]) platform.bridge.activateNotification(target)
    expect(places).toEqual(place)
    expect(others).toEqual(own)
  })

  it('one of a PC behind a server waits while that server connects', () => {
    vi.useFakeTimers()
    const far = { kind: 'session' as const, sessionId: 'ses_pc', engine: 'pc_1' }
    environments('starting')
    platform.bridge.activateNotification(far)
    environments('ready')
    expect(places).toEqual([])
    // The server says which PCs it offers only after connecting.
    useEnvironments.setState({ environments: [...useEnvironments.getState().environments, environment('pc_1', 'ready')] })
    expect(places).toEqual([far])
  })

  it('one from a server that is still connecting waits for it, but not for ever', () => {
    vi.useFakeTimers()
    const far = { kind: 'session' as const, sessionId: 'ses_far', engine: 'srv' }
    environments('starting')
    platform.bridge.activateNotification(far)
    platform.bridge.replyNotification({ target: { sessionId: 'ses_far', engine: 'srv' }, text: 'Yes' })
    // Known at once, also for whoever asks meanwhile.
    expect(engineOfSession('ses_far')).toBe('srv')
    environments('handshaking')
    expect([places, replies]).toEqual([[], []])
    environments('ready')
    expect(places).toEqual([far])
    expect(replies).toHaveLength(1)

    environments('restarting')
    platform.bridge.activateNotification(far)
    vi.advanceTimersByTime(7_900)
    expect(places).toHaveLength(1)
    vi.advanceTimersByTime(200)
    expect(places).toHaveLength(2)
    environments('ready')
    expect(places).toHaveLength(2)

    // This computer's own, one that failed and one no longer paired: nothing to wait for.
    environments('failed')
    platform.bridge.activateNotification(far)
    platform.bridge.activateNotification({ kind: 'schedules', engine: 'gone' })
    platform.bridge.activateNotification({ kind: 'schedules', engine: 'local' })
    expect(places).toHaveLength(5)
  })
})

it('the host learns the switch at the start and whenever it changes, for what it says by itself', async () => {
  resetNotificationPrefsForTests({ system: false })
  const stop = followNoticeSwitch()
  expect(platform.bridge.noticesEnabled).toBe(false)
  useNotificationPrefs.getState().set({ system: true })
  expect(platform.bridge.noticesEnabled).toBe(true)
  platform.bridge.noticesEnabled = null
  useNotificationPrefs.getState().set({ toasts: false })
  expect(platform.bridge.noticesEnabled).toBeNull()
  stop()
  useNotificationPrefs.getState().set({ system: false })
  expect(platform.bridge.noticesEnabled).toBeNull()
})

it('nobody goes around it: a notice sent straight to the host would not know the switches', () => {
  const sources = import.meta.glob('/{src,electron}/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const files = (pattern: RegExp) => Object.entries(sources).filter(([file, source]) => !/\.test\./.test(file) && pattern.test(source)).map(([file]) => file).sort()
  expect(files(/\)\.notifications\.send\(/)).toEqual(['/src/platform/electron.ts', '/src/services/notifications.ts'])
  // The one in index.ts answers whoever opens the app while it is being updated.
  expect(files(/new Notification\(/)).toEqual(['/electron/main/index.ts', '/electron/main/native/notifications.ts'])
})
