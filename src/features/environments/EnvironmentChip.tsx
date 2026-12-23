import { Laptop, Server } from 'lucide-react'

import { Select, type SelectOption } from '../../components/ui/select'
import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { environmentLabel, useEnvironments } from '../../stores/environments'

/**
 * Dónde nace una conversación nueva (plan «Entornos», E2): este equipo o un
 * servidor. Va en el composer de un borrador, junto al proyecto, y queda fijo
 * al enviar. Solo aparece con más de un entorno. La elección se recuerda como
 * la propuesta para la próxima conversación. `engine`: la de un panel de
 * Boards, que guarda la suya; sin él, la de la conversación nueva de Normal.
 */
export function EnvironmentChip({ engine: own, disabled = false, onChange }: { engine?: string; disabled?: boolean; onChange?: (engine: string) => void }) {
  const { t } = useI18n()
  const environments = useEnvironments((state) => state.environments)
  const draftEngine = useEnvironments((state) => state.draftEngine)
  const defaultEngine = useEnvironments((state) => state.defaultEngine)
  if (environments.length < 2) return null
  const value = own ?? draftEngine ?? defaultEngine
  const thisComputer = t('servers.thisComputer')
  // Un entorno sin conexión no se ofrece (no podría crear nada); el elegido se
  // sigue viendo, con su estado.
  const options: SelectOption[] = environments
    .filter((item) => item.state === 'ready' || item.engine === value)
    .map((item) => ({
      value: item.engine,
      label: environmentLabel(item, thisComputer),
      icon: item.kind === 'local' ? <Laptop size={13} aria-hidden="true" /> : <Server size={13} aria-hidden="true" />,
      detail: item.state === 'ready' ? undefined : t('environments.offline'),
    }))

  function choose(engine: string) {
    if (engine === value) return
    if (own === undefined) useEnvironments.getState().setDraftEngine(engine)
    // La propuesta para la próxima conversación nueva.
    void platform()
      .engines.use(engine)
      .then((view) => useEnvironments.getState().applyView(view))
      .catch(() => undefined)
    onChange?.(engine)
  }

  return (
    <Select
      compact
      value={value}
      options={options}
      onChange={choose}
      label={t('environments.chipLabel')}
      disabled={disabled}
      testId="environment-chip"
    />
  )
}
