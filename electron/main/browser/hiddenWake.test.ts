import { describe, expect, it } from 'vitest'

import { HiddenWake, MAX_WAKE_MS, WAKE_MS, type WakeTimers, type WakeWindow } from './hiddenWake'

function fakeWindow(state: { visible: boolean; minimized: boolean }) {
  const calls: string[] = []
  const listeners: Record<string, Array<() => void>> = {}
  const window: WakeWindow = {
    isDestroyed: () => false,
    isVisible: () => state.visible,
    isMinimized: () => state.minimized,
    showInactive: () => {
      calls.push('showInactive')
      state.visible = true
      state.minimized = false
    },
    hide: () => {
      calls.push('hide')
      state.visible = false
    },
    minimize: () => {
      calls.push('minimize')
      state.visible = false
      state.minimized = true
    },
    setOpacity: (value) => calls.push(`opacity:${value}`),
    setSkipTaskbar: (value) => calls.push(`skipTaskbar:${value}`),
    setIgnoreMouseEvents: (value) => calls.push(`ignoreMouse:${value}`),
    on: (event, listener) => {
      ;(listeners[event] ??= []).push(listener)
    },
  }
  const emit = (event: string) => listeners[event]?.forEach((listener) => listener())
  return { window, calls, emit }
}

function fakeTimers() {
  let now = 0
  let next: { at: number; callback: () => void } | null = null
  const timers: WakeTimers = {
    set: (callback, ms) => (next = { at: now + ms, callback }),
    clear: (handle) => {
      if (handle === next) next = null
    },
    now: () => now,
  }
  const advance = (ms: number) => {
    now += ms
    if (next && next.at <= now) {
      const due = next
      next = null
      due.callback()
    }
  }
  return { timers, advance, pending: () => (next ? next.at - now : null) }
}

describe('HiddenWake', () => {
  it('does nothing while the window is on screen', () => {
    const { window, calls } = fakeWindow({ visible: true, minimized: false })
    const wake = new HiddenWake(window, fakeTimers().timers)
    wake.wake()
    expect(calls).toEqual([])
    expect(wake.waking).toBe(false)
  })

  it('shows a tray-hidden window invisibly, without a taskbar button, then hides it again', () => {
    const { window, calls } = fakeWindow({ visible: false, minimized: false })
    const clock = fakeTimers()
    const wake = new HiddenWake(window, clock.timers)
    wake.wake()
    // It lets the mouse through before it is shown: it lands on top of other windows.
    expect(calls).toEqual(['skipTaskbar:true', 'opacity:0', 'ignoreMouse:true', 'showInactive'])
    expect(wake.waking).toBe(true)
    clock.advance(WAKE_MS)
    expect(calls.slice(4)).toEqual(['hide', 'ignoreMouse:false', 'opacity:1', 'skipTaskbar:false'])
    expect(wake.waking).toBe(false)
  })

  it('stretches with more navigations, up to its cap', () => {
    const { window, calls } = fakeWindow({ visible: false, minimized: false })
    const clock = fakeTimers()
    const wake = new HiddenWake(window, clock.timers)
    wake.wake()
    let elapsed = 0
    while (!calls.includes('hide')) {
      clock.advance(WAKE_MS - 100)
      elapsed += WAKE_MS - 100
      wake.wake()
    }
    // Navigations kept coming every 500 ms: only the cap ended it.
    expect(elapsed).toBeGreaterThanOrEqual(MAX_WAKE_MS)
    expect(elapsed).toBeLessThan(MAX_WAKE_MS + WAKE_MS)
  })

  it('leaves a minimized window minimized and restores its opacity when restored', () => {
    const { window, calls, emit } = fakeWindow({ visible: false, minimized: true })
    const clock = fakeTimers()
    const wake = new HiddenWake(window, clock.timers)
    wake.wake()
    expect(calls).toEqual(['opacity:0', 'ignoreMouse:true', 'showInactive'])
    clock.advance(WAKE_MS)
    expect(calls.slice(3)).toEqual(['minimize', 'ignoreMouse:false'])
    emit('restore')
    expect(calls.slice(5)).toEqual(['opacity:1'])
  })

  it('stays visible when someone brings the window up meanwhile', () => {
    const { window, calls, emit } = fakeWindow({ visible: false, minimized: false })
    const clock = fakeTimers()
    const wake = new HiddenWake(window, clock.timers)
    wake.wake()
    emit('focus')
    expect(calls.slice(4)).toEqual(['ignoreMouse:false', 'opacity:1', 'skipTaskbar:false'])
    clock.advance(WAKE_MS)
    expect(calls).not.toContain('hide')
  })
})
