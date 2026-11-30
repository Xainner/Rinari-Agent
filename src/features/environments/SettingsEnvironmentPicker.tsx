import { Laptop, Server } from 'lucide-react'

import { Select, type SelectOption } from '../../components/ui/select'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { environmentLabel, useEnvironments } from '../../stores/environments'

/**
 * Las secciones de Ajustes que son del Engine (proveedores, modelos, memoria,
 * skills, conectores…). Cada entorno tiene las suyas: se editan una a la vez.
 */
export const ENVIRONMENT_SECTIONS: ReadonlySet<string> = new Set([
  'providers',
  'vision',
  'context',
  'memory',
  'models',
  'agents',
  'presence',
  'soul',
  'skills',
  'mcp',
  'plugins',
  'tools',
  'profiles',
  'terminal',
])

/**
 * «Ajustes de»: el entorno cuyos ajustes se editan (plan «Entornos», E2). Va
 * arriba de una sección del Engine y solo con más de un entorno. Un entorno
 * sin conexión no se ofrece; el elegido se sigue viendo, con su estado.
 */
export function SettingsEnvironmentPicker() {
  const { t } = useI18n()
  const environments = useEnvironments((state) => state.environments)
  const settingsEngine = useEnvironments((state) => state.settingsEngine)
  if (environments.length < 2) return null
  const value = settingsEngine ?? LOCAL_ENGINE
  const thisComputer = t('servers.thisComputer')
  const options: SelectOption[] = environments
    .filter((item) => item.state === 'ready' || item.engine === value)
    .map((item) => ({
      value: item.engine,
      label: environmentLabel(item, thisComputer),
      icon: item.kind === 'local' ? <Laptop size={13} aria-hidden="true" /> : <Server size={13} aria-hidden="true" />,
      detail: item.state === 'ready' ? undefined : t('environments.offline'),
    }))
  const current = environments.find((item) => item.engine === value)
  return (
    <div className="settings-env" data-testid="settings-environment">
      <span className="settings-env-label">{t('environments.settingsOf')}</span>
      <Select
        compact
        value={value}
        options={options}
        onChange={(engine) => useEnvironments.getState().setSettingsEngine(engine)}
        label={t('environments.settingsOf')}
        testId="settings-environment-select"
      />
      {current && current.state !== 'ready' && (
        <span className="r-chip" data-tone="warning" role="status">
          {t('environments.offline')}
        </span>
      )}
    </div>
  )
}
