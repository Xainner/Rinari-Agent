// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider, translate } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import type { ModelSummary } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import { useUIStore } from '../../stores/ui'
import type { VoiceCall, VoiceFragment, VoiceLayer, VoiceSettings } from '../../types/protocol.generated'
import { buildOrbView, type OrbViewInput } from '../orb/orbView'
import { sceneFromOrb } from '../presence/scene'
import { useConversationAvailability } from './availability'
import CallBar from './CallBar'
import CallButton from './CallButton'
import { callController, failureText, liveCaption, useCallStore } from './call'
import ConversationSettings from './ConversationSettings'

const SETTINGS: VoiceSettings = {
  enabled: false, layer: 'gpt-live', provider_id: null, model: 'gpt-live-1.1', voice: 'marin',
  brain_model_id: null, brain_reasoning: null, wake_enabled: false, wake_threshold: 0.995,
  spoken_approvals: true, idle_hangup_seconds: 120, daily_cap_usd: null, language: 'app',
}
const LAYER: VoiceLayer = {
  id: 'gpt-live', name: 'GPT-Live', product: 'openai', models: ['gpt-live-1.1'], default_voice: 'marin',
  voices: { es: ['luciernaga', 'compas'], en: ['marin'] }, price_per_minute: { active: 0.05, standby: 0.02 },
  designed_voices: true, full_duplex: true, media: 'webrtc', own_key: false, account_voices: false, connections: [],
}
const ELEVEN: VoiceLayer = {
  id: 'elevenlabs', name: 'ElevenLabs', product: 'elevenlabs', models: ['eleven_flash_v2_5', 'eleven_multilingual_v2'], default_voice: '',
  voices: {}, price_per_minute: { active: 0.08, standby: 0.08 }, designed_voices: false, full_duplex: true,
  media: 'websocket', own_key: true, account_voices: true, connections: [],
}
const MODEL = { provider_id: 'p', capabilities: null, availability: 'ok', settings: {}, active: false }
const MODELS = [
  { ...MODEL, id: 'mdl_1', alias: 'deepseek', provider: 'opencode', provider_model_id: 'deepseek-v4.1-flash' },
  { ...MODEL, id: 'mdl_2', alias: 'tts-1', provider: 'openai', provider_model_id: 'tts-1' },
  { ...MODEL, id: 'mdl_3', alias: 'text-embedding-ada-002', provider: 'openai', provider_model_id: 'text-embedding-ada-002' },
] as ModelSummary[]

const call = (state: VoiceCall['state'], extra: Partial<VoiceCall> = {}): VoiceCall => ({
  id: 'voice_1', session_id: 'ses_a', state, layer: 'gpt-live', model: 'gpt-live-1.1', voice: 'marin',
  provider_id: 'prv_1', brain_model_id: null, created_at: '', updated_at: '', ended_at: null, detail: null, reason: null,
  usage: {}, cost_usd: null, ...extra,
})
const fragment = (seq: number, speaker: VoiceFragment['speaker'], text: string): VoiceFragment => ({
  seq, id: `vf_${seq}`, call_id: 'voice_1', session_id: 'ses_a', speaker, text, start_ms: seq, end_ms: seq + 1, created_at: '',
})

let bridge: TestBridge
let restore: () => void
let settings: VoiceSettings
let layer: VoiceLayer

function engine(capable = true) {
  bridge.engineStatus = { ...bridge.engineStatus, capabilities: { ...bridge.engineStatus.capabilities, voice_conversation_v1: capable } }
  bridge.mockCommand('voice_settings_get', () => settings)
  bridge.mockCommand('voice_catalog_get', () => ({ layers: [layer] }))
  bridge.mockCommand('voice_usage_get', () => ({ spent_today_usd: 0.12, daily_cap_usd: settings.daily_cap_usd }))
  bridge.mockCommand('voice_settings_update', (args) => {
    settings = { ...settings, ...(args.settings as Partial<VoiceSettings>) }
    return settings
  })
}

beforeEach(() => {
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  settings = { ...SETTINGS }
  layer = { ...LAYER }
  useConversationAvailability.setState({ loaded: false, supported: false, enabled: false, connected: false })
  useCallStore.setState({ phase: 'idle', sessionId: null, presence: false, call: null, muted: false, fragments: [], speaking: false, hearing: false, costUsd: 0, error: null })
  useUIStore.setState({ lang: 'es' })
})
afterEach(() => {
  cleanup()
  restore()
  vi.unstubAllGlobals()
})

const updates = () => bridge.calls.filter((item) => item.name === 'voice_settings_update').map((item) => item.args.settings)

describe('Ajustes › Conversación', () => {
  it('dice que hay que actualizar cuando el Engine no trae voz', async () => {
    engine(false)
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    await screen.findByTestId('conversation-unsupported')
    expect(screen.getByText(/Actualízala para usarla/)).toBeTruthy()
  })

  it('empieza apagada, enciende y sin conexión ofrece crearla en Proveedores', async () => {
    engine()
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    const toggle = await screen.findByRole('switch', { name: 'Conversación por voz' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect((screen.getByTestId('conversation-price')).textContent).toContain('US$0.05 por minuto hablando · US$0.02 por minuto en espera')
    expect((screen.getByTestId('conversation-usage')).textContent).toContain('US$0.12')
    await userEvent.click(toggle)
    await waitFor(() => expect(updates()).toContainEqual({ enabled: true }))
    await waitFor(() => expect(useConversationAvailability.getState().enabled).toBe(true))
    await userEvent.click(screen.getByRole('button', { name: /Agregar en Proveedores/ }))
    expect(useUIStore.getState().settingsSection).toBe('providers')
  })

  it('elige conexión, voz, cerebro y tope; un tope inválido no se guarda', async () => {
    layer = { ...LAYER, connections: [{ id: 'prv_1', name: 'openai' }] }
    engine()
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    await userEvent.click(await screen.findByTestId('conversation-connection'))
    await userEvent.click(await screen.findByRole('menuitem', { name: /openai/ }))
    await waitFor(() => expect(updates()).toContainEqual({ provider_id: 'prv_1' }))
    await userEvent.click(screen.getByTestId('conversation-voice'))
    await userEvent.click(await screen.findByRole('menuitem', { name: /luciernaga/ }))
    await waitFor(() => expect(updates()).toContainEqual({ voice: 'luciernaga' }))
    // El cerebro se elige con el selector de modelos de la app: con búsqueda y sin
    // los modelos que no conversan (voz, embeddings).
    const brain = within(screen.getByTestId('conversation-brain'))
    expect(brain.getByRole('button', { name: /El modelo de cada chat/ })).toBeTruthy()
    await userEvent.click(brain.getByRole('button', { name: /El modelo de cada chat/ }))
    expect(screen.getByPlaceholderText('Buscar modelos…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /tts-1/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /text-embedding/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /deepseek/ }))
    await waitFor(() => expect(updates()).toContainEqual({ brain_model_id: 'mdl_1' }))
    await userEvent.click(await screen.findByRole('button', { name: /Usar el de cada chat/ }))
    await waitFor(() => expect(updates()).toContainEqual({ brain_model_id: null, brain_reasoning: null }))
    const cap = screen.getByLabelText('Tope de gasto por día')
    await userEvent.type(cap, '0')
    await userEvent.tab()
    expect(updates().some((item) => 'daily_cap_usd' in (item as object))).toBe(false)
    await userEvent.clear(cap)
    await userEvent.type(cap, '2,5')
    await userEvent.tab()
    await waitFor(() => expect(updates()).toContainEqual({ daily_cap_usd: 2.5 }))
  })

  it('diseña una voz con la descripción y la deja elegida', async () => {
    settings = { ...SETTINGS, provider_id: 'prv_1' }
    layer = { ...LAYER, connections: [{ id: 'prv_1', name: 'openai' }] }
    engine()
    bridge.mockCommand('voice_voice_design', (args) => ({ id: 'voice_abc', name: args.name }))
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    await userEvent.click(await screen.findByText('Diseñar una voz'))
    await userEvent.type(screen.getByLabelText('Nombre de la voz'), 'Cálida')
    await userEvent.type(screen.getByLabelText('Descripción'), 'tranquila')
    await userEvent.click(screen.getByRole('button', { name: /Crear y usar/ }))
    await waitFor(() => expect(updates()).toContainEqual({ voice: { id: 'voice_abc' } }))
    await waitFor(() => expect(screen.getByTestId('conversation-voice').textContent).toContain('Voz diseñada (voice_abc)'))
  })
  it('propone la descripción desde el Soul y se puede editar antes de crear', async () => {
    settings = { ...SETTINGS, provider_id: 'prv_1' }
    layer = { ...LAYER, connections: [{ id: 'prv_1', name: 'openai' }] }
    engine()
    bridge.mockCommand('voice_voice_suggest', (args) => {
      expect(args).toEqual({ language: 'es' })
      return { description: 'Una voz joven y cálida, con calma.' }
    })
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    await userEvent.click(await screen.findByText('Diseñar una voz'))
    await userEvent.click(screen.getByRole('button', { name: /Proponer desde el Soul/ }))
    await waitFor(() => expect((screen.getByLabelText('Descripción') as HTMLTextAreaElement).value).toBe('Una voz joven y cálida, con calma.'))
  })

  it('ElevenLabs: la llave se guarda aquí, no se vuelve a mostrar y abre las voces de la cuenta', async () => {
    settings = { ...SETTINGS, layer: 'elevenlabs', model: 'eleven_flash_v2_5', voice: '' }
    layer = { ...ELEVEN }
    engine()
    bridge.mockCommand('voice_key_set', (args) => {
      expect(args).toEqual({ layer: 'elevenlabs', api_key: 'sk_test_123' })
      layer = { ...ELEVEN, connections: [{ id: 'key:elevenlabs', name: 'ElevenLabs' }] }
      settings = { ...settings, provider_id: 'key:elevenlabs' }
      return { layer: 'elevenlabs', has_key: true }
    })
    bridge.mockCommand('voice_voices_list', () => ({
      voices: [
        { id: 'aB3dE5fG7hJ9kL1mN2pQ', name: 'Lucía', category: 'premade', labels: { accent: 'latino', gender: 'female' }, has_preview: true },
        { id: 'zZ9yY8xX7wW6vV5uU4tT', name: 'Mi voz', category: 'cloned', labels: {}, has_preview: false },
      ],
    }))
    bridge.mockCommand('voice_voices_preview', () => ({ mime: 'audio/mpeg', data: 'AAAA' }))
    const play = vi.fn(async () => {})
    vi.stubGlobal('Audio', class { onended: unknown = null; play = play; pause = vi.fn(); constructor(readonly src: string) {} })
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    // Sin llave no hay conexión que elegir en Proveedores ni voces que mostrar.
    expect(await screen.findByTestId('conversation-voices-need-key')).toBeTruthy()
    expect(screen.queryByTestId('conversation-no-connection')).toBeNull()
    expect(screen.getByTestId('conversation-price').textContent).toContain('US$0.08 por minuto de llamada')
    await userEvent.type(screen.getByTestId('conversation-key-input'), 'sk_test_123')
    await userEvent.click(screen.getByTestId('conversation-key-save'))
    await screen.findByTestId('conversation-key-saved')
    expect(document.body.textContent).not.toContain('sk_test_123')
    await userEvent.click(await screen.findByTestId('conversation-voice'))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Lucía/ }))
    await waitFor(() => expect(updates()).toContainEqual({ voice: { id: 'aB3dE5fG7hJ9kL1mN2pQ', name: 'Lucía' } }))
    await userEvent.click(await screen.findByTestId('conversation-voice-preview'))
    await waitFor(() => expect(play).toHaveBeenCalled())
    expect(bridge.calls.find((item) => item.name === 'voice_voices_preview')?.args).toEqual({ layer: 'elevenlabs', voice_id: 'aB3dE5fG7hJ9kL1mN2pQ' })
  })
})

describe('Ajustes › Conversación › Notas de voz', () => {
  const NOTES = { source: 'conversation', provider_id: null, voice: null, model: null }
  const NOTES_CATALOG = { sources: ['conversation', 'openai', 'elevenlabs'], openai_voices: ['alloy', 'cedar', 'marin'], openai_default_voice: 'marin', elevenlabs_default_model: 'eleven_multilingual_v2' }
  const SAVED_ELEVEN = { ...ELEVEN, connections: [{ id: 'key:elevenlabs', name: 'ElevenLabs' }] }
  const notesUpdates = () => updates().filter((item) => typeof item === 'object' && item !== null && 'notes' in item).map((item) => (item as { notes: unknown }).notes)

  it('sin el Engine nuevo no aparece', async () => {
    engine()
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    await screen.findByTestId('conversation-settings')
    expect(screen.queryByTestId('conversation-notes')).toBeNull()
  })

  it('ElevenLabs solo para las notas: voz de la biblioteca, modelo de la cuenta y una prueba', async () => {
    settings = { ...SETTINGS, notes: { ...NOTES } }
    engine()
    bridge.mockCommand('voice_catalog_get', () => ({ layers: [layer, SAVED_ELEVEN], notes: NOTES_CATALOG }))
    bridge.mockCommand('voice_voices_list', () => ({
      voices: [{ id: 'aB3dE5fG7hJ9kL1mN2pQ', name: 'Lucía', category: 'premade', labels: {}, has_preview: false }],
      models: [{ id: 'eleven_v3', name: 'Eleven v3' }],
    }))
    bridge.mockCommand('voice_notes_test', () => ({ mime: 'audio/ogg', data: 'T2dnUw==', voice: 'Lucía' }))
    const sources: string[] = []
    const play = vi.fn(async () => {})
    vi.stubGlobal('Audio', class { onended: unknown = null; play = play; pause = vi.fn(); constructor(readonly src: string) { sources.push(src) } })
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    await userEvent.click(await screen.findByTestId('conversation-notes-source'))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'ElevenLabs' }))
    await waitFor(() => expect(notesUpdates()).toContainEqual({ source: 'elevenlabs', provider_id: null, voice: null, model: null }))
    // Las llamadas siguen en su capa: solo cambian las notas.
    expect(settings.layer).toBe('gpt-live')
    await userEvent.click(await screen.findByTestId('conversation-notes-voice'))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Lucía/ }))
    await waitFor(() => expect(notesUpdates()).toContainEqual({ source: 'elevenlabs', provider_id: null, voice: { id: 'aB3dE5fG7hJ9kL1mN2pQ', name: 'Lucía' }, model: null }))
    await userEvent.click(await screen.findByTestId('conversation-notes-model'))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Eleven v3/ }))
    await waitFor(() => expect(notesUpdates().at(-1)).toMatchObject({ model: 'eleven_v3' }))
    await userEvent.click(screen.getByTestId('conversation-notes-test'))
    await waitFor(() => expect(play).toHaveBeenCalled())
    expect(bridge.calls.find((item) => item.name === 'voice_notes_test')?.args).toEqual({ language: 'es' })
    expect(sources).toContain('data:audio/ogg;base64,T2dnUw==')
  })

  it('OpenAI solo para las notas: su conexión y una de sus voces', async () => {
    settings = { ...SETTINGS, notes: { ...NOTES } }
    layer = { ...LAYER, connections: [{ id: 'prv_1', name: 'openai' }] }
    engine()
    bridge.mockCommand('voice_catalog_get', () => ({ layers: [layer, ELEVEN], notes: NOTES_CATALOG }))
    bridge.mockCommand('voice_settings_update', (args) => {
      const patch = args.settings as Partial<VoiceSettings>
      // El Engine completa la conexión y la voz por defecto.
      const notes = patch.notes ? { ...patch.notes, provider_id: (patch.notes as { provider_id: string | null }).provider_id ?? 'prv_1', voice: (patch.notes as { voice: unknown }).voice ?? 'marin' } : settings.notes
      settings = { ...settings, ...patch, notes }
      return settings
    })
    render(<I18nProvider lang="es"><ConversationSettings models={MODELS} /></I18nProvider>)
    await userEvent.click(await screen.findByTestId('conversation-notes-source'))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'OpenAI' }))
    expect(await screen.findByTestId('conversation-notes-connection')).toBeTruthy()
    await userEvent.click(screen.getByTestId('conversation-notes-voice'))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'cedar' }))
    await waitFor(() => expect(notesUpdates().at(-1)).toEqual({ source: 'openai', provider_id: 'prv_1', voice: 'cedar', model: null }))
  })
})

describe('El botón de llamada', () => {
  it('no aparece con la voz apagada', async () => {
    engine()
    render(<I18nProvider lang="es"><CallButton sessionId="ses_a" /></I18nProvider>)
    await waitFor(() => expect(useConversationAvailability.getState().loaded).toBe(true))
    expect(screen.queryByTestId('call-button')).toBeNull()
  })

  it('sin conexión lleva a Ajustes › Conversación', async () => {
    settings = { ...SETTINGS, enabled: true }
    engine()
    render(<I18nProvider lang="es"><CallButton sessionId="ses_a" /></I18nProvider>)
    await userEvent.click(await screen.findByRole('button', { name: 'Configura la conversación por voz' }))
    expect(useUIStore.getState().settingsSection).toBe('conversation')
  })

  it('con otra llamada abierta queda apagado', async () => {
    settings = { ...SETTINGS, enabled: true, provider_id: 'prv_1' }
    engine()
    useCallStore.setState({ phase: 'active', sessionId: 'ses_b', call: call('active', { session_id: 'ses_b' }) })
    render(<I18nProvider lang="es"><CallButton sessionId="ses_a" /></I18nProvider>)
    expect((await screen.findByRole('button', { name: 'Ya hay una llamada abierta' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('Lo que se ve de la llamada', () => {
  it('el subtítulo junta las piezas seguidas del mismo hablante', () => {
    expect(liveCaption([fragment(1, 'user', 'revisa '), fragment(2, 'assistant', 'Ya '), fragment(3, 'assistant', 'la reviso.')])).toEqual({ speaker: 'assistant', text: 'Ya la reviso.' })
    expect(liveCaption([])).toBeNull()
  })

  it('la barra dice con quién, qué hace, el subtítulo y lo que cuesta', () => {
    usePresenceStore.setState({ sessionId: 'ses_a' })
    useCallStore.setState({ phase: 'active', sessionId: 'ses_a', call: call('active'), speaking: true, costUsd: 0.07, fragments: [fragment(1, 'assistant', 'Aquí estoy.')] })
    render(<I18nProvider lang="es"><CallBar /></I18nProvider>)
    expect((screen.getByTestId('call-bar')).textContent).toContain('Presencia')
    expect((screen.getByTestId('call-bar')).textContent).toContain('Hablando')
    expect((screen.getByTestId('call-caption')).textContent).toContain('Aquí estoy.')
    expect((screen.getByTestId('call-cost')).textContent).toContain('US$0.07')
  })

  it('un error se dice en el idioma de la app y lleva a Ajustes', async () => {
    useCallStore.setState({ phase: 'error', error: { key: 'conversation.error.microphone' } })
    render(<I18nProvider lang="es"><CallBar /></I18nProvider>)
    expect((screen.getByRole('alert')).textContent).toContain('No se pudo usar el micrófono')
    await userEvent.click(screen.getByRole('button', { name: /Ajustes/ }))
    expect(useUIStore.getState().settingsSection).toBe('conversation')
    expect(useCallStore.getState().phase).toBe('idle')
  })
})

describe('Presencia en una llamada', () => {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)
  const input = (extra: Partial<OrbViewInput> = {}): OrbViewInput => ({
    presence: { enabled: true, sessionId: 'ses_p' }, timelines: {}, threads: {}, busySessions: new Set(), approvals: [],
    unread: null, lang: 'es', calm: false, dictation: false, t, ...extra,
  })
  const voice = (extra = {}) => ({ available: true, sessionId: 'ses_p', live: true, speaking: false, caption: null, ...extra })

  it('escucha cuando calla y habla cuando su voz suena, con el subtítulo', () => {
    expect(buildOrbView(input({ voice: voice() }))).toMatchObject({ state: 'listening', pill: 'Te escucho…', call: 'live' })
    expect(buildOrbView(input({ voice: voice({ speaking: true, caption: 'Ya está.' }) }))).toMatchObject({ state: 'speaking', pill: 'Ya está.' })
  })

  it('una llamada con otro chat no la pone a escuchar; sin llamada ofrece llamar', () => {
    expect(buildOrbView(input({ voice: voice({ sessionId: 'ses_x' }) }))).toMatchObject({ state: 'idle', call: 'ready' })
    expect(buildOrbView(input({ voice: { ...voice(), live: false, sessionId: null, available: false } }))).toMatchObject({ call: 'off' })
  })

  it('mientras trabaja y calla, se ve el trabajo', () => {
    expect(buildOrbView(input({ busySessions: new Set(['ses_p']), voice: voice() })).state).toBe('thinking')
  })

  it('la escena pone el subtítulo en su línea', () => {
    expect(sceneFromOrb({ presence: true, state: 'speaking', pill: 'Hola', busy: false }, t)).toEqual({ state: 'speaking', line: 'Hola', tone: 'live', voice: true })
    expect(sceneFromOrb({ presence: true, state: 'listening', pill: null, busy: false }, t).line).toBe('Te escucho')
  })
})

describe('Una llamada de punta a punta (audio falso)', () => {
  function fakeMedia() {
    const track = { enabled: true, onended: null as null | (() => void), stop: vi.fn() }
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
    const channel = { readyState: 'open' }
    class Peer {
      connectionState = 'new'
      ontrack: unknown = null
      onconnectionstatechange: unknown = null
      createDataChannel = vi.fn(() => channel)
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
    return { track }
  }

  it('abre con la oferta, conecta, oye lo que se dice y cuelga', async () => {
    const { track } = fakeMedia()
    bridge.mockCommand('voice_call_start', (args) => {
      expect(args).toMatchObject({ session_id: 'ses_a', sdp: 'v=0 offer', language: 'es' })
      return call('connecting')
    })
    bridge.mockCommand('voice_call_signaling_get', () => ({ call: call('connecting'), sdp: 'v=0 answer' }))
    bridge.mockCommand('voice_call_client_ready', () => call('active'))
    bridge.mockCommand('voice_call_hang_up', () => call('closing'))
    bridge.mockCommand('voice_call_control', () => call('active'))
    await callController.start('ses_a', { presence: true })
    expect(useCallStore.getState()).toMatchObject({ phase: 'active', presence: true })
    expect(track.enabled).toBe(true)
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'voice.transcript.updated', payload: fragment(1, 'user', 'hola') as unknown as Record<string, unknown> } as never))
    expect(useCallStore.getState().fragments.map((item) => item.text)).toEqual(['hola'])
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'voice.usage.updated', payload: { call_id: 'voice_1', cost_usd: 0.03 } } as never))
    expect(useCallStore.getState().costUsd).toBe(0.03)
    await callController.hangUp()
    expect(useCallStore.getState().phase).toBe('idle')
    expect(track.stop).toHaveBeenCalled()
    expect(bridge.calls.map((item) => item.name)).toContain('voice_call_hang_up')
  })

  it('ElevenLabs: abre el socket firmado, pasa al Engine lo que no es audio y obedece lo que contesta', async () => {
    settings = { ...SETTINGS, layer: 'elevenlabs', provider_id: 'key:elevenlabs', voice: '' }
    layer = { ...ELEVEN, connections: [{ id: 'key:elevenlabs', name: 'ElevenLabs' }] }
    engine()
    const track = { enabled: true, onended: null as null | (() => void), stop: vi.fn() }
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
    const node = () => ({ connect: vi.fn(), disconnect: vi.fn() })
    const started: number[] = []
    let processor: { onaudioprocess: null | ((event: unknown) => void) } | null = null
    class Context {
      currentTime = 0
      destination = {}
      resume = vi.fn(async () => {})
      close = vi.fn(async () => {})
      createAnalyser() {
        return { ...node(), fftSize: 32, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0) }
      }
      createMediaStreamSource() {
        return node()
      }
      createGain() {
        return { ...node(), gain: { value: 1 } }
      }
      createScriptProcessor() {
        processor = { ...node(), onaudioprocess: null }
        return processor
      }
      createBuffer(_channels: number, length: number, rate: number) {
        return { duration: length / rate, copyToChannel: vi.fn() }
      }
      createBufferSource() {
        return { ...node(), buffer: null, onended: null, start: (at: number) => started.push(at), stop: vi.fn() }
      }
    }
    class FakeSocket {
      static OPEN = 1
      static CONNECTING = 0
      static last: FakeSocket | null = null
      readyState = 0
      sent: Record<string, unknown>[] = []
      onopen: null | (() => void) = null
      onmessage: null | ((event: { data: string }) => void) = null
      onerror: null | (() => void) = null
      onclose: null | ((event: { code: number }) => void) = null
      constructor(readonly url: string) {
        FakeSocket.last = this
      }
      send(text: string) {
        this.sent.push(JSON.parse(text))
      }
      close(code: number) {
        this.readyState = 3
        queueMicrotask(() => this.onclose?.({ code }))
      }
      open() {
        this.readyState = 1
        this.onopen?.()
      }
      server(data: Record<string, unknown>) {
        this.onmessage?.({ data: JSON.stringify(data) })
      }
    }
    vi.stubGlobal('AudioContext', Context)
    vi.stubGlobal('WebSocket', FakeSocket)
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn(async () => stream) } })
    const url = 'wss://api.elevenlabs.io/v1/convai/conversation?agent_id=a&conversation_signature=s'
    const initiation = { type: 'conversation_initiation_client_data', conversation_config_override: { agent: { language: 'es' } } }
    bridge.mockCommand('voice_call_start', (args) => {
      expect(args).toEqual({ request_id: expect.any(String), session_id: 'ses_a', language: 'es' })
      return call('connecting', { layer: 'elevenlabs' })
    })
    bridge.mockCommand('voice_call_signaling_get', () => ({ call: call('connecting'), sdp: null, url, initiation }))
    bridge.mockCommand('voice_call_client_ready', () => call('active'))
    bridge.mockCommand('voice_call_relay', (args) => ({ taken: (args.events as unknown[]).length }))
    bridge.mockCommand('voice_call_hang_up', () => call('closing'))
    bridge.mockCommand('voice_call_control', () => call('active'))
    const relayed = () => bridge.calls.filter((item) => item.name === 'voice_call_relay').flatMap((item) => item.args.events as Array<Record<string, unknown>>)

    const starting = callController.start('ses_a')
    await waitFor(() => expect(FakeSocket.last?.url).toBe(url))
    const ws = FakeSocket.last!
    ws.open()
    expect(ws.sent[0]).toEqual(initiation)
    ws.server({ type: 'conversation_initiation_metadata', conversation_initiation_metadata_event: { conversation_id: 'conv_1', agent_output_audio_format: 'pcm_16000' } })
    await starting
    expect(useCallStore.getState().phase).toBe('active')
    // El inicio llega al Engine antes de que la app diga que está lista.
    const names = bridge.calls.map((item) => item.name)
    expect(names.indexOf('voice_call_relay')).toBeLessThan(names.indexOf('voice_call_client_ready'))
    expect(relayed()[0]).toMatchObject({ type: 'conversation_initiation_metadata' })

    // El micrófono sale como PCM; el audio de la voz se encola y no va al Engine.
    processor!.onaudioprocess!({ inputBuffer: { getChannelData: () => new Float32Array(4) } })
    expect(ws.sent.some((message) => typeof message.user_audio_chunk === 'string')).toBe(true)
    ws.server({ type: 'audio', audio_event: { audio_base_64: 'AAAAAAAAAAA=', event_id: 1 } })
    ws.server({ type: 'audio', audio_event: { audio_base_64: 'AAAAAAAAAAA=', event_id: 2 } })
    expect(started.length).toBe(2)
    expect(started[1]).toBeGreaterThan(started[0])
    ws.server({ type: 'ping', ping_event: { event_id: 7 } })
    expect(ws.sent).toContainEqual({ type: 'pong', event_id: 7 })
    ws.server({ type: 'client_tool_call', client_tool_call: { tool_name: 'delegate', tool_call_id: 't1', parameters: { request: 'revisa el PR' } } })
    await waitFor(() => expect(relayed().map((event) => event.type)).toContain('client_tool_call'))
    expect(relayed().some((event) => event.type === 'audio' || event.type === 'ping')).toBe(false)

    // Lo que el Engine contesta va al socket; lo de la app (silencio, colgar) se hace aquí.
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'voice.call.relay', payload: { call_id: 'voice_1', messages: [{ type: 'client_tool_result', tool_call_id: 't1', result: 'Listo.', is_error: false }] } } as never))
    expect(ws.sent).toContainEqual({ type: 'client_tool_result', tool_call_id: 't1', result: 'Listo.', is_error: false })
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'voice.call.relay', payload: { call_id: 'voice_1', messages: [{ type: 'rinari.mute' }] } } as never))
    const before = ws.sent.length
    processor!.onaudioprocess!({ inputBuffer: { getChannelData: () => new Float32Array(4) } })
    expect(ws.sent.length).toBe(before)
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'voice.call.relay', payload: { call_id: 'voice_other', messages: [{ type: 'rinari.close' }] } } as never))
    expect(ws.readyState).toBe(1)
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'voice.call.relay', payload: { call_id: 'voice_1', messages: [{ type: 'rinari.close' }] } } as never))
    expect(ws.readyState).toBe(3)
    await waitFor(() => expect(relayed()).toContainEqual({ type: 'session.closed', reason: 'closed' }))
    // Un cierre normal no es un error: el Engine cuenta cómo terminó.
    expect(useCallStore.getState().phase).toBe('active')
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'voice.call.updated', payload: call('closed') as unknown as Record<string, unknown> } as never))
    await waitFor(() => expect(useCallStore.getState().phase).toBe('idle'))
    expect(track.stop).toHaveBeenCalled()
  })

  it('ElevenLabs: una URL que no es de la capa no se abre', async () => {
    settings = { ...SETTINGS, layer: 'elevenlabs', provider_id: 'key:elevenlabs', voice: '' }
    layer = { ...ELEVEN, connections: [{ id: 'key:elevenlabs', name: 'ElevenLabs' }] }
    engine()
    const track = { enabled: true, onended: null, stop: vi.fn() }
    const node = () => ({ connect: vi.fn(), disconnect: vi.fn() })
    vi.stubGlobal('AudioContext', class {
      resume = vi.fn(async () => {})
      close = vi.fn(async () => {})
      destination = {}
      createAnalyser = () => ({ ...node(), fftSize: 32, getFloatTimeDomainData: vi.fn() })
      createMediaStreamSource = () => node()
    })
    const opened = vi.fn()
    vi.stubGlobal('WebSocket', class { static OPEN = 1; constructor() { opened() } })
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn(async () => ({ getAudioTracks: () => [track], getTracks: () => [track] })) } })
    bridge.mockCommand('voice_call_start', () => call('connecting'))
    bridge.mockCommand('voice_call_signaling_get', () => ({ call: call('connecting'), sdp: null, url: 'wss://evil.example/socket', initiation: {} }))
    bridge.mockCommand('voice_call_hang_up', () => call('closing'))
    await callController.start('ses_a')
    expect(opened).not.toHaveBeenCalled()
    expect(useCallStore.getState()).toMatchObject({ phase: 'error', error: { key: 'conversation.error.connection' } })
    expect(bridge.calls.map((item) => item.name)).toContain('voice_call_hang_up')
  })

  it('sin micrófono se dice, y no se abre nada en el Engine', async () => {
    vi.stubGlobal('RTCPeerConnection', class {})
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn(async () => { throw new Error('denied') }) } })
    await callController.start('ses_a')
    expect(useCallStore.getState()).toMatchObject({ phase: 'error', error: { key: 'conversation.error.microphone' } })
    expect(bridge.calls.map((item) => item.name)).not.toContain('voice_call_start')
  })

  it('una negativa del Engine llega con su motivo, en español', async () => {
    fakeMedia()
    bridge.mockCommand('voice_call_start', () => {
      throw Object.assign(new Error('Voice conversation is off'), { code: 'INVALID_USAGE', details: { reason: 'voice_off' } })
    })
    await callController.start('ses_a')
    expect(useCallStore.getState().phase).toBe('error')
    expect(useCallStore.getState().error?.text).toContain('Enciéndela en Ajustes')
  })
})

describe('Por qué se cortó', () => {
  it('el motivo del Engine se dice en el idioma de la app; uno nuevo queda con su frase', () => {
    expect(failureText({ reason: 'unreachable', detail: 'The voice service could not be reached.' })).toBe(
      'No se pudo llegar a la capa de voz. Revisa tu conexión a internet y vuelve a intentarlo.',
    )
    // Un servicio caído o saturado no manda a revisar la llave.
    expect(failureText({ reason: 'unavailable', detail: 'The voice service is busy or unavailable right now (HTTP 503).' })).toBe(
      'La capa de voz está saturada o caída en este momento. Prueba otra vez en un rato.',
    )
    expect(failureText({ reason: 'key', detail: "The voice service refused the connection's key (HTTP 401)." })).toContain('Ajustes › Proveedores')
    expect(failureText({ reason: 'credits', detail: 'The voice service account has no credits left (HTTP 429).' })).toContain('sin créditos')
    useUIStore.setState({ lang: 'en' })
    expect(failureText({ reason: 'rejected', detail: 'The voice service rejected the request (HTTP 400).' })).toContain('did not accept the request')
    expect(failureText({ reason: 'rejected', detail: 'The voice service rejected the request (HTTP 400).' })).not.toContain('Providers')
    expect(failureText({ reason: 'layer_key', detail: 'The voice layer refused its key or has no credits (HTTP 401).' })).toContain('Settings › Conversation')
    expect(failureText({ reason: 'brand-new', detail: 'Something new.' })).toBe('Something new.')
    expect(failureText({ reason: null, detail: null })).toBeUndefined()
  })
})

describe('Qué modelos conversan', () => {
  it('los selectores no ofrecen embeddings, voz, imagen, moderación ni tiempo real', async () => {
    const { isChatModel } = await import('../../lib/modelDisplay')
    for (const id of ['text-embedding-3-small', 'tts-1-hd', 'gpt-4o-mini-tts', 'whisper-1', 'gpt-4o-transcribe', 'dall-e-3', 'gpt-image-1', 'omni-moderation-latest', 'gpt-realtime', 'gpt-live-1.1', 'nomic-embed-text', 'davinci-002']) {
      expect(isChatModel({ provider_model_id: id }), id).toBe(false)
    }
    for (const id of ['gpt-5.5', 'claude-opus-5-5', 'deepseek-v4.1-flash', 'gpt-4o', 'gpt-4o-audio-preview', 'llama3.1:8b', 'o4-mini', 'muse-ember-1.1-free']) {
      expect(isChatModel({ provider_model_id: id }), id).toBe(true)
    }
  })
})
