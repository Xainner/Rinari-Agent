import { AnimatePresence, motion } from 'framer-motion'
import { useI18n } from '../../i18n'
import { useCalmMotion } from '../../lib/motion'
import { OrbSphere } from '../../orb/OrbSphere'
import '../../orb/sphere.css'
import { usePresenceScene } from './usePresenceScene'

/**
 * El cuerpo de Presencia dentro de la app: el mismo orbe del escritorio, en
 * grande, y debajo una línea viva con lo que hace (paso a paso), lo que
 * espera de ti o que está aquí. Va justo antes del intercambio de ahora.
 */
export function PresenceOrb({ first = false }: { first?: boolean }) {
  const scene = usePresenceScene()
  const calm = useCalmMotion()
  return (
    <div className="presence-orb" data-state={scene.state} data-first={first ? '' : undefined} data-testid="presence-orb">
      <div className="presence-orb-sphere">
        <OrbSphere state={scene.state} size="lg" />
      </div>
      <p className="presence-line" data-tone={scene.tone} data-voice={scene.voice ? '' : undefined} role="status" aria-live="polite" data-testid="presence-line">
        <span className="presence-line-dot" aria-hidden="true" />
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={scene.line}
            className="presence-line-text"
            initial={{ opacity: 0, y: calm ? 0 : 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: calm ? 0 : -3 }}
            transition={{ duration: calm ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            {scene.line}
          </motion.span>
        </AnimatePresence>
      </p>
    </div>
  )
}

/** La conversación de Presencia sin nada todavía: ella, y qué se le puede pedir. */
export function PresenceHero() {
  const { t } = useI18n()
  return (
    <div className="presence-hero" data-testid="presence-hero">
      <PresenceOrb />
      <p className="presence-hero-hint">{t('presence.scene.hint')}</p>
    </div>
  )
}

/** Su orbe pequeño en la barra lateral: cómo está ella, vista desde otro chat. */
export function PresenceOrbMini() {
  const scene = usePresenceScene()
  return (
    <span className="sidebar-presence-orb" data-state={scene.state} data-testid="sidebar-presence-orb" title={scene.line}>
      <OrbSphere state={scene.state} size="xs" />
    </span>
  )
}
