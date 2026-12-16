import type { OrbState, OrbView } from '../../../electron/shared/orb'
import type { I18nKey } from '../../i18n'

type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

export type SceneTone = 'live' | 'warning' | 'danger' | 'done' | 'calm'

/** Lo que muestra la escena de Presencia: su orbe y la línea de lo que hace. */
export interface PresenceScene {
  state: OrbState
  /** Una línea: lo que hace ahora, lo que espera de ti o que está aquí. */
  line: string
  tone: SceneTone
  /** La línea es un subtítulo de la llamada de voz: puede ocupar dos renglones. */
  voice?: boolean
}

export const IDLE_SCENE: PresenceScene = { state: 'idle', line: '', tone: 'calm' }

/**
 * La escena sale de la misma vista que publica el orbe del escritorio
 * (`buildOrbView`): dentro y fuera de la app es la misma presencia y nunca
 * dice más de lo que el Engine informó. Aquí la respuesta ya se lee debajo,
 * así que «tengo algo que decirte» es solo «Listo».
 */
export function sceneFromOrb(view: Pick<OrbView, 'presence' | 'state' | 'pill' | 'busy'>, t: Translate): PresenceScene {
  if (!view.presence) return { ...IDLE_SCENE, line: t('presence.scene.idle') }
  switch (view.state) {
    case 'approval':
      return { state: 'approval', line: view.pill || t('presence.scene.waiting'), tone: 'warning' }
    case 'working':
      return { state: 'working', line: view.pill || t('presence.scene.working'), tone: 'live' }
    case 'thinking':
      return { state: 'thinking', line: t('presence.scene.thinking'), tone: 'live' }
    case 'error':
      return { state: 'error', line: view.pill || t('presence.scene.failed'), tone: 'danger' }
    case 'message':
      return { state: 'message', line: t('presence.scene.done'), tone: 'done' }
    case 'listening':
      return { state: 'listening', line: view.pill || t('presence.scene.listening'), tone: 'live', voice: true }
    case 'speaking':
      return { state: 'speaking', line: view.pill || t('presence.scene.speaking'), tone: 'live', voice: true }
    case 'hands':
    case 'paused':
      return { state: view.state, line: view.pill || t('presence.scene.working'), tone: 'live' }
    default:
      return { state: 'idle', line: t('presence.scene.idle'), tone: 'calm' }
  }
}
