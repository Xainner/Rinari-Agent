// @vitest-environment jsdom
// The one way out for system notices: the owner's switches rule every sender.
import { installMockPlatform } from '../test/mockPlatform'
const platform = installMockPlatform()
import { beforeEach, expect, it } from 'vitest'
import { resetNotificationPrefsForTests, useNotificationPrefs } from '../stores/notificationPrefs'
import { followNoticeSwitch, notificationSupport, sendSystemNotification } from './notifications'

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
