import { toast } from 'sonner'

import type { ConfirmOptions } from '../../components/ui/useConfirm'
import type { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { useEnvironments } from '../../stores/environments'
import { copyErrorText, gatherLibraries, missingConnections, SECRET_COPY_CAPABILITY, type MissingConnection } from '../library/library'

type Translate = ReturnType<typeof useI18n>['t']

/**
 * La clave del proveedor de una conversación que falta en `target`, y desde
 * dónde se puede copiar (E7c, D30). Las definiciones viajan con la biblioteca,
 * las claves no: allí el modelo «se conserva» pero su primer turno fallaría.
 * `libraryKey` es la del proveedor en la comprobación previa (`check.model`).
 */
export async function missingProviderKey(libraryKey: string | null | undefined, target: string, thisComputer: string): Promise<MissingConnection | null> {
  if (!libraryKey) return null
  const environments = useEnvironments.getState().environments
  const canCopy = (engine: string) => environments.find((item) => item.engine === engine)?.capabilities[SECRET_COPY_CAPABILITY] === true
  const libraries = await gatherLibraries(environments, thisComputer)
  return missingConnections(libraries, canCopy).find((item) => item.engine === target && item.kind === 'provider' && item.key === libraryKey) ?? null
}

/** Sellada para ese entorno: ni la clave ni el sobre pasan por aquí. */
export async function copyProviderKey(missing: MissingConnection): Promise<void> {
  const source = missing.sources[0]
  if (!source) throw new Error('no-source')
  await platform().engines.copySecret({ from: source.engine, to: missing.engine, kind: 'provider', key: missing.key })
}

/**
 * Antes de que empiece allí: si a su modelo le falta la clave, se ofrece
 * copiarla; si nadie la tiene, se dice dónde ponerla. Nada de esto detiene
 * la mudanza.
 */
export async function offerProviderKey(
  libraryKey: string | null | undefined,
  target: string,
  ask: (options: ConfirmOptions) => Promise<boolean>,
  t: Translate,
  thisComputer: string,
): Promise<void> {
  const missing = await missingProviderKey(libraryKey, target, thisComputer).catch(() => null)
  if (!missing) return
  const source = missing.sources[0]
  if (!source) {
    toast.info(t('continue.keyType', { provider: missing.name, where: missing.where }))
    return
  }
  const copy = await ask({
    title: t('continue.keyAskTitle', { provider: missing.name, where: missing.where }),
    body: t('continue.keyAskBody', { provider: missing.name, where: missing.where, from: source.where }),
    confirmLabel: t('library.connect.copy', { where: source.where }),
    cancelLabel: t('presence.direct.notNow'),
  })
  if (!copy) return
  try {
    await copyProviderKey(missing)
    toast.success(t('library.connect.copied', { name: missing.name, where: missing.where }))
  } catch (error) {
    toast.error(copyErrorText(t, error))
  }
}
