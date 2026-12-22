import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hostText, type HostLanguage } from './hostText'

/** The system may refuse the icon: then `Tray` throws. */
let refused = false
const icons: Array<{ destroyed: boolean }> = []

vi.mock('electron', () => ({
  Menu: { buildFromTemplate: (template: unknown) => template },
  Tray: class {
    destroyed = false
    constructor() {
      if (refused) throw new Error('no notification area')
      icons.push(this)
    }
    destroy() { this.destroyed = true }
    setImage() {}
    setToolTip() {}
    setContextMenu() {}
    on() {}
  },
  app: { isPackaged: false, getFileIcon: async () => ({ isEmpty: () => false }) },
  nativeImage: { createEmpty: () => ({}), createFromPath: () => ({ isEmpty: () => true }) },
}))

const { createTrayController, trayMenuEntries } = await import('./tray')

function fixture(language: HostLanguage = 'es') {
  const events: string[] = []
  const deps = {
    onOpen: vi.fn(() => { events.push('open') }),
    onAction: vi.fn((action: string) => { events.push(action) }),
    onQuit: vi.fn(() => { events.push('quit') }),
    text: () => hostText(language),
  }
  return { deps, events, entries: trayMenuEntries(deps) }
}

describe('system tray menu', () => {
  it.each(['es', 'en'] as const)('shows localized useful actions in %s', (language) => {
    const { entries } = fixture(language)
    const t = hostText(language)
    expect(entries.filter(e => !e.separator).map(e => e.label)).toEqual([
      t.trayOpen, t.trayMarkAllRead, t.menuSettings, t.menuUpdates, t.menuReportBug, t.trayQuit,
    ])
    expect(entries.filter(e => e.separator)).toHaveLength(2)
  })

  it.each([
    ['menuSettings', 'settings'], ['menuUpdates', 'updates'], ['menuReportBug', 'report-bug'],
  ] as const)('reveals the window before %s', (label, action) => {
    const { entries, events, deps } = fixture()
    entries.find(e => e.label === hostText('es')[label])!.run!()
    expect(events).toEqual(['open', action])
    expect(deps.onQuit).not.toHaveBeenCalled()
  })

  it('marks everything read without opening the window', () => {
    const { entries, events } = fixture()
    entries.find(e => e.label === hostText('es').trayMarkAllRead)!.run!()
    expect(events).toEqual(['mark-all-read'])
  })

  it('keeps open and coordinated quit independent of the new actions', () => {
    const { entries, events, deps } = fixture()
    entries[0].run!()
    entries.at(-1)!.run!()
    expect(events).toEqual(['open', 'quit'])
    expect(deps.onAction).not.toHaveBeenCalled()
  })

  it('offers to hide or show the orb only when there is one', () => {
    const es = hostText('es')
    const toggle = vi.fn()
    const base = fixture().deps
    const labels = (orb: { available: boolean; visible: boolean } | undefined) =>
      trayMenuEntries({ ...base, ...(orb ? { orb: () => orb, onToggleOrb: toggle } : {}) }).map(e => e.label)
    expect(labels(undefined)).not.toContain(es.trayOrbHide)
    expect(labels({ available: false, visible: false })).not.toContain(es.trayOrbShow)
    expect(labels({ available: true, visible: true })[1]).toBe(es.trayOrbHide)
    expect(labels({ available: true, visible: false })[1]).toBe(es.trayOrbShow)
    trayMenuEntries({ ...base, orb: () => ({ available: true, visible: true }), onToggleOrb: toggle })[1].run!()
    expect(toggle).toHaveBeenCalledOnce()
    expect(base.onOpen).not.toHaveBeenCalled()
  })

  it('rebuilds labels from the current language', () => {
    const { deps } = fixture()
    deps.text = () => hostText('en')
    expect(trayMenuEntries(deps).some(e => e.label === 'Report a bug…')).toBe(true)
  })
})

describe('putting the window away', () => {
  beforeEach(() => {
    refused = false
    icons.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  const windowSpy = () => ({ hide: vi.fn(), minimize: vi.fn() })

  it('hides it while the icon is there to bring it back', async () => {
    const tray = createTrayController(fixture().deps)
    await tray.show()
    const window = windowSpy()
    expect(tray.putAway(window)).toBe(true)
    expect(window.hide).toHaveBeenCalledOnce()
    expect(window.minimize).not.toHaveBeenCalled()
  })

  it('without the icon it goes to the taskbar, never out of sight; once the icon appears it hides again', async () => {
    refused = true
    const tray = createTrayController(fixture().deps)
    await tray.show()
    const window = windowSpy()
    expect(tray.putAway(window)).toBe(false)
    expect(window.minimize).toHaveBeenCalledOnce()
    expect(window.hide).not.toHaveBeenCalled()

    // Each time it asks for the icon again: this one works.
    refused = false
    await tray.show()
    tray.putAway(window)
    await vi.waitFor(() => expect(icons).toHaveLength(1))
    expect(tray.putAway(window)).toBe(true)
    expect(window.hide).toHaveBeenCalled()
  })

  it('an icon that is still loading does not count as there', async () => {
    const tray = createTrayController(fixture().deps)
    const loading = tray.show()
    const window = windowSpy()
    expect(tray.putAway(window)).toBe(false)
    expect(window.minimize).toHaveBeenCalledOnce()
    await loading
    expect(icons).toHaveLength(1)
    // Turned off, there is no icon either.
    tray.hide()
    expect(tray.putAway(window)).toBe(false)
  })
})
