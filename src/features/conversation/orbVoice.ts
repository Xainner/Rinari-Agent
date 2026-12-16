import type { OrbVoice } from '../orb/orbView'
import { usePresenceStore } from '../../stores/presence'
import { callableHere, useConversationAvailability } from './availability'
import { liveCaption, useCallStore } from './call'

/**
 * La llamada de voz como la ven el orbe y la escena de Presencia: si se le
 * puede llamar, si la llamada es con ella, si su voz suena y el último
 * subtítulo, recortado por el final (lo más nuevo es lo que se lee).
 */
export function orbVoice(maxCaption: number): OrbVoice {
  const call = useCallStore.getState()
  const availability = useConversationAvailability.getState()
  const presenceId = usePresenceStore.getState().sessionId
  const live = call.phase === 'connecting' || call.phase === 'active'
  const caption = live ? liveCaption(call.fragments) : null
  const text = caption?.text ?? null
  return {
    available: availability.supported && availability.enabled && callableHere(presenceId),
    sessionId: live ? call.sessionId : null,
    live,
    speaking: call.speaking,
    caption: text && text.length > maxCaption ? `…${text.slice(-(maxCaption - 1))}` : text,
  }
}
