import { useCallback } from 'react'
import type { AttachmentRef } from '../../types'
import { usePresenceStore } from '../../stores/presence'
import { useSessionDockStore } from '../../stores/sessionDock'
import { engineOfSession } from '../../platform/environments'
import { useCapabilities } from '../engine/capabilities'
import { useEngineCommands, useRuntimeStore } from '../engine/EngineContext'

/**
 * `@Rinari` desde la caja de un chat (RC-11, idea-presencia §3.3): el mensaje
 * va a Presencia con ese chat de contexto y su respuesta se ve en el panel
 * lateral, que se abre solo, para que no haya duda de quién contesta. Si ella
 * está trabajando, el mensaje se suma a su turno. Sin Presencia encendida, o
 * en su propia conversación, no hay mención (`undefined`).
 */
export function useRinariMention(hostSessionId: string): ((text: string, files: AttachmentRef[]) => Promise<boolean>) | undefined {
  const commands = useEngineCommands()
  const store = useRuntimeStore()
  const enabled = usePresenceStore((state) => state.enabled)
  const presenceId = usePresenceStore((state) => state.sessionId)
  // Las de quien contesta: Presencia puede vivir en otro entorno que este chat.
  const capabilities = useCapabilities(engineOfSession(presenceId))
  const send = useCallback(async (text: string, files: AttachmentRef[]): Promise<boolean> => {
    if (!presenceId) return false
    const context = { session_id: hostSessionId }
    const busy = store.getState().busySessions.has(presenceId)
    const ok = busy && capabilities.turn_steering_v1 === true
      ? await commands.steerTo(presenceId, text, files, false, context)
      : await commands.sendTo(presenceId, text, files, { context })
    if (ok) useSessionDockStore.getState().openView(hostSessionId, 'presence')
    return ok
  }, [capabilities, commands, hostSessionId, presenceId, store])
  if (capabilities.turn_context_v1 !== true || !enabled || !presenceId || !hostSessionId || hostSessionId === presenceId) return undefined
  return send
}
