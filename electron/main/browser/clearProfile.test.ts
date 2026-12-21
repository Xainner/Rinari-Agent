// «Borrar datos del navegador»: el perfil de las conversaciones, sin tocar el de Presencia.
import { expect, it, vi } from 'vitest'

interface FakeProfile {
  clearStorageData: ReturnType<typeof vi.fn>
  clearCache: ReturnType<typeof vi.fn>
  clearAuthCache: ReturnType<typeof vi.fn>
}

const profiles = new Map<string, FakeProfile>()

vi.mock('electron', () => ({
  View: class {},
  WebContentsView: class {},
  session: {
    fromPartition: (name: string) => {
      let profile = profiles.get(name)
      if (!profile) {
        profile = { clearStorageData: vi.fn(async () => {}), clearCache: vi.fn(async () => {}), clearAuthCache: vi.fn(async () => {}) }
        profiles.set(name, profile)
      }
      return profile
    },
  },
}))

const { BrowserRegistry, BROWSER_PARTITION, PRESENCE_PARTITION } = await import('./BrowserRegistry')

function tab(url: string) {
  const reload = vi.fn()
  return { reload, entry: { view: { webContents: { isDestroyed: () => false, getURL: () => url, reload } } } }
}

it('clears the conversations browser and reloads only its tabs; Presencia keeps her inboxes as they are', async () => {
  const registry = new BrowserRegistry({} as never)
  const chat = tab('https://example.com/inbox')
  const presence = tab('https://messages.example.com/')
  const contexts = (registry as unknown as { contexts: Map<string, unknown> }).contexts
  contexts.set('ctx-chat', { partition: BROWSER_PARTITION, targets: new Map([['t1', chat.entry]]) })
  contexts.set('ctx-presence', { partition: PRESENCE_PARTITION, targets: new Map([['t2', presence.entry]]) })

  await registry.clearProfile()

  const cleared = profiles.get(BROWSER_PARTITION)
  expect(cleared?.clearStorageData).toHaveBeenCalledTimes(1)
  expect(cleared?.clearCache).toHaveBeenCalledTimes(1)
  expect(cleared?.clearAuthCache).toHaveBeenCalledTimes(1)
  expect(chat.reload).toHaveBeenCalledTimes(1)
  // Her profile is not even opened, and her tabs do not reload.
  expect(profiles.has(PRESENCE_PARTITION)).toBe(false)
  expect(presence.reload).not.toHaveBeenCalled()
})
