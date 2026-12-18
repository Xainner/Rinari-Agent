import { platform } from '../../platform'
import { useEnvironments } from '../../stores/environments'
import { gatherLibraries, missingConnections, SECRET_COPY_CAPABILITY, type MissingConnection } from '../library/library'
import { voiceApi } from './api'

/**
 * La conexión de voz que le falta al Engine de otro entorno para llamar allí
 * (las claves no viajan con la biblioteca, E7c): el proveedor que su capa
 * usa, si en ese entorno no tiene su clave y otro la tiene conectada.
 * Una capa con llave propia (no es un proveedor) no se copia sellada: allí
 * se pone en sus Ajustes.
 */
export async function missingVoiceKey(engine: string, thisComputer: string): Promise<MissingConnection | null> {
  const settings = await voiceApi.settings(engine)
  if (!settings.provider_id) return null
  const { providers } = await platform().command<{ providers: Array<{ id: string; alias: string }> }>('provider_list', undefined, { engine })
  const alias = providers.find((item) => item.id === settings.provider_id)?.alias
  const environments = useEnvironments.getState().environments
  const canCopy = (id: string) => environments.find((item) => item.engine === id)?.capabilities[SECRET_COPY_CAPABILITY] === true
  const libraries = await gatherLibraries(environments, thisComputer)
  return (
    missingConnections(libraries, canCopy).find(
      (item) =>
        item.engine === engine &&
        item.kind === 'provider' &&
        (item.key === `id:${settings.provider_id}` || (alias !== undefined && item.name === alias)),
    ) ?? null
  )
}
