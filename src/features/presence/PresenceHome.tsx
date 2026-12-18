import { useState } from 'react'
import { Laptop, Server, Sparkles } from 'lucide-react'
import { toast } from 'sonner'

import { Select, type SelectOption } from '../../components/ui/select'
import { useConfirm } from '../../components/ui/useConfirm'
import { useI18n } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { environmentLabel, useEnvironments } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import { CONTINUE_CAPABILITY, movePresence } from '../environments/continueElsewhere'
import { offerDirectUse } from './PresenceDirect'
import { offerProviderKey } from '../environments/providerKey'

/**
 * Ajustes → Entornos: dónde vive la Presencia (plan «Entornos», E6b, D22).
 * Encendida, cambiarla la mueve: su conversación sigue en el otro entorno y la
 * de aquí queda como chat «Rinari (anterior)». Apagada, solo elige dónde se
 * encenderá. Sale solo con más de un entorno que pueda tenerla.
 */
export default function PresenceHome() {
  const { t, lang } = useI18n()
  const environments = useEnvironments((state) => state.environments)
  const supported = usePresenceStore((state) => state.supported)
  const enabled = usePresenceStore((state) => state.enabled)
  const engine = usePresenceStore((state) => state.engine)
  const [moving, setMoving] = useState(false)
  const { ask, dialog } = useConfirm()
  const thisComputer = t('servers.thisComputer')
  const candidates = environments.filter(
    (item) =>
      item.state === 'ready' &&
      item.capabilities.presence_v1 === true &&
      // Moverla necesita que los dos lados sepan seguir una conversación.
      (!enabled || item.capabilities[CONTINUE_CAPABILITY] === true),
  )
  const here = environments.find((item) => item.engine === engine)
  if (!supported || candidates.length < 2 || (enabled && !here?.capabilities[CONTINUE_CAPABILITY])) return dialog

  const options: SelectOption[] = candidates.map((item) => ({
    value: item.engine,
    label: environmentLabel(item, thisComputer),
    icon: item.kind === 'local' ? <Laptop size={13} aria-hidden="true" /> : <Server size={13} aria-hidden="true" />,
  }))

  async function choose(next: string) {
    if (next === engine) return
    const store = usePresenceStore.getState()
    if (!enabled) {
      store.setEngine(next)
      return
    }
    const name = environmentLabel(environments.find((item) => item.engine === next), thisComputer)
    const confirmed = await ask({
      title: t('presence.home.moveTitle', { name }),
      body: t('presence.home.moveBody'),
      confirmLabel: t('presence.home.move'),
      cancelLabel: t('common.cancel'),
    })
    if (!confirmed) return
    setMoving(true)
    try {
      await movePresence(engine, next, lang, thisComputer, (key) => offerProviderKey(key, next, ask, t, thisComputer))
      store.setEngine(next)
      await store.load(candidates.map((item) => item.engine))
      toast.success(t('presence.home.moved', { name }))
      const destination = candidates.find((item) => item.engine === next)
      if (destination) await offerDirectUse(destination, ask, t)
    } catch (error) {
      toast.error(commandMessage(error))
    } finally {
      setMoving(false)
    }
  }

  return (
    <div className="presence-home" data-testid="presence-home">
      <Sparkles size={15} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="adv-row-title">{t('presence.home.title')}</p>
        <p className="adv-row-hint">{enabled ? t('presence.home.hintOn') : t('presence.home.hintOff')}</p>
      </div>
      <div className="presence-home-select">
        <Select value={engine} options={options} onChange={(next) => void choose(next)} label={t('presence.home.title')} disabled={moving} testId="presence-home-select" />
      </div>
      {dialog}
    </div>
  )
}
