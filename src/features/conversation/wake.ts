import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { toast } from 'sonner'
import { WAKE_FRAME_SAMPLES, type WakeEvent } from '../../../electron/shared/wake'
import { translate } from '../../i18n'
import { platform } from '../../platform'
import { usePresenceStore } from '../../stores/presence'
import { useUIStore } from '../../stores/ui'
import { useDictationMic } from '../dictation/recorder'
import { environmentLabel, useEnvironments } from '../../stores/environments'
import { callable, remoteEngineOf, useConversationAvailability } from './availability'
import { callController, useCallStore } from './call'

/**
 * «Oye Rinari» (idea-conversacion.md §6). Con la conversación encendida y la
 * frase activada en Ajustes, la app escucha el micrófono y le pasa el audio
 * al detector local; el audio no sale del equipo. Al oír la frase llama a
 * Presencia, o al chat abierto si no se usa Presencia. No escucha durante una
 * llamada ni un dictado, ni con la pantalla bloqueada.
 */
export interface WakeState {
  /** El detector cargó y está escuchando. */
  listening: boolean
  /** Pantalla bloqueada o equipo suspendido: vuelve cuando vuelva el dueño. */
  paused: boolean
  error: string | null
}

export const useWakeStore = create<WakeState>(() => ({ listening: false, paused: false, error: null }))

const SAMPLE_RATE = 16_000

/** El micrófono para el detector: bloques de 80 ms de PCM16 a 16 kHz. */
class WakeListener {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private generation = 0
  private threshold: number | null = null
  private started = false

  async start(threshold: number): Promise<void> {
    if (this.threshold === threshold) return
    await this.stop()
    const generation = ++this.generation
    this.threshold = threshold
    try {
      // Las mismas opciones con las que se validó el detector en septiembre.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true }, video: false })
      if (generation !== this.generation) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      this.stream = stream
      // Chromium remuestrea el micrófono (44,1/48 kHz) a los 16 kHz del contexto.
      const context = new AudioContext({ sampleRate: SAMPLE_RATE })
      this.context = context
      const source = context.createMediaStreamSource(stream)
      // Como el dictado: un ScriptProcessor no necesita un módulo aparte bajo la CSP.
      const processor = context.createScriptProcessor(2048, 1, 1)
      let block = new Int16Array(WAKE_FRAME_SAMPLES)
      let offset = 0
      processor.onaudioprocess = (event) => {
        if (generation !== this.generation || !useWakeStore.getState().listening) return
        for (const sample of event.inputBuffer.getChannelData(0)) {
          block[offset++] = Math.max(-32768, Math.min(32767, Math.trunc(sample * 32768)))
          if (offset === WAKE_FRAME_SAMPLES) {
            const full = block
            block = new Int16Array(WAKE_FRAME_SAMPLES)
            offset = 0
            void platform().wake.frame(full.buffer).catch(() => {})
          }
        }
      }
      source.connect(processor)
      // El procesador no escribe su salida: suena silencio, nunca el micrófono.
      processor.connect(context.destination)
      this.started = true
      await platform().wake.start(threshold)
    } catch (error) {
      if (generation !== this.generation) return
      await this.stop()
      useWakeStore.setState({ error: error instanceof Error ? error.message : String(error) })
    }
  }

  async stop(): Promise<void> {
    ++this.generation
    this.threshold = null
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    const context = this.context
    this.context = null
    if (context) await context.close().catch(() => {})
    useWakeStore.setState({ listening: false })
    if (this.started) {
      this.started = false
      await platform().wake.stop().catch(() => {})
    }
  }
}

export const wakeListener = new WakeListener()

/**
 * A quién llama la frase: Presencia si está encendida, si no el chat abierto.
 * Con Presencia en otro entorno cuya voz no está lista no se llama a otro chat
 * en su lugar: se dice por qué no contesta ella.
 */
export function wakeTarget(presenceId: string | null, activeSessionId: string | null): string | null {
  if (presenceId) return callable(presenceId) ? presenceId : null
  if (callable(activeSessionId)) return activeSessionId
  return null
}

function answer(activeSessionId: string | null): void {
  const presenceId = usePresenceStore.getState().sessionId
  const target = wakeTarget(presenceId, activeSessionId)
  if (!target) {
    const lang = useUIStore.getState().lang
    // Presencia vive en otro entorno y allí la voz no está lista: se dice eso, no «enciéndela».
    const where = remoteEngineOf(presenceId)
    if (presenceId && where) {
      const env = useEnvironments.getState().environments.find((item) => item.engine === where)
      toast.info(translate(lang, 'conversation.wake.notReadyThere', { where: environmentLabel(env, translate(lang, 'servers.thisComputer')) }))
      return
    }
    toast.info(translate(lang, 'conversation.wake.noTarget'))
    return
  }
  void callController.start(target, { presence: target === presenceId })
}

/**
 * Lo monta la app una vez: decide cuándo escuchar y qué hacer al oír la frase.
 * `activeSessionId` es el chat abierto, al que llama si no hay Presencia.
 */
export function useWakeWord(activeSessionId: string | null): void {
  const supported = useConversationAvailability((s) => s.supported)
  const enabled = useConversationAvailability((s) => s.enabled)
  const connected = useConversationAvailability((s) => s.connected)
  const wake = useConversationAvailability((s) => s.wake)
  const threshold = useConversationAvailability((s) => s.wakeThreshold)
  const phase = useCallStore((s) => s.phase)
  const dictating = useDictationMic((s) => s.active > 0)
  const paused = useWakeStore((s) => s.paused)
  const active = useRef(activeSessionId)
  active.current = activeSessionId

  useEffect(() => {
    let disposed = false
    let unsubscribe: (() => void) | null = null
    const handle = (event: WakeEvent) => {
      if (event.type === 'ready') useWakeStore.setState({ listening: true, error: null })
      else if (event.type === 'wake') void wakeListener.stop().then(() => answer(active.current))
      else if (event.type === 'error') {
        void wakeListener.stop()
        useWakeStore.setState({ error: event.message })
      } else if (event.type === 'paused') {
        void wakeListener.stop()
        useWakeStore.setState({ paused: true })
      } else if (event.type === 'resumed') useWakeStore.setState({ paused: false })
    }
    void Promise.resolve()
      .then(() => platform().events.onWake(handle))
      .then((off) => {
        if (disposed) off()
        else unsubscribe = off
      })
      .catch(() => {
        // Sin host de escritorio (pruebas, navegador) no hay detector.
      })
    return () => {
      disposed = true
      unsubscribe?.()
    }
  }, [])

  const listen = supported && enabled && connected && wake && (phase === 'idle' || phase === 'error') && !dictating && !paused
  useEffect(() => {
    if (listen) void wakeListener.start(threshold)
    else void wakeListener.stop()
  }, [listen, threshold])

  useEffect(() => () => void wakeListener.stop(), [])
}
