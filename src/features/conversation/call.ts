import { create } from 'zustand'
import { platform, type Unsubscribe } from '../../platform'
import { hasTranslation, translate } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import type { VoiceCall, VoiceFragment } from '../../types/protocol.generated'
import { ENDED_STATES, voiceApi } from './api'
import { remoteEngineOf } from './availability'
import type { MissingConnection } from '../library/library'
import { LayerSocket } from './layerSocket'
import { missingVoiceKey } from './remoteVoice'

/**
 * Una llamada de voz con un chat (idea-conversacion.md §4). La app solo lleva
 * el audio: WebRTC con GPT-Live, o el WebSocket firmado de la capa con
 * ElevenLabs (layerSocket.ts). La llave, el control de la llamada, lo que se
 * dijo y el costo son del Engine. Una llamada a la vez.
 */
export type CallPhase = 'idle' | 'connecting' | 'active' | 'ending' | 'error'

/** Errores que nacen en la app; los del Engine llegan ya como texto. */
export type CallErrorKey =
  | 'conversation.error.microphone'
  | 'conversation.error.connection'
  | 'conversation.error.timeout'
  | 'conversation.error.playback'
  | 'conversation.error.unsupported'
  | 'conversation.error.voiceKey'
  | 'conversation.error.voiceKeyNowhere'

export interface CallState {
  phase: CallPhase
  sessionId: string | null
  /** La llamada es con Presencia: el orbe y su escena la muestran. */
  presence: boolean
  call: VoiceCall | null
  muted: boolean
  /** Lo que se dijo en esta llamada, en orden. */
  fragments: VoiceFragment[]
  /** La voz está sonando ahora (nivel de salida). */
  speaking: boolean
  /** El dueño está hablando ahora (nivel de entrada). */
  hearing: boolean
  costUsd: number
  error: {
    key?: CallErrorKey
    text?: string
    /** La conexión de voz que le falta al entorno donde vive la conversación, para copiarla allí. */
    copy?: MissingConnection
    /** Dónde vive la conversación (para el aviso). */
    where?: string
  } | null
}

const INITIAL: CallState = {
  phase: 'idle', sessionId: null, presence: false, call: null, muted: false,
  fragments: [], speaking: false, hearing: false, costUsd: 0, error: null,
}

export const useCallStore = create<CallState>(() => ({ ...INITIAL }))

/** Por encima de esto hay voz, no ruido de fondo (RMS de -38 dB aprox.). */
const LEVEL = 0.012
/** Silencio tras la última palabra del dueño para darla por terminada. */
const SPEECH_END_MS = 800
const HEARTBEAT_MS = 5000
const CONNECT_MS = 20_000
const KEEP_FRAGMENTS = 400

class CallError extends Error {
  constructor(readonly key: CallErrorKey) {
    super(key)
  }
}

/** El Engine terminó la llamada antes de conectar; el texto ya va en el idioma de la app. */
class CallEnded extends Error {}

/** Cómo lleva el audio la capa elegida; sin poder leerlo, WebRTC. */
async function layerMedia(engine?: string): Promise<'webrtc' | 'websocket'> {
  try {
    const [settings, catalog] = await Promise.all([voiceApi.settings(engine), voiceApi.catalog(engine)])
    const layer = catalog.layers.find((item) => item.id === settings.layer) as { media?: string } | undefined
    return layer?.media === 'websocket' ? 'websocket' : 'webrtc'
  } catch {
    return 'webrtc'
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class CallController {
  private peer: RTCPeerConnection | null = null
  private socket: LayerSocket | null = null
  private stream: MediaStream | null = null
  private output: HTMLAudioElement | null = null
  private context: AudioContext | null = null
  private inputMeter: AnalyserNode | null = null
  private outputMeter: AnalyserNode | null = null
  private request = ''
  /**
   * El Engine donde vive la conversación llamada, si no es el de esta PC
   * (Presencia en el servidor): allí se arma y se controla la llamada.
   */
  private engine: string | undefined = undefined
  private generation = 0
  private unsubs: Unsubscribe[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  private heartbeatAt = 0
  private speechPending = false
  private lastTranscriptAt = 0
  private lastSoundAt = 0

  levels(): { input: number; output: number } {
    const read = (node: AnalyserNode | null) => {
      if (!node) return 0
      const samples = new Float32Array(node.fftSize)
      node.getFloatTimeDomainData(samples)
      let sum = 0
      for (const value of samples) sum += value * value
      return Math.sqrt(sum / samples.length)
    }
    return { input: read(this.inputMeter), output: read(this.outputMeter) }
  }

  /** Llama al chat. Si ya hay una llamada, no hace nada. */
  async start(sessionId: string, options: { presence?: boolean } = {}): Promise<void> {
    if (!['idle', 'error'].includes(useCallStore.getState().phase)) return
    const generation = ++this.generation
    const check = () => {
      if (generation !== this.generation) throw new Error('cancelled')
    }
    const request = (this.request = crypto.randomUUID())
    const engine = (this.engine = remoteEngineOf(sessionId))
    useCallStore.setState({ ...INITIAL, phase: 'connecting', sessionId, presence: options.presence === true })
    try {
      if (engine) {
        // Las claves no viajan con la biblioteca: si al servidor le falta la de
        // la voz, se dice antes de abrir el micrófono y se ofrece copiarla.
        const missing = await missingVoiceKey(engine, translate(useUIStore.getState().lang, 'servers.thisComputer')).catch(() => null)
        check()
        if (missing) {
          await this.stop({ key: missing.sources.length ? 'conversation.error.voiceKey' : 'conversation.error.voiceKeyNowhere', copy: missing.sources.length ? missing : undefined, where: missing.where }, false)
          return
        }
      }
      const media = await layerMedia(engine)
      check()
      if (!navigator.mediaDevices?.getUserMedia) throw new CallError('conversation.error.unsupported')
      if (media === 'webrtc' && typeof RTCPeerConnection === 'undefined') throw new CallError('conversation.error.unsupported')
      if (media === 'websocket' && typeof WebSocket === 'undefined') throw new CallError('conversation.error.unsupported')
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        })
      } catch {
        throw new CallError('conversation.error.microphone')
      }
      if (generation !== this.generation) {
        stream.getTracks().forEach((track) => track.stop())
        check()
      }
      this.stream = stream
      if (media === 'websocket') {
        await this.startSocket(sessionId, request, stream, check, generation)
        return
      }
      this.context = new AudioContext()
      await this.context.resume().catch(() => {})
      this.inputMeter = this.context.createAnalyser()
      this.context.createMediaStreamSource(stream).connect(this.inputMeter)

      const peer = (this.peer = new RTCPeerConnection())
      // GPT-Live negocia un canal de datos; la app no envía nada por él.
      const channel = peer.createDataChannel('oai-events')
      this.output = new Audio()
      this.output.autoplay = true
      peer.ontrack = (event) => {
        const remote = event.streams[0] ?? new MediaStream([event.track])
        if (this.output) {
          this.output.srcObject = remote
          void this.output.play().catch(() => this.fail({ key: 'conversation.error.playback' }))
        }
        if (this.context) {
          this.outputMeter = this.context.createAnalyser()
          this.context.createMediaStreamSource(remote).connect(this.outputMeter)
        }
      }
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') this.fail({ key: 'conversation.error.connection' })
      }
      // El micrófono se abre cuando la voz ya puede oír: nada se pierde ni se cobra antes.
      stream.getAudioTracks().forEach((track) => {
        track.enabled = false
        track.onended = () => this.fail({ key: 'conversation.error.microphone' })
      })
      peer.addTrack(stream.getAudioTracks()[0], stream)

      this.unsubs.push(await platform().events.onEngineEvent(({ event, payload }) => this.onEvent(event, payload)))
      const offer = await peer.createOffer()
      await peer.setLocalDescription(offer)
      check()
      const call = await voiceApi.start({ request_id: request, session_id: sessionId, sdp: offer.sdp ?? '', language: useUIStore.getState().lang }, engine)
      if (generation !== this.generation) {
        await voiceApi.hangUp(call.id, request, engine).catch(() => {})
        return
      }
      useCallStore.setState({ call })
      const deadline = Date.now() + CONNECT_MS
      for (;;) {
        check()
        const signal = await voiceApi.signaling(call.id, request, engine)
        check()
        if (signal.sdp) {
          await peer.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
          break
        }
        if (ENDED_STATES.has(signal.call.state)) throw new CallEnded(failureText(signal.call) ?? '')
        if (Date.now() > deadline) throw new CallError('conversation.error.timeout')
        await wait(150)
      }
      while (channel.readyState !== 'open') {
        check()
        if (Date.now() > deadline) throw new CallError('conversation.error.timeout')
        await wait(50)
      }
      useCallStore.setState({ call: await voiceApi.ready(call.id, request, engine) })
      check()
      stream.getAudioTracks().forEach((track) => {
        track.enabled = true
      })
      useCallStore.setState({ phase: 'active' })
      this.timer = setInterval(() => this.tick(), 100)
    } catch (error) {
      if (generation !== this.generation) return
      if (error instanceof CallError) await this.stop({ key: error.key })
      else if (error instanceof CallEnded) await this.stop({ text: error.message || undefined, key: error.message ? undefined : 'conversation.error.connection' })
      else await this.stop({ text: commandMessage(error) || undefined, key: commandMessage(error) ? undefined : 'conversation.error.connection' })
    }
  }

  /**
   * Una capa con su propio WebSocket (ElevenLabs): el Engine prepara el agente y
   * firma la URL; la app abre el socket con el primer mensaje que el Engine
   * armó, y el micrófono se abre cuando la llamada ya está lista.
   */
  private async startSocket(sessionId: string, request: string, stream: MediaStream, check: () => void, generation: number): Promise<void> {
    // La capa habla PCM de 16 kHz: el contexto va a esa frecuencia para el micrófono y la voz.
    const context = (this.context = new AudioContext({ sampleRate: 16000 }))
    await context.resume().catch(() => {})
    this.inputMeter = context.createAnalyser()
    context.createMediaStreamSource(stream).connect(this.inputMeter)
    stream.getAudioTracks().forEach((track) => {
      track.onended = () => this.fail({ key: 'conversation.error.microphone' })
    })
    this.unsubs.push(await platform().events.onEngineEvent(({ event, payload }) => this.onEvent(event, payload)))
    check()
    const engine = this.engine
    const call = await voiceApi.start({ request_id: request, session_id: sessionId, language: useUIStore.getState().lang }, engine)
    if (generation !== this.generation) {
      await voiceApi.hangUp(call.id, request, engine).catch(() => {})
      return
    }
    useCallStore.setState({ call })
    const deadline = Date.now() + CONNECT_MS
    let url = ''
    let initiation: Record<string, unknown> | null = null
    for (;;) {
      check()
      const signal = await voiceApi.signaling(call.id, request, engine)
      check()
      if (signal.url && signal.initiation) {
        url = signal.url
        initiation = signal.initiation
        break
      }
      if (ENDED_STATES.has(signal.call.state)) throw new CallEnded(failureText(signal.call) ?? '')
      if (Date.now() > deadline) throw new CallError('conversation.error.timeout')
      await wait(150)
    }
    const socket = (this.socket = new LayerSocket({
      url,
      initiation,
      context,
      stream,
      relay: (events) => voiceApi.relay(call.id, request, events, engine),
      closed: (clean) => {
        // Un cierre normal lo cuenta el Engine (voice.call.updated); uno brusco se corta aquí.
        if (!clean) this.fail({ key: 'conversation.error.connection' })
      },
    }))
    this.outputMeter = socket.outputMeter
    try {
      await socket.open(Math.max(1000, deadline - Date.now()))
    } catch {
      check()
      throw new CallError(Date.now() > deadline ? 'conversation.error.timeout' : 'conversation.error.connection')
    }
    check()
    useCallStore.setState({ call: await voiceApi.ready(call.id, request, engine) })
    check()
    socket.setMuted(false)
    useCallStore.setState({ phase: 'active' })
    this.timer = setInterval(() => this.tick(), 100)
  }

  private onEvent(event: string, payload: Record<string, unknown>) {
    const state = useCallStore.getState()
    const callId = state.call?.id
    if (!callId) return
    if (event === 'voice.transcript.updated' && payload.call_id === callId) {
      const fragment = payload as unknown as VoiceFragment
      const rest = state.fragments.filter((item) => item.id !== fragment.id)
      useCallStore.setState({ fragments: [...rest, fragment].sort((a, b) => a.seq - b.seq).slice(-KEEP_FRAGMENTS) })
      if (fragment.speaker === 'user') {
        this.speechPending = true
        this.lastTranscriptAt = Date.now()
      }
    } else if (event === 'voice.call.updated' && payload.id === callId) {
      const call = payload as unknown as VoiceCall
      useCallStore.setState({ call, costUsd: call.cost_usd ?? state.costUsd })
      if (ENDED_STATES.has(call.state)) {
        const failed = call.state !== 'closed'
        const text = failureText(call)
        void this.stop(failed ? { text, key: text ? undefined : 'conversation.error.connection' } : undefined, false)
      }
    } else if (event === 'voice.usage.updated' && payload.call_id === callId && typeof payload.cost_usd === 'number') {
      useCallStore.setState({ costUsd: payload.cost_usd })
    } else if (event === 'voice.call.relay' && payload.call_id === callId) {
      this.socket?.deliver(payload.messages)
    }
  }

  private tick() {
    const state = useCallStore.getState()
    const call = state.call
    if (!call) return
    if (Date.now() - this.heartbeatAt >= HEARTBEAT_MS) {
      this.heartbeatAt = Date.now()
      void voiceApi.control(call.id, this.request, 'heartbeat', undefined, this.engine).catch(() => this.fail({ key: 'conversation.error.connection' }))
    }
    const { input, output } = this.levels()
    const hearing = !state.muted && input > LEVEL
    const speaking = output > LEVEL
    if (hearing) this.lastSoundAt = Date.now()
    if (hearing !== state.hearing || speaking !== state.speaking) useCallStore.setState({ hearing, speaking })
    // El dueño terminó de hablar: el Engine revisa si fue un «sí», un «no» o «cuelga».
    if (this.speechPending && Date.now() - this.lastSoundAt > SPEECH_END_MS && Date.now() - this.lastTranscriptAt > 500) {
      this.speechPending = false
      void voiceApi.control(call.id, this.request, 'speech_ended', undefined, this.engine).catch(() => {})
    }
  }

  async toggleMute(): Promise<void> {
    const state = useCallStore.getState()
    if (state.phase !== 'active' || !state.call) return
    const muted = !state.muted
    this.stream?.getAudioTracks().forEach((track) => {
      track.enabled = !muted
    })
    this.socket?.setMuted(muted)
    useCallStore.setState({ muted, hearing: false })
    await voiceApi.control(state.call.id, this.request, muted ? 'mute' : 'unmute', undefined, this.engine).catch(() => {})
  }

  /** Detiene el trabajo que el chat hace por esta llamada, sin colgar. */
  async cancelWork(): Promise<void> {
    const call = useCallStore.getState().call
    if (call) await voiceApi.control(call.id, this.request, 'cancel_work', undefined, this.engine).catch(() => {})
  }

  async hangUp(): Promise<void> {
    await this.stop()
  }

  private fail(error: CallState['error']) {
    void this.stop(error)
  }

  /** Corta el audio ya; el Engine cierra la sesión y guarda lo que costó. */
  async stop(error?: CallState['error'], tellEngine = true): Promise<void> {
    const state = useCallStore.getState()
    if (state.phase === 'idle' || state.phase === 'error') return
    const request = this.request
    const engine = this.engine
    ++this.generation
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.stream?.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    this.stream = null
    if (this.output) {
      this.output.pause()
      this.output.srcObject = null
    }
    this.output = null
    const peer = this.peer
    if (peer) {
      peer.onconnectionstatechange = null
      peer.ontrack = null
      peer.close()
    }
    this.peer = null
    const socket = this.socket
    this.socket = null
    socket?.close()
    if (this.context) void this.context.close().catch(() => {})
    this.context = null
    this.inputMeter = null
    this.outputMeter = null
    this.unsubs.splice(0).forEach((unsubscribe) => unsubscribe())
    this.speechPending = false
    useCallStore.setState({ phase: error ? 'error' : 'idle', error: error ?? null, speaking: false, hearing: false, muted: false })
    if (tellEngine && state.call && !ENDED_STATES.has(state.call.state)) {
      await voiceApi.hangUp(state.call.id, request, engine).catch(() => {})
    }
  }

  /** El aviso de error se cierra; la próxima llamada empieza limpia. */
  dismiss() {
    if (useCallStore.getState().phase === 'error') useCallStore.setState({ ...INITIAL })
  }
}

export const callController = new CallController()

/** El último subtítulo: lo que la voz o el dueño están diciendo ahora. */
/**
 * Por qué falló una llamada, en el idioma de la app: el Engine da el código
 * (`reason`) y su frase en inglés (`detail`), que queda solo si el código es
 * nuevo para esta versión de la app.
 */
export function failureText(call: Pick<VoiceCall, 'reason' | 'detail'>): string | undefined {
  const key = call.reason ? `error.reason.voice_${call.reason}` : ''
  if (key && hasTranslation(key)) return translate(useUIStore.getState().lang, key)
  return call.detail ?? undefined
}

export function liveCaption(fragments: readonly VoiceFragment[]): { speaker: VoiceFragment['speaker']; text: string } | null {
  const last = fragments.at(-1)
  if (!last) return null
  // Las piezas seguidas del mismo hablante forman una sola frase.
  let text = ''
  for (let index = fragments.length - 1; index >= 0 && fragments[index].speaker === last.speaker; index -= 1) {
    text = fragments[index].text + text
    if (text.length > 280) break
  }
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat ? { speaker: last.speaker, text: flat.length > 280 ? `…${flat.slice(-279)}` : flat } : null
}
