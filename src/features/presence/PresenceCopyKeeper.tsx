import { useEffect, useState } from 'react'
import { LifeBuoy } from 'lucide-react'
import { toast } from 'sonner'

import { useConfirm } from '../../components/ui/useConfirm'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { commandMessage, engineApi } from '../../services/engine'
import { environmentLabel, useEnvironments } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'
import { CONTINUE_CAPABILITY } from '../environments/continueElsewhere'
import { copyIsDue, copyWhen, presenceCopyOf, recoverPresenceHere, takePresenceCopy } from './presenceCopy'

/** Cada cuánto se mira si hace falta rehacer la copia. */
const CHECK_MS = 10 * 60_000

/**
 * Pone al día la copia de Rinari en esta PC mientras vive en un servidor
 * (pieza 4): al conectar, y después cada hora si habló. Si el servidor no
 * puede (ella está en un turno), lo intenta en la siguiente vuelta.
 */
export default function PresenceCopyKeeper() {
  const enabled = usePresenceStore((state) => state.enabled)
  const away = usePresenceStore((state) => state.away)
  const engine = usePresenceStore((state) => state.engine)
  const sessionId = usePresenceStore((state) => state.sessionId)
  const environment = useEnvironments((state) => state.environments.find((item) => item.engine === engine))
  const ready = environment?.state === 'ready'
  const capable = environment?.kind === 'remote' && environment.capabilities[CONTINUE_CAPABILITY] === true
  const environmentId = environment?.environmentId ?? null

  useEffect(() => {
    if (!enabled || away || !ready || !capable || !environmentId || !sessionId) return
    let alive = true
    let busy = false
    // La de esta conexión se debe hasta que salga bien.
    let owed = true
    const run = async () => {
      if (busy) return
      busy = true
      try {
        const { presence } = await engineApi.presenceGet(engine)
        const current = presence.session
        if (!alive || !current?.id || current.id !== sessionId) return
        const last = current.last_active_at ?? null
        if (copyIsDue(presenceCopyOf(engine), current.id, last, Date.now(), owed)) {
          await takePresenceCopy(engine, environmentId, current.id, last)
        }
        owed = false
      } catch {
        // Un turno en curso o un corte: la siguiente vuelta lo intenta.
      } finally {
        busy = false
      }
    }
    void run()
    const timer = setInterval(() => void run(), CHECK_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [enabled, away, ready, capable, environmentId, sessionId, engine])

  return null
}

/**
 * Ajustes → Entornos, con su servidor sin responder y una copia aquí:
 * «Recuperar en esta PC» la trae desde esa copia y dice de cuándo es.
 */
export function PresenceRecover() {
  const { t, lang } = useI18n()
  const away = usePresenceStore((state) => state.away)
  const engine = usePresenceStore((state) => state.engine)
  const environments = useEnvironments((state) => state.environments)
  const [busy, setBusy] = useState(false)
  const { ask, dialog } = useConfirm()
  const local = environments.find((item) => item.engine === LOCAL_ENGINE)
  const canHere = local?.state === 'ready' && local.capabilities.presence_v1 === true && local.capabilities[CONTINUE_CAPABILITY] === true
  const copy = away ? presenceCopyOf(engine) : null
  if (!copy || !canHere) return dialog

  const name = environmentLabel(environments.find((item) => item.engine === engine), t('servers.thisComputer'))
  const when = copyWhen(copy.at, lang)

  async function recover() {
    if (!copy) return
    const confirmed = await ask({
      title: t('presence.recover.confirmTitle'),
      body: t('presence.recover.confirmBody', { name, when }),
      confirmLabel: t('presence.recover.confirm'),
      cancelLabel: t('common.cancel'),
    })
    if (!confirmed) return
    setBusy(true)
    try {
      await recoverPresenceHere(copy, lang)
      await usePresenceStore.getState().load(
        useEnvironments.getState().environments
          .filter((item) => item.state === 'ready' && item.capabilities.presence_v1 === true)
          .map((item) => item.engine),
      )
      toast.success(t('presence.recover.done', { when }))
    } catch (error) {
      toast.error(commandMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="presence-home" data-testid="presence-recover">
      <LifeBuoy size={15} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="adv-row-title">{t('presence.recover.title', { name })}</p>
        <p className="adv-row-hint">{t('presence.recover.hint', { name, when })}</p>
      </div>
      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void recover()} data-testid="presence-recover-action">
        {t('presence.recover.action')}
      </button>
      {dialog}
    </div>
  )
}
