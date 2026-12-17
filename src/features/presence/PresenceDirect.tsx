import { useEffect, useState } from 'react'
import { Info } from 'lucide-react'
import { toast } from 'sonner'

import { Row } from '../../components/settings/parts'
import { Switch } from '../../components/ui/switch'
import type { ConfirmOptions } from '../../components/ui/useConfirm'
import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { LOCAL_ENGINE } from '../../platform/environments'
import { commandMessage, engineApi, onEngineEvent } from '../../services/engine'
import { environmentLabel, useEnvironments, type EnvironmentView } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import { useOutside } from '../remote/OutsideSettings'

/** El Engine de esta PC sabe dejarse usar desde un servidor (idea-presencia §7.2). */
export const DIRECT_CAPABILITY = 'environment_direct_v1'

type Translate = ReturnType<typeof useI18n>['t']
type Ask = (options: ConfirmOptions) => Promise<boolean>

/** Un servidor emparejado, no una PC que ofrece (esas llevan `via`). */
export function isServer(item: EnvironmentView): boolean {
  return item.kind === 'remote' && !item.via
}

function localSupports(): boolean {
  const here = useEnvironments.getState().environments.find((item) => item.engine === LOCAL_ENGINE)
  return here?.capabilities[DIRECT_CAPABILITY] === true
}

/**
 * Lo deja encendido en esta PC y, si «Usar este equipo desde fuera» está
 * apagado, lo enciende con ese servidor: sin él, el servidor no llega aquí.
 */
export async function allowDirectUse(server: string): Promise<void> {
  await engineApi.environmentUpdate(LOCAL_ENGINE, { direct: true })
  const outside = await platform().engines.outside()
  if (outside.remote === null) await platform().engines.setOutside({ remote: server })
}

/**
 * Al mudarla a un servidor, se pregunta una vez si puede usar esta PC desde
 * allí (idea-presencia §7.2). Ya encendido, o con un Engine que no sabe, no
 * se pregunta nada.
 */
export async function offerDirectUse(server: EnvironmentView, ask: Ask, t: Translate): Promise<void> {
  if (!isServer(server) || !localSupports()) return
  const { environment } = await engineApi.environmentGet(LOCAL_ENGINE)
  if (environment?.direct) return
  const name = environmentLabel(server, t('servers.thisComputer'))
  const allowed = await ask({
    title: t('presence.direct.askTitle', { name }),
    body: t('presence.direct.askBody', { name }),
    confirmLabel: t('presence.direct.allow'),
    cancelLabel: t('presence.direct.notNow'),
  })
  if (!allowed) return
  await allowDirectUse(server.engine)
  toast.success(t('presence.direct.allowed', { name }))
}

/** Si esta PC deja que Rinari la use desde un servidor; null mientras se sabe. */
function useDirect(enabled: boolean): [boolean | null, (value: boolean) => void] {
  const [direct, setDirect] = useState<boolean | null>(null)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    let stop: (() => void) | undefined
    engineApi.environmentGet(LOCAL_ENGINE)
      .then(({ environment }) => alive && setDirect(environment?.direct === true))
      .catch(() => alive && setDirect(false))
    void onEngineEvent((event) => {
      if (event.event !== 'environment.changed' || (event.engine ?? LOCAL_ENGINE) !== LOCAL_ENGINE) return
      const environment = event.payload?.environment as { direct?: unknown } | undefined
      if (environment) setDirect(environment.direct === true)
    }).then((unsubscribe) => {
      if (alive) stop = unsubscribe
      else unsubscribe()
    })
    return () => {
      alive = false
      stop?.()
    }
  }, [enabled])
  return [direct, setDirect]
}

/**
 * Ajustes → Entornos: «Permitir que Rinari use esta PC desde tu servidor»
 * (idea-presencia §7.2, RC-17). Es de esta PC: cada una lo decide. Sale con
 * un servidor conectado y un Engine que lo sabe hacer.
 */
export default function PresenceDirect() {
  const { t } = useI18n()
  const supported = usePresenceStore((state) => state.supported)
  const environments = useEnvironments((state) => state.environments)
  const capable = environments.some((item) => item.engine === LOCAL_ENGINE && item.capabilities[DIRECT_CAPABILITY] === true)
  const server = environments.find((item) => isServer(item) && item.state === 'ready') ?? null
  const shown = supported && capable && server !== null
  const [direct, setDirect] = useDirect(shown)
  const [outside] = useOutside()
  const [busy, setBusy] = useState(false)
  if (!shown || direct === null) return null

  async function change(value: boolean) {
    setBusy(true)
    try {
      if (value && server) await allowDirectUse(server.engine)
      else await engineApi.environmentUpdate(LOCAL_ENGINE, { direct: false })
      setDirect(value)
    } catch (error) {
      toast.error(t('presence.direct.failed', { reason: commandMessage(error) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="presence-direct" className="space-y-2">
      <Row
        title={t('presence.direct.title')}
        desc={t('presence.direct.hint')}
        control={
          <Switch
            checked={direct}
            disabled={busy}
            data-testid="presence-direct-toggle"
            aria-label={t('presence.direct.title')}
            onCheckedChange={(value) => void change(value)}
          />
        }
      />
      {direct && outside !== null && outside.remote === null && (
        <p className="server-hint" data-testid="presence-direct-outside">
          <Info size={13} aria-hidden="true" />
          <span>{t('presence.direct.needsOutside')}</span>
        </p>
      )}
    </div>
  )
}
