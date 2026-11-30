import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { environmentLabel, useEnvironments } from '../../stores/environments'

/**
 * El distintivo del entorno de una conversación o un proyecto (plan
 * «Entornos», E2). Solo con más de un entorno, y solo en lo que no es de este
 * equipo: lo de aquí es lo que se espera y no se marca. Un entorno sin
 * conexión se atenúa; el texto lo dice, no solo el color.
 */
export function EnvironmentBadge({ engine, className }: { engine?: string | null; className?: string }) {
  const { t } = useI18n()
  const id = engine || LOCAL_ENGINE
  const several = useEnvironments((state) => state.environments.length > 1)
  const environment = useEnvironments((state) => state.environments.find((item) => item.engine === id))
  if (!several || id === LOCAL_ENGINE) return null
  const label = environmentLabel(environment, t('servers.thisComputer'))
  const offline = environment?.state !== 'ready'
  const description = offline ? t('environments.inOffline', { name: label }) : t('environments.in', { name: label })
  return (
    <span
      className={['r-chip env-chip', className].filter(Boolean).join(' ')}
      data-testid="environment-badge"
      data-engine={id}
      data-offline={offline ? '' : undefined}
      title={description}
      aria-label={description}
    >
      {label}
    </span>
  )
}
