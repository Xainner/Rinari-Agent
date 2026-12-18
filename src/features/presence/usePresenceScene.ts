import { useEffect, useState } from 'react'
import { translate } from '../../i18n'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { usePresenceStore } from '../../stores/presence'
import { orbVoice } from '../conversation/orbVoice'
import { useConversationAvailability } from '../conversation/availability'
import { useCallStore } from '../conversation/call'
import { useUIStore } from '../../stores/ui'
import { useOptionalEngineCommands } from '../engine/EngineContext'
import { buildOrbView } from '../orb/orbView'
import { latestUnread } from '../orb/useOrbBridge'
import { IDLE_SCENE, sceneFromOrb, type PresenceScene } from './scene'

/** Como el orbe del escritorio: a lo sumo un repintado cada 120 ms mientras ella trabaja. */
const SCENE_MS = 120

/**
 * En qué anda Presencia ahora, para su orbe dentro de la app (la escena y la
 * barra lateral). Escucha los stores sin repintar a quien la usa por cada
 * token: solo cuando cambia el estado o la línea.
 */
export function usePresenceScene(): PresenceScene {
  const commands = useOptionalEngineCommands()
  const runtime = commands?.runtime ?? null
  const [scene, setScene] = useState<PresenceScene>(IDLE_SCENE)

  useEffect(() => {
    if (!runtime) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let disposed = false
    const compute = () => {
      timer = null
      if (disposed) return
      const presence = usePresenceStore.getState()
      const state = runtime.getState()
      const lang = useUIStore.getState().lang
      const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate(lang, key, vars)
      const view = buildOrbView({
        presence: { enabled: presence.enabled, sessionId: presence.sessionId },
        timelines: state.timelines,
        threads: state.threads,
        busySessions: state.busySessions,
        approvals: state.approvals,
        unread: presence.sessionId ? latestUnread(presence.sessionId) : null,
        lang,
        calm: false,
        dictation: false,
        voice: orbVoice(88),
        t,
      })
      const scene = sceneFromOrb(view, t)
      // Bajo su orbe el subtítulo cabe entero; la burbuja del escritorio lo recorta.
      const caption = scene.voice ? orbVoice(280).caption : null
      const next = caption ? { ...scene, line: caption } : scene
      setScene((current) => (current.state === next.state && current.line === next.line && current.tone === next.tone && current.voice === next.voice ? current : next))
    }
    const queue = () => {
      if (!timer && !disposed) timer = setTimeout(compute, SCENE_MS)
    }
    const off = [
      runtime.subscribe(queue),
      usePresenceStore.subscribe(queue),
      useBoardAttentionStore.subscribe(queue),
      useUIStore.subscribe(queue),
      useCallStore.subscribe(queue),
      // La voz de donde vive ella llega después (Presencia en el servidor).
      useConversationAvailability.subscribe(queue),
    ]
    compute()
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      off.forEach((unsubscribe) => unsubscribe())
    }
  }, [runtime])

  return scene
}
