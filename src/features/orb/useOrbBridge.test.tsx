// @vitest-environment jsdom
// El puente del orbe en el renderer principal: publica a Presencia y hace lo que se pide en la burbuja.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { usePresenceStore } from '../../stores/presence'
import { createRuntimeStore } from '../engine/runtimeStore'
import PresenceSettings from '../presence/PresenceSettings'
import { attachmentFromOrb, useOrbBridge, type OrbSession } from './useOrbBridge'

const P = 'presence-1'
let bridge: TestBridge
let restore: () => void

function session(): OrbSession & { runtime: ReturnType<typeof createRuntimeStore> } {
  return {
    runtime: createRuntimeStore(),
    sendTo: vi.fn(async () => true),
    steerTo: vi.fn(async () => true),
    cancelTurnFor: vi.fn(async () => {}),
    resolveApproval: vi.fn(async () => {}),
    ensureHistoryLoaded: vi.fn(async () => {}),
  }
}

function Host({ value, open }: { value: OrbSession; open: () => void }) {
  useOrbBridge(value, open)
  return null
}

/** Monta el puente y deja que se suscriba a las acciones del orbe. */
async function mount(value: OrbSession, open: () => void = () => {}) {
  render(<Host value={value} open={open} />)
  await act(async () => {})
}

beforeEach(() => {
  bridge = createTestBridge()
  bridge.mockCommand('speech_status', () => ({ model: 'small', language: '', vocabulary: '', binary_found: true, model_installed: true, ready: true, models: [], languages: [] }))
  restore = setPlatformForTests(bridge)
  usePresenceStore.setState({ supported: true, loaded: true, enabled: true, sessionId: P, session: null })
})

afterEach(() => {
  cleanup()
  restore()
  usePresenceStore.setState({ supported: false, loaded: false, enabled: false, sessionId: null, session: null })
})

describe('useOrbBridge', () => {
  it('publishes what Presencia is up to, and nothing without her', async () => {
    const value = session()
    await mount(value)
    await waitFor(() => expect(bridge.orbViews.at(-1)).toMatchObject({ presence: true, state: 'idle', dictation: true }))
    expect(value.ensureHistoryLoaded).toHaveBeenCalledWith(P)
    act(() => value.runtime.getState().dispatch({ type: 'busy/set', sessionId: P, busy: true }))
    await waitFor(() => expect(bridge.orbViews.at(-1)).toMatchObject({ state: 'thinking', busy: true }))
    act(() => usePresenceStore.setState({ enabled: false }))
    await waitFor(() => expect(bridge.orbViews.at(-1)).toMatchObject({ presence: false }))
  })

  it('starts a turn when she is idle and guides the running one when she is busy', async () => {
    const value = session()
    await mount(value)
    await act(async () => bridge.emitOrbAction({ kind: 'send', text: 'ponme música', files: [] }))
    await waitFor(() => expect(value.sendTo).toHaveBeenCalledWith(P, 'ponme música', []))
    act(() => value.runtime.getState().dispatch({ type: 'busy/set', sessionId: P, busy: true }))
    await act(async () => bridge.emitOrbAction({ kind: 'send', text: 'mejor la otra', files: [] }))
    await waitFor(() => expect(value.steerTo).toHaveBeenCalledWith(P, 'mejor la otra', []))
  })

  it('says in the bubble when sending failed, for a while', async () => {
    const value = session()
    vi.mocked(value.sendTo).mockResolvedValue(false)
    await mount(value)
    await act(async () => bridge.emitOrbAction({ kind: 'send', text: 'hola', files: [] }))
    await waitFor(() => expect(bridge.orbViews.at(-1)?.notice).toBe('No se pudo enviar. Ábrelo en Rinari.'))
  })

  it('stops, approves, opens and marks as seen', async () => {
    const value = session()
    const open = vi.fn()
    useBoardAttentionStore.getState().hydrate({
      [P]: { initialized: true, lastSeenTurnId: null, trackedActiveTurnIds: [], turns: { t1: { turnId: 't1', state: 'unread', outcome: 'completed', completedAt: 5 } } },
    })
    await mount(value, open)
    await act(async () => bridge.emitOrbAction({ kind: 'stop' }))
    await act(async () => bridge.emitOrbAction({ kind: 'approval', id: 'ap1', decision: 'deny' }))
    await act(async () => bridge.emitOrbAction({ kind: 'open' }))
    await act(async () => bridge.emitOrbAction({ kind: 'seen' }))
    await waitFor(() => expect(value.cancelTurnFor).toHaveBeenCalledWith(P))
    expect(value.resolveApproval).toHaveBeenCalledWith('ap1', 'deny')
    expect(open).toHaveBeenCalledOnce()
    expect(useBoardAttentionStore.getState().sessions[P].turns.t1.state).toBe('seen')
  })
})

describe('attachmentFromOrb', () => {
  it('turns a bubble file into a composer attachment, by path or with its data', () => {
    expect(attachmentFromOrb({ name: 'a.pdf', path: 'C:/a.pdf', mime: 'application/pdf', size: 3, dataUrl: null })).toMatchObject({ path: 'C:/a.pdf', name: 'a.pdf', source: 'native', status: 'ready' })
    const pasted = attachmentFromOrb({ name: 'captura.png', path: null, mime: 'image/png', size: 3, dataUrl: 'data:image/png;base64,AAA' })
    expect(pasted).toMatchObject({ data_url: 'data:image/png;base64,AAA', previewUrl: 'data:image/png;base64,AAA', kind: 'image' })
    expect(attachmentFromOrb({ name: 'x.exe', path: 'C:/x.exe', mime: null, size: 3, dataUrl: null })).toBeNull()
  })
})

describe('Ajustes → Presencia → «Mostrar el orbe en el escritorio»', () => {
  it('turns the orb off through the host and warns when another program holds the shortcut', async () => {
    bridge.orbSettings = { shown: true, shortcut: 'CommandOrControl+Shift+Space', shortcutReady: false }
    render(<I18nProvider lang="es"><PresenceSettings /></I18nProvider>)
    const toggle = await screen.findByRole('switch', { name: 'Mostrar el orbe en el escritorio' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('orb-shortcut-busy').textContent).toContain('Ctrl+Shift+Espacio')
    await userEvent.click(toggle)
    await waitFor(() => expect(bridge.orbSettings.shown).toBe(false))
    expect(toggle.getAttribute('aria-checked')).toBe('false')
  })
})
