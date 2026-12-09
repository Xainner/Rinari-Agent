import { useEffect, useRef, useState } from 'react'

import { useI18n } from '../../i18n'
import { contextEngine } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import {
  LIBRARY_CAPABILITY,
  SECRET_COPY_CAPABILITY,
  gatherLibraries,
  missingConnections,
  type MissingConnection,
} from '../library/library'

/**
 * Un proveedor con clave que no la tiene en este entorno llegó de tu
 * biblioteca: las claves no viajan solas (E7c). Devuelve su entrada de «Falta
 * conectar», con los entornos desde los que se puede copiar, o `null`.
 */
export function useMissingKey(alias: string, missing: boolean): MissingConnection | null {
  const { t } = useI18n()
  const here = t('library.here')
  const environments = useEnvironments((state) => state.environments)
  const environmentsRef = useRef(environments)
  environmentsRef.current = environments
  // Solo cambia cuando entra o sale un entorno que sabe sincronizar.
  const capableKey = environments
    .filter((item) => item.state === 'ready' && item.capabilities[LIBRARY_CAPABILITY] === true)
    .map((item) => `${item.engine}:${item.capabilities[SECRET_COPY_CAPABILITY] === true}`)
    .join('|')
  const [found, setFound] = useState<MissingConnection | null>(null)

  useEffect(() => {
    if (!missing) {
      setFound(null)
      return
    }
    let alive = true
    const engine = contextEngine()
    const current = environmentsRef.current
    const canCopy = (id: string) => current.find((item) => item.engine === id)?.capabilities[SECRET_COPY_CAPABILITY] === true
    void gatherLibraries(current, here)
      .then((libraries) => {
        if (!alive) return
        const entry = missingConnections(libraries, canCopy)
          .find((item) => item.engine === engine && item.kind === 'provider' && item.name === alias)
        setFound(entry ?? null)
      })
      .catch(() => alive && setFound(null))
    return () => {
      alive = false
    }
  }, [alias, missing, here, capableKey])

  return found
}
