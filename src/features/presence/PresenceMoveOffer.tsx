import { useEffect, useRef } from 'react'
import { toast } from 'sonner'

import { useConfirm } from '../../components/ui/useConfirm'
import { useI18n } from '../../i18n'
import { LOCAL_ENGINE } from '../../platform/environments'
import { commandMessage, engineApi } from '../../services/engine'
import { environmentLabel, useEnvironments, type EnvironmentView } from '../../stores/environments'
import { markRecovered, recoveredFrom, usePresenceStore } from '../../stores/presence'
import { CONTINUE_CAPABILITY, movePresence, presenceMoving } from '../environments/continueElsewhere'
import { copyWhen } from './presenceCopy'
import { offerDirectUse } from './PresenceDirect'
import { offerProviderKey } from '../environments/providerKey'

const ASKED_KEY = 'rinari.presence.moveOffer.v1'

/** Los servidores a los que ya se les preguntó, por el id de su entorno. */
function askedServers(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(ASKED_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function markAsked(environmentId: string): void {
  try {
    localStorage.setItem(ASKED_KEY, JSON.stringify([...new Set([...askedServers(), environmentId])]))
  } catch {
    // Sin almacenamiento se vuelve a preguntar en la próxima conexión: nada se rompe.
  }
}

/** Un servidor conectado que puede tenerla y al que no se le ha preguntado. */
export function serverToOffer(environments: EnvironmentView[], asked: string[]): EnvironmentView | null {
  const here = environments.find((item) => item.engine === LOCAL_ENGINE)
  if (!here?.capabilities[CONTINUE_CAPABILITY]) return null
  return environments.find((item) =>
    item.kind === 'remote' &&
    item.state === 'ready' &&
    !!item.environmentId &&
    !asked.includes(item.environmentId) &&
    item.capabilities.presence_v1 === true &&
    item.capabilities[CONTINUE_CAPABILITY] === true,
  ) ?? null
}

/** Los entornos conectados que conocen el modo: a los que se les vuelve a preguntar. */
function presenceEngines(): string[] {
  return useEnvironments.getState().environments
    .filter((item) => item.state === 'ready' && item.capabilities.presence_v1 === true)
    .map((item) => item.engine)
}

/**
 * Dónde vive Rinari cuando hay un servidor (plan 0.4.6 §11.5; idea-presencia
 * §7.1).
 *
 * Pieza 2: con Rinari viviendo en esta PC, la primera vez que conecta un
 * servidor que puede tenerla y no la tiene, la app pregunta una vez si mudarla.
 * Allí sigue encendida con la PC apagada y los chats le llegan directo. Con un
 * «no», sigue aquí y no se vuelve a preguntar: se cambia en Ajustes → Entornos.
 *
 * Pieza 3: nunca hay dos. Si también está encendida en otro sitio, manda la del
 * servidor; la otra se suelta (queda como chat «Rinari (anterior)») y se dice.
 *
 * Pieza 4: recuperada en esta PC desde la copia de un servidor que no
 * respondía, si ese servidor vuelve con la suya, el dueño elige con cuál se
 * queda; cerrar la pregunta no cuenta como elegir.
 */
export default function PresenceMoveOffer() {
  const { t, lang } = useI18n()
  const environments = useEnvironments((state) => state.environments)
  const supported = usePresenceStore((state) => state.supported)
  const enabled = usePresenceStore((state) => state.enabled)
  const engine = usePresenceStore((state) => state.engine)
  const duplicates = usePresenceStore((state) => state.duplicates)
  const contested = usePresenceStore((state) => state.contested)
  const { ask, dialog } = useConfirm()
  const busy = useRef(false)
  const releasing = useRef(false)
  const choosing = useRef(false)

  useEffect(() => {
    if (!contested || choosing.current) return
    choosing.current = true
    const server = environmentLabel(useEnvironments.getState().environments.find((item) => item.engine === contested), t('servers.thisComputer'))
    const recovered = recoveredFrom()
    void (async () => {
      try {
        const keepHere = await ask({
          title: t('presence.contest.title', { name: server }),
          body: t('presence.contest.body', { name: server, when: recovered ? copyWhen(recovered.at, lang) : '' }),
          confirmLabel: t('presence.contest.here'),
          cancelLabel: t('presence.contest.there', { name: server }),
          dismissable: false,
        })
        if (keepHere) {
          await engineApi.presenceRelease(contested, lang)
          markRecovered(null)
          toast.success(t('presence.contest.keptHere', { name: server }))
        } else {
          await engineApi.presenceRelease(LOCAL_ENGINE, lang)
          markRecovered(null)
          usePresenceStore.getState().setEngine(contested)
          toast.success(t('presence.home.moved', { name: server }))
        }
      } catch (error) {
        toast.error(commandMessage(error))
      } finally {
        await usePresenceStore.getState().load(presenceEngines()).catch(() => undefined)
        choosing.current = false
      }
    })()
  }, [contested, ask, t, lang])

  useEffect(() => {
    if (duplicates.length === 0 || releasing.current || presenceMoving.current) return
    releasing.current = true
    const thisComputer = t('servers.thisComputer')
    const nameOf = (id: string) => environmentLabel(useEnvironments.getState().environments.find((item) => item.engine === id), thisComputer)
    void (async () => {
      try {
        for (const other of duplicates) {
          const { released } = await engineApi.presenceRelease(other, lang)
          if (released) toast.info(t('presence.duplicate.released', { name: nameOf(engine), other: nameOf(other) }))
        }
      } catch (error) {
        toast.error(commandMessage(error))
      } finally {
        await usePresenceStore.getState().load(presenceEngines()).catch(() => undefined)
        releasing.current = false
      }
    })()
  }, [duplicates, engine, t, lang])

  useEffect(() => {
    if (!supported || !enabled || engine !== LOCAL_ENGINE || busy.current) return
    const server = serverToOffer(environments, askedServers())
    if (!server?.environmentId) return
    const environmentId = server.environmentId
    busy.current = true
    void (async () => {
      try {
        const { presence } = await engineApi.presenceGet(server.engine)
        // Una vez por servidor, diga lo que diga el dueño.
        markAsked(environmentId)
        // Si allí ya vive una, nunca habrá dos: eso no se ofrece aquí.
        if (presence.enabled) return
        const thisComputer = t('servers.thisComputer')
        const name = environmentLabel(server, thisComputer)
        const confirmed = await ask({
          title: t('presence.offer.title', { name }),
          body: t('presence.offer.body', { name }),
          confirmLabel: t('presence.offer.move'),
          cancelLabel: t('presence.offer.notNow'),
        })
        if (!confirmed) return
        const store = usePresenceStore.getState()
        await movePresence(LOCAL_ENGINE, server.engine, lang, thisComputer, (key) => offerProviderKey(key, server.engine, ask, t, thisComputer))
        store.setEngine(server.engine)
        await store.load(presenceEngines())
        toast.success(t('presence.home.moved', { name }))
        // Ya allí: ¿puede usar esta PC desde el servidor? (idea-presencia §7.2)
        await offerDirectUse(server, ask, t)
      } catch (error) {
        toast.error(commandMessage(error))
      } finally {
        busy.current = false
      }
    })()
  }, [supported, enabled, engine, environments, ask, t, lang])

  return dialog
}
