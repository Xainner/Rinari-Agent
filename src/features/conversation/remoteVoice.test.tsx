// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { engineApi } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import { useUIStore } from '../../stores/ui'
import type { VoiceCall, VoiceLayer, VoiceSettings } from '../../types/protocol.generated'
import { callable, useConversationAvailability, watchRemoteVoice } from './availability'
import CallBar from './CallBar'
import CallButton from './CallButton'
import { callController, useCallStore } from './call'
import { missingVoiceKey } from './remoteVoice'
import { wakeTarget } from './wake'

const CAPS = { voice_conversation_v1: true, library_sync_v1: true, secret_copy_v1: true }
const pc: EnvironmentView = { engine: 'local', name: 'PC de casa', machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: CAPS }
const server: EnvironmentView = { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', server: 'https://srv.example.test', capabilities: CAPS }

const SETTINGS: VoiceSettings = {
  enabled: true, layer: 'gpt-live', provider_id: 'prov_live', model: 'gpt-live-1.1', voice: 'marin',
  brain_model_id: null, brain_reasoning: null, wake_enabled: false, wake_threshold: 0.9,
  spoken_approvals: true, idle_hangup_seconds: 120, daily_cap_usd: null, language: 'app',
}
const LAYER: VoiceLayer = {
  id: 'gpt-live', name: 'GPT-Live', product: 'openai', models: ['gpt-live-1.1'], default_voice: 'marin',
  voices: { es: ['marin'], en: ['marin'] }, price_per_minute: { active: 0.05, standby: 0.02 },
  designed_voices: true, full_duplex: true, media: 'webrtc', own_key: false, account_voices: false, connections: [],
}
const call = (state: VoiceCall['state']): VoiceCall => ({
  id: 'voice_srv', session_id: 'ses_srv', state, layer: 'gpt-live', model: 'gpt-live-1.1', voice: 'marin',
  provider_id: 'prov_live', brain_model_id: null, created_at: '', updated_at: '', ended_at: null, detail: null, reason: null,
  usage: {}, cost_usd: null,
})

let bridge: TestBridge
let restore: () => void
let commandSpy: ReturnType<typeof vi.spyOn>
/** Where the provider of the voice has its key (keys do not travel with the library). */
let keyIn: string[]

/** The engine a command went to: the third argument of `platform().command`. */
const sentTo = (name: string) => commandSpy.mock.calls.filter((args: unknown[]) => args[0] === name).map((args: unknown[]) => (args[2] as { engine?: string } | undefined)?.engine)

beforeEach(() => {
  resetEnvironmentsForTests()
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  bridge.engineStatus = { ...bridge.engineStatus, capabilities: { ...bridge.engineStatus.capabilities, voice_conversation_v1: true } }
  bridge.mockCommand('voice_settings_get', () => SETTINGS)
  bridge.mockCommand('voice_catalog_get', () => ({ layers: [LAYER] }))
  bridge.mockCommand('provider_list', () => ({ providers: [{ id: 'prov_live', alias: 'openai-live' }], active_alias: null }))
  commandSpy = vi.spyOn(bridge, 'command')
  keyIn = ['local', 'srv']
  vi.spyOn(engineApi, 'libraryView').mockImplementation(async (engine) => ({
    version: 1,
    environment: { id: `env_${engine}`, name: engine },
    hub: null,
    hubs: [],
    items: [{ kind: 'provider', key: 'id:prov_live', label: 'openai-live', pending: [], connected: keyIn.includes(engine ?? 'local') }],
    trash: [],
    unreadable: [],
  }) as never)
  useEnvironments.setState({ environments: [pc, server], settingsEngine: null, draftEngine: null, defaultEngine: 'local' })
  useConversationAvailability.setState({ loaded: true, supported: true, enabled: true, connected: true, remote: {} })
  useCallStore.setState({ phase: 'idle', sessionId: null, presence: false, call: null, muted: false, fragments: [], speaking: false, hearing: false, costUsd: 0, error: null })
  usePresenceStore.setState({ sessionId: 'ses_srv' })
  useUIStore.setState({ lang: 'es' })
  rememberSessionEngine('ses_srv', 'srv')
})
afterEach(() => {
  cleanup()
  restore()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('La voz cuando Presencia vive en el servidor', () => {
  it('se le puede llamar cuando la voz está encendida en el Engine donde vive, no en el de esta PC', async () => {
    expect(callable('ses_srv')).toBe(false)
    await useConversationAvailability.getState().refreshEngine('srv')
    expect(sentTo('voice_settings_get')).toEqual(['srv'])
    expect(callable('ses_srv')).toBe(true)
    expect(wakeTarget('ses_srv', null)).toBe('ses_srv')
    // A chat of this PC still goes by this PC's voice.
    expect(callable('ses_pc')).toBe(true)
    useConversationAvailability.setState({ enabled: false })
    expect(callable('ses_pc')).toBe(false)
    expect(callable('ses_srv')).toBe(true)
  })

  it('con la voz apagada allá o el servidor desconectado no se le llama', async () => {
    bridge.mockCommand('voice_settings_get', () => ({ ...SETTINGS, enabled: false }))
    await useConversationAvailability.getState().refreshEngine('srv')
    expect(callable('ses_srv')).toBe(false)
    useEnvironments.setState({ environments: [pc, { ...server, state: 'failed' }] })
    bridge.mockCommand('voice_settings_get', () => SETTINGS)
    await useConversationAvailability.getState().refreshEngine('srv')
    expect(callable('ses_srv')).toBe(false)
  })

  it('vuelve a leer la voz del servidor cuando se conecta después de abrir la app', async () => {
    useEnvironments.setState({ environments: [pc, { ...server, state: 'starting' }] })
    const stop = watchRemoteVoice()
    await waitFor(() => expect(useConversationAvailability.getState().remote.srv).toBeDefined())
    expect(callable('ses_srv')).toBe(false)
    act(() => useEnvironments.setState({ environments: [pc, server] }))
    await waitFor(() => expect(callable('ses_srv')).toBe(true))
    stop()
  })

  it('el botón de llamar aparece en su chat y la llamada se arma en el Engine del servidor', async () => {
    await useConversationAvailability.getState().refreshEngine('srv')
    const track = { enabled: true, onended: null as null | (() => void), stop: vi.fn() }
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
    class Peer {
      connectionState = 'new'
      ontrack: unknown = null
      onconnectionstatechange: unknown = null
      createDataChannel = vi.fn(() => ({ readyState: 'open' }))
      addTrack = vi.fn()
      createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'v=0 offer' }))
      setLocalDescription = vi.fn(async () => {})
      setRemoteDescription = vi.fn(async () => {})
      close = vi.fn()
    }
    class Context {
      resume = vi.fn(async () => {})
      close = vi.fn(async () => {})
      createAnalyser() {
        return { fftSize: 32, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0) }
      }
      createMediaStreamSource() {
        return { connect: vi.fn() }
      }
    }
    class FakeAudio {
      autoplay = false
      srcObject: unknown = null
      play = vi.fn(async () => {})
      pause = vi.fn()
    }
    vi.stubGlobal('RTCPeerConnection', Peer)
    vi.stubGlobal('AudioContext', Context)
    vi.stubGlobal('Audio', FakeAudio)
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn(async () => stream) } })
    bridge.mockCommand('voice_call_start', () => call('connecting'))
    bridge.mockCommand('voice_call_signaling_get', () => ({ call: call('connecting'), sdp: 'v=0 answer' }))
    bridge.mockCommand('voice_call_client_ready', () => call('active'))
    bridge.mockCommand('voice_call_hang_up', () => call('closing'))
    bridge.mockCommand('voice_call_control', () => call('active'))

    render(<I18nProvider lang="es"><CallButton sessionId="ses_srv" /></I18nProvider>)
    await userEvent.click(screen.getByTestId('call-button'))
    await waitFor(() => expect(useCallStore.getState().phase).toBe('active'))
    expect(sentTo('voice_call_start')).toEqual(['srv'])
    expect(sentTo('voice_call_signaling_get')).toEqual(['srv'])
    expect(sentTo('voice_call_client_ready')).toEqual(['srv'])
    expect(sentTo('voice_catalog_get')).toContain('srv')
    // Her events come from the server's Engine and still reach the call.
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'voice.usage.updated', engine: 'srv', payload: { call_id: 'voice_srv', cost_usd: 0.02 } } as never))
    expect(useCallStore.getState().costUsd).toBe(0.02)
    await callController.toggleMute()
    expect(sentTo('voice_call_control')).toContain('srv')
    await callController.hangUp()
    expect(sentTo('voice_call_hang_up')).toEqual(['srv'])
  })

  it('si al servidor le falta la clave de la voz lo dice antes del micrófono, la copia sellada y vuelve a llamar', async () => {
    keyIn = ['local']
    await useConversationAvailability.getState().refreshEngine('srv')
    const getUserMedia = vi.fn(async () => {
      throw new Error('denied')
    })
    vi.stubGlobal('RTCPeerConnection', class {})
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } })

    await callController.start('ses_srv', { presence: true })
    expect(useCallStore.getState()).toMatchObject({ phase: 'error', error: { key: 'conversation.error.voiceKey', where: 'Servidor' } })
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(sentTo('voice_call_start')).toEqual([])

    render(<I18nProvider lang="es"><CallBar /></I18nProvider>)
    expect(screen.getByRole('alert').textContent).toContain('A Servidor, donde vive esta conversación, le falta la clave de la conexión de voz.')
    keyIn = ['local', 'srv']
    await userEvent.click(screen.getByTestId('call-copy-key'))
    await waitFor(() => expect(bridge.secretCopies).toEqual([{ from: 'local', to: 'srv', kind: 'provider', key: 'id:prov_live' }]))
    // Called again: now the key is there, so it reaches the microphone.
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled())
  })

  it('sin otro entorno que tenga la clave, dice dónde ponerla en vez de ofrecer copiarla', async () => {
    keyIn = []
    await callController.start('ses_srv', { presence: true })
    expect(useCallStore.getState().error).toMatchObject({ key: 'conversation.error.voiceKeyNowhere', copy: undefined })
    expect(await missingVoiceKey('srv', 'Este equipo')).toMatchObject({ engine: 'srv', sources: [] })
  })
})
