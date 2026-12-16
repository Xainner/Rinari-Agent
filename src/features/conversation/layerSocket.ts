import { voiceSocketAllowed } from '../../../electron/shared/voiceHosts'

/**
 * El audio de una llamada por una capa que lleva su propio WebSocket
 * (ElevenLabs Agents, idea-conversacion.md §5). El Engine firma la URL y
 * prepara el primer mensaje; aquí solo viajan el micrófono (PCM de 16 kHz) y
 * la voz. Lo demás que dice el socket (transcripciones, pedidos, inicio y
 * cierre) se le pasa al Engine tal cual, y lo que el Engine contesta se manda
 * por el socket. La app no decide nada de la conversación.
 */

/** Lo que el Engine necesita oír del socket; el audio nunca sale de la app. */
const RELAYED = new Set(['conversation_initiation_metadata', 'user_transcript', 'agent_response', 'client_tool_call'])
/** Cada cuánto se juntan los eventos para el Engine (un pedido sale enseguida). */
const RELAY_MS = 150
/** 2048 muestras a 16 kHz: 128 ms de micrófono por mensaje. */
const CHUNK = 2048

export interface LayerSocketOptions {
  url: string
  initiation: Record<string, unknown>
  context: AudioContext
  stream: MediaStream
  /** Pasa eventos del socket al Engine (`voice.call.relay`). */
  relay: (events: Record<string, unknown>[]) => Promise<unknown>
  /** El socket se cerró; `clean` si fue un cierre normal. */
  closed: (clean: boolean) => void
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** Float32 de Web Audio a PCM16 little-endian. */
export function toPcm16(samples: Float32Array): Uint8Array {
  const out = new Int16Array(samples.length)
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]))
    out[index] = value < 0 ? value * 0x8000 : value * 0x7fff
  }
  return new Uint8Array(out.buffer)
}

/** PCM16 little-endian a Float32 para un AudioBuffer. */
export function fromPcm16(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(new ArrayBuffer(Math.floor(bytes.byteLength / 2) * 4))
  for (let index = 0; index < out.length; index += 1) out[index] = view.getInt16(index * 2, true) / 0x8000
  return out
}

/** `pcm_16000` → 16000; otro formato (µ-law) no se reproduce. */
export function pcmRate(format: unknown): number | null {
  const match = typeof format === 'string' ? /^pcm_(\d{4,5})$/.exec(format) : null
  return match ? Number(match[1]) : null
}

export class LayerSocket {
  readonly outputMeter: AnalyserNode
  private ws: WebSocket | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private processor: ScriptProcessorNode | null = null
  private silent: GainNode | null = null
  private muted = true
  private outputRate = 16000
  private nextTime = 0
  private readonly playing = new Set<AudioBufferSourceNode>()
  private queue: Record<string, unknown>[] = []
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private ending = false

  constructor(private readonly options: LayerSocketOptions) {
    this.outputMeter = options.context.createAnalyser()
    this.outputMeter.connect(options.context.destination)
  }

  /** Abre el socket y espera a que la capa diga que la conversación empezó. */
  open(timeoutMs: number): Promise<void> {
    if (!voiceSocketAllowed(this.options.url)) return Promise.reject(new Error('voice socket host not allowed'))
    return new Promise((resolve, reject) => {
      let started = false
      const timer = setTimeout(() => {
        if (!started) reject(new Error('voice socket timeout'))
      }, timeoutMs)
      const ws = (this.ws = new WebSocket(this.options.url))
      ws.onopen = () => ws.send(JSON.stringify(this.options.initiation))
      ws.onmessage = (message) => {
        let data: Record<string, unknown>
        try {
          data = JSON.parse(String(message.data)) as Record<string, unknown>
        } catch {
          return
        }
        if (data.type === 'conversation_initiation_metadata' && !started) {
          started = true
          clearTimeout(timer)
          const meta = (data.conversation_initiation_metadata_event ?? {}) as Record<string, unknown>
          this.outputRate = pcmRate(meta.agent_output_audio_format) ?? 16000
          this.capture()
          resolve()
        }
        this.receive(data)
      }
      ws.onerror = () => {
        if (!started) {
          clearTimeout(timer)
          reject(new Error('voice socket error'))
        }
      }
      ws.onclose = (event) => {
        clearTimeout(timer)
        if (!started) reject(new Error('voice socket closed'))
        this.finish(event.code === 1000)
      }
    })
  }

  private receive(data: Record<string, unknown>) {
    const type = data.type
    if (type === 'audio') {
      const event = (data.audio_event ?? {}) as Record<string, unknown>
      if (typeof event.audio_base_64 === 'string') this.play(event.audio_base_64)
    } else if (type === 'interruption') {
      this.silence()
    } else if (type === 'ping') {
      const event = (data.ping_event ?? {}) as Record<string, unknown>
      this.send({ type: 'pong', event_id: event.event_id })
    }
    // El inicio y los pedidos salen ya: el Engine los necesita antes de seguir.
    if (typeof type === 'string' && RELAYED.has(type)) this.forward(data, type === 'client_tool_call' || type === 'conversation_initiation_metadata')
  }

  /** Lo que el Engine contesta: mensajes para la capa, o `rinari.*` para la app. */
  deliver(messages: unknown) {
    if (!Array.isArray(messages)) return
    for (const message of messages) {
      if (!message || typeof message !== 'object') continue
      const type = (message as { type?: unknown }).type
      if (type === 'rinari.close') this.close()
      else if (type === 'rinari.mute') this.setMuted(true)
      else if (type === 'rinari.unmute') this.setMuted(false)
      else if (typeof type === 'string' && !type.startsWith('rinari.')) this.send(message as Record<string, unknown>)
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted
  }

  private send(message: Record<string, unknown>) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message))
  }

  private capture() {
    const { context, stream } = this.options
    this.source = context.createMediaStreamSource(stream)
    this.processor = context.createScriptProcessor(CHUNK, 1, 1)
    // El procesador necesita salida para correr; va en silencio.
    this.silent = context.createGain()
    this.silent.gain.value = 0
    this.processor.onaudioprocess = (event) => {
      if (this.muted || this.ending) return
      this.send({ user_audio_chunk: toBase64(toPcm16(event.inputBuffer.getChannelData(0))) })
    }
    this.source.connect(this.processor)
    this.processor.connect(this.silent)
    this.silent.connect(context.destination)
  }

  private play(base64: string) {
    const { context } = this.options
    const samples = fromPcm16(fromBase64(base64))
    if (!samples.length) return
    const buffer = context.createBuffer(1, samples.length, this.outputRate)
    buffer.copyToChannel(samples, 0)
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(this.outputMeter)
    const at = Math.max(context.currentTime + 0.02, this.nextTime)
    node.start(at)
    this.nextTime = at + buffer.duration
    this.playing.add(node)
    node.onended = () => this.playing.delete(node)
  }

  /** La interrumpieron: lo que faltaba por sonar se corta ya. */
  private silence() {
    for (const node of this.playing) {
      try {
        node.stop()
      } catch {
        /* ya terminó */
      }
    }
    this.playing.clear()
    this.nextTime = 0
  }

  private forward(event: Record<string, unknown>, now = false) {
    this.queue.push(event)
    if (now || this.queue.length >= 32) this.flush()
    else if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), RELAY_MS)
  }

  private flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    const events = this.queue.splice(0)
    if (events.length) void this.options.relay(events).catch(() => {})
  }

  private finish(clean: boolean) {
    if (this.ending) return
    this.ending = true
    this.forward({ type: 'session.closed', reason: clean ? 'closed' : 'dropped' }, true)
    this.teardown()
    this.options.closed(clean)
  }

  private teardown() {
    this.silence()
    if (this.processor) this.processor.onaudioprocess = null
    this.processor?.disconnect()
    this.source?.disconnect()
    this.silent?.disconnect()
    this.processor = null
    this.source = null
    this.silent = null
  }

  /** Cierra el socket; el Engine se entera por el relay y guarda lo que costó. */
  close() {
    const ws = this.ws
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close(1000)
      this.finish(true)
    } else {
      this.finish(true)
    }
  }
}
