import { create } from 'zustand'
import { platform } from '../../platform'
import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'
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
  refresh: () => Promise<void>
}

export const useConversationAvailability = create<Availability>((set) => ({
  loaded: false,
  supported: false,
  enabled: false,
  connected: false,
  refresh: async () => {
    try {
      const status = await platform().engine.status()
      if (!status.capabilities?.voice_conversation_v1) {
        set({ loaded: true, supported: false, enabled: false, connected: false })
        return
      }
      const settings = await voiceApi.settings()
      set({ loaded: true, supported: true, enabled: settings.enabled, connected: settings.provider_id !== null })
    } catch {
      set({ loaded: true, supported: false, enabled: false, connected: false })
    }
  },
}))

/** La voz habla con el Engine de esta PC: un chat de otro entorno no se llama. */
export function callableHere(sessionId: string | null | undefined): boolean {
  if (!sessionId) return false
  const engine = engineOfSession(sessionId)
  return !engine || engine === LOCAL_ENGINE
}
