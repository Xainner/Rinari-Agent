// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { toast } from 'sonner'
import { useEnvironments } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import { useUIStore } from '../../stores/ui'
import type { VoiceSettings } from '../../types/protocol.generated'
import { assertOrbView } from '../../../electron/shared/orb'
import { buildOrbView } from '../orb/orbView'
import { useDictationMic } from '../dictation/recorder'
import { useConversationAvailability } from './availability'
import { callController, useCallStore } from './call'
import ConversationSettings, { wakeLevel } from './ConversationSettings'
import WakeIndicator from './WakeIndicator'
import { useWakeStore, useWakeWord, wakeListener, wakeTarget } from './wake'

const SETTINGS: VoiceSettings = {
  enabled: true, layer: 'gpt-live', provider_id: 'prv_1', model: 'gpt-live-1.1', voice: 'marin',
  brain_model_id: null, brain_reasoning: null, wake_enabled: false, wake_threshold: 0.9,
  spoken_approvals: true, idle_hangup_seconds: 120, daily_cap_usd: null, language: 'app',
}

let bridge: TestBridge
let restore: () => void
let settings: VoiceSettings
let processors: Array<{ onaudioprocess: ((event: unknown) => void) | null }>
let tracks: Array<{ stop: ReturnType<typeof vi.fn> }>

function fakeMicrophone() {
  processors = []
  tracks = []
  class Context {
    sampleRate = 16000
    destination = {}
    close = vi.fn(async () => {})
    createMediaStreamSource() {
      return { connect: vi.fn() }
    }
    createScriptProcessor() {
      const node = { onaudioprocess: null, connect: vi.fn() }
      processors.push(node)
      return node
    }
  }
  vi.stubGlobal('AudioContext', Context)
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: {
      getUserMedia: vi.fn(async () => {
        const track = { stop: vi.fn() }
        tracks.push(track)
        return { getTracks: () => [track] }
      }),
    },
  })
}

/** 80 ms de voz (o de lo que sea) entrando por el micrófono. */
function speak(samples = 1280) {
  const data = new Float32Array(samples).fill(0.1)
  act(() => processors.at(-1)?.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } }))
}

function available(wake = true, threshold = 0.9) {
  useConversationAvailability.setState({ loaded: true, supported: true, enabled: true, connected: true, wake, wakeThreshold: threshold })
}

beforeEach(() => {
  resetEnvironmentsForTests()
  useConversationAvailability.setState({ remote: {} })
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  settings = { ...SETTINGS }
  bridge.mockCommand('voice_settings_get', () => settings)
  bridge.mockCommand('voice_catalog_get', () => ({ layers: [] }))
  bridge.mockCommand('voice_usage_get', () => ({ spent_today_usd: 0, daily_cap_usd: null }))
  bridge.mockCommand('voice_settings_update', (args) => {
    settings = { ...settings, ...(args.settings as Partial<VoiceSettings>) }
    return settings
  })
  bridge.engineStatus = { ...bridge.engineStatus, capabilities: { ...bridge.engineStatus.capabilities, voice_conversation_v1: true } }
  useConversationAvailability.setState({ loaded: false, supported: false, enabled: false, connected: false, wake: false, wakeThreshold: 0.9 })
  useCallStore.setState({ phase: 'idle', sessionId: null, presence: false, call: null })
  useWakeStore.setState({ listening: false, paused: false, error: null })
  useDictationMic.setState({ active: 0 })
  usePresenceStore.setState({ sessionId: 'ses_presence' })
  useUIStore.setState({ lang: 'es' })
  fakeMicrophone()
})
afterEach(async () => {
  cleanup()
  await act(() => wakeListener.stop())
  restore()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('«Oye Rinari»', () => {
  it('llama a Presencia; sin ella al chat que se mira; de otro entorno solo si allá la voz está lista', () => {
    useConversationAvailability.setState({ supported: true, enabled: true, remote: {} })
    expect(wakeTarget('ses_presence', 'ses_open')).toBe('ses_presence')
    expect(wakeTarget(null, 'ses_open')).toBe('ses_open')
    expect(wakeTarget(null, null)).toBeNull()
    rememberSessionEngine('ses_far', 'srv')
    expect(wakeTarget('ses_far', null)).toBeNull()
    useConversationAvailability.setState({ remote: { srv: { supported: true, enabled: true, connected: true } } })
    expect(wakeTarget('ses_far', null)).toBe('ses_far')
  })

  it('apagada no abre el micrófono', async () => {
    available(false)
    renderHook(() => useWakeWord('ses_open'))
    await act(async () => {})
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
    expect(bridge.wakeState.running).toBe(false)
  })

  it('escucha cuando está lista, pasa el audio en bloques de 80 ms y al oír la frase llama a Presencia', async () => {
    const start = vi.spyOn(callController, 'start').mockResolvedValue()
    available(true, 0.98)
    renderHook(() => useWakeWord('ses_open'))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
    expect(bridge.wakeState.threshold).toBe(0.98)
    speak()
    expect(bridge.wakeState.frames).toBe(0) // the detector is still loading
    act(() => bridge.emitWake({ type: 'ready' }))
    expect(useWakeStore.getState().listening).toBe(true)
    speak(2048)
    expect(bridge.wakeState.frames).toBe(1)
    speak(512)
    expect(bridge.wakeState.frames).toBe(2)
    act(() => bridge.emitWake({ type: 'wake', score: 0.999 }))
    await waitFor(() => expect(start).toHaveBeenCalledWith('ses_presence', { presence: true }))
    expect(bridge.wakeState.running).toBe(false)
    expect(tracks[0].stop).toHaveBeenCalled()
  })

  it('con Presencia en otro entorno sin voz lista no llama a otro chat: dice dónde vive y qué falta', async () => {
    const start = vi.spyOn(callController, 'start').mockResolvedValue()
    const info = vi.spyOn(toast, 'info').mockImplementation(() => '' as never)
    useEnvironments.setState({ environments: [{ engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'failed', environmentId: 'env_srv', capabilities: {} }] })
    rememberSessionEngine('ses_presence', 'srv')
    available()
    renderHook(() => useWakeWord('ses_open'))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
    act(() => bridge.emitWake({ type: 'wake', score: 0.999 }))
    await waitFor(() => expect(info).toHaveBeenCalledWith('Te oí, pero la voz no está lista en Servidor, donde vive Presencia: revisa que esté conectado y con la conversación por voz encendida.'))
    expect(start).not.toHaveBeenCalled()
  })

  it('sin Presencia contesta el chat abierto', async () => {
    const start = vi.spyOn(callController, 'start').mockResolvedValue()
    usePresenceStore.setState({ sessionId: null })
    available()
    renderHook(() => useWakeWord('ses_open'))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
    act(() => bridge.emitWake({ type: 'wake', score: 0.999 }))
    await waitFor(() => expect(start).toHaveBeenCalledWith('ses_open', { presence: false }))
  })

  it('no escucha durante una llamada ni un dictado, y vuelve cuando terminan', async () => {
    available()
    renderHook(() => useWakeWord('ses_open'))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
    act(() => useCallStore.setState({ phase: 'active', sessionId: 'ses_presence' }))
    await waitFor(() => expect(bridge.wakeState.running).toBe(false))
    act(() => useCallStore.setState({ phase: 'idle', sessionId: null }))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
    act(() => useDictationMic.setState({ active: 1 }))
    await waitFor(() => expect(bridge.wakeState.running).toBe(false))
    act(() => useDictationMic.setState({ active: 0 }))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
  })

  it('con la pantalla bloqueada suelta el micrófono hasta que vuelve el dueño', async () => {
    available()
    renderHook(() => useWakeWord('ses_open'))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
    act(() => bridge.emitWake({ type: 'paused' }))
    await waitFor(() => expect(bridge.wakeState.running).toBe(false))
    expect(tracks[0].stop).toHaveBeenCalled()
    act(() => bridge.emitWake({ type: 'resumed' }))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
  })

  it('un detector que falla deja de escuchar y Ajustes dice por qué', async () => {
    available()
    settings = { ...settings, wake_enabled: true }
    renderHook(() => useWakeWord('ses_open'))
    await waitFor(() => expect(bridge.wakeState.running).toBe(true))
    act(() => bridge.emitWake({ type: 'error', message: 'Wake model integrity check failed' }))
    await waitFor(() => expect(bridge.wakeState.running).toBe(false))
    render(<I18nProvider lang="es"><ConversationSettings models={[]} /></I18nProvider>)
    expect((await screen.findByRole('alert')).textContent).toContain('Wake model integrity check failed')
  })

  it('el punto de la barra solo se ve mientras escucha y lleva a Ajustes › Conversación', async () => {
    render(<I18nProvider lang="es"><WakeIndicator /></I18nProvider>)
    expect(screen.queryByTestId('wake-indicator')).toBeNull()
    act(() => useWakeStore.setState({ listening: true }))
    const dot = screen.getByRole('button', { name: 'Escuchando «Oye Rinari» en esta PC' })
    await userEvent.click(dot)
    expect(useUIStore.getState().settingsSection).toBe('conversation')
  })

  it('el orbe lleva el punto mientras escucha, con Presencia o sin ella', () => {
    const t = (key: string) => key
    const base = { timelines: {}, threads: {}, busySessions: new Set<string>(), approvals: [], unread: null, lang: 'es' as const, calm: false, dictation: false, t }
    const on = buildOrbView({ ...base, presence: { enabled: true, sessionId: 'ses_presence' }, wake: true } as never)
    expect(assertOrbView(on).wake).toBe(true)
    const off = buildOrbView({ ...base, presence: { enabled: false, sessionId: null } } as never)
    expect(assertOrbView(off).wake).toBe(false)
    expect(() => assertOrbView({ ...on, wake: 'yes' })).toThrow()
  })
})

describe('Ajustes › Conversación › Oye Rinari', () => {
  it('se enciende, elige la sensibilidad y la app empieza a escuchar', async () => {
    render(<I18nProvider lang="es"><ConversationSettings models={[]} /></I18nProvider>)
    const toggle = await screen.findByRole('switch', { name: 'Escuchar «Oye Rinari»' })
    expect(screen.queryByText('Sensibilidad')).toBeNull()
    await userEvent.click(toggle)
    await waitFor(() => expect(settings.wake_enabled).toBe(true))
    await waitFor(() => expect(useConversationAvailability.getState().wake).toBe(true))
    await userEvent.click(await screen.findByRole('button', { name: /Sensibilidad/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Más sensible/ }))
    await waitFor(() => expect(settings.wake_threshold).toBe(0.6))
    await waitFor(() => expect(useConversationAvailability.getState().wakeThreshold).toBe(0.6))
  })

  it('un umbral guardado a mano cae en el nivel más cercano', () => {
    expect(wakeLevel(0.9)).toBe('normal')
    expect(wakeLevel(0.5)).toBe('high')
    expect(wakeLevel(0.995)).toBe('low')
  })
})
