import { create } from 'zustand'
import { platform } from '../../platform'
import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import { voiceApi } from './api'

/**
 * Si se puede llamar: el Engine sabe de voz y el usuario la encendió en
 * Ajustes › Conversación. Se lee al abrir la app y cada vez que esos ajustes
 * cambian; los botones de llamada solo aparecen con esto en verdadero.
 */
interface Availability {
  loaded: boolean
  supported: boolean
  enabled: boolean
  /** Hay conexión elegida: sin ella el botón lleva a Ajustes. */
  connected: boolean
  /** «Oye Rinari» activado, y con qué umbral el detector da la frase por oída. */
  wake: boolean
  wakeThreshold: number
  /**
   * La voz en el Engine de otro entorno donde vive una conversación (Presencia
   * en el servidor): allí se arma la llamada, y esta PC pone micrófono y audio.
   */
  remote: Record<string, EngineVoice>
  refresh: () => Promise<void>
  refreshEngine: (engine: string) => Promise<void>
}

export interface EngineVoice {
  supported: boolean
  enabled: boolean
  connected: boolean
}

const NONE: EngineVoice = { supported: false, enabled: false, connected: false }

export const useConversationAvailability = create<Availability>((set) => ({
  loaded: false,
  supported: false,
  enabled: false,
  connected: false,
  wake: false,
  wakeThreshold: 0.9,
  remote: {},
  refreshEngine: async (engine: string) => {
    const env = useEnvironments.getState().environments.find((item) => item.engine === engine)
    let voice = NONE
    if (env?.capabilities?.voice_conversation_v1 && env.state === 'ready') {
      try {
        const settings = await voiceApi.settings(engine)
        voice = { supported: true, enabled: settings.enabled, connected: settings.provider_id !== null }
      } catch {
        voice = NONE
      }
    }
    useConversationAvailability.setState((state) => ({ remote: { ...state.remote, [engine]: voice } }))
  },
  refresh: async () => {
    // Los entornos donde vive una conversación que se pueda llamar (Presencia en el servidor).
    for (const env of useEnvironments.getState().environments) {
      if (env.engine !== LOCAL_ENGINE && env.capabilities?.voice_conversation_v1) {
        void useConversationAvailability.getState().refreshEngine(env.engine)
      }
    }
    try {
      const status = await platform().engine.status()
      if (!status.capabilities?.voice_conversation_v1) {
        set({ loaded: true, supported: false, enabled: false, connected: false, wake: false })
        return
      }
      const settings = await voiceApi.settings()
      set({
        loaded: true,
        supported: true,
        enabled: settings.enabled,
        connected: settings.provider_id !== null,
        wake: settings.wake_enabled,
        wakeThreshold: settings.wake_threshold,
      })
    } catch {
      set({ loaded: true, supported: false, enabled: false, connected: false, wake: false })
    }
  },
}))

/** El Engine de otro entorno donde vive esta conversación; `undefined` si es de esta PC. */
export function remoteEngineOf(sessionId: string | null | undefined): string | undefined {
  const engine = sessionId ? engineOfSession(sessionId) : null
  return engine && engine !== LOCAL_ENGINE ? engine : undefined
}

/** La voz del Engine donde vive la conversación: el de esta PC o el de otro entorno. */
export function voiceFor(sessionId: string | null | undefined): EngineVoice {
  if (!sessionId) return NONE
  const state = useConversationAvailability.getState()
  const engine = remoteEngineOf(sessionId)
  if (!engine) return { supported: state.supported, enabled: state.enabled, connected: state.connected }
  return state.remote[engine] ?? NONE
}

/**
 * Si se le puede llamar: la voz está encendida en el Engine donde vive la
 * conversación, sea esta PC o el servidor donde vive Presencia.
 */
export function callable(sessionId: string | null | undefined): boolean {
  const voice = voiceFor(sessionId)
  return voice.supported && voice.enabled
}

/**
 * Vuelve a leer la voz de un entorno cuando se conecta o cambia su Engine: al
 * abrir la app el servidor suele llegar después, y sin esto la voz de
 * Presencia en el servidor quedaría como «no disponible» hasta reiniciar.
 */
export function watchRemoteVoice(): () => void {
  const seen = new Map<string, string>()
  const check = () => {
    for (const env of useEnvironments.getState().environments) {
      if (env.engine === LOCAL_ENGINE) continue
      const mark = `${env.state}|${env.capabilities?.voice_conversation_v1 ? 1 : 0}`
      if (seen.get(env.engine) === mark) continue
      seen.set(env.engine, mark)
      void useConversationAvailability.getState().refreshEngine(env.engine)
    }
  }
  check()
  return useEnvironments.subscribe(check)
}
