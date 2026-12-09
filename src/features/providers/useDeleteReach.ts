import { useEffect, useState } from 'react'

import { useI18n } from '../../i18n'
import { contextEngine } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import { gatherLibraries, type EnvironmentLibrary } from '../library/library'

/**
 * Dónde más se borra un proveedor de tu biblioteca (K1): quitarlo aquí lo
 * quita en cada entorno que lo comparte, y eso se dice antes de confirmar.
 * Devuelve los nombres de esos entornos; vacío si no viaja con la biblioteca.
 */
export function deleteReach(libraries: EnvironmentLibrary[], engine: string, alias: string): string[] {
  const shared = (library: EnvironmentLibrary) =>
    (library.view?.items ?? []).some((item) => item.kind === 'provider' && item.label === alias)
  const here = libraries.find((library) => library.engine === engine)
  if (!here || !shared(here)) return []
  const names = [
    ...(here.view?.hubs ?? []).map((hub) => hub.name),
    ...libraries.filter((library) => library.engine !== engine && shared(library)).map((library) => library.label),
  ].filter(Boolean)
  return [...new Set(names)]
}

export function useDeleteReach(alias: string | null): string[] {
  const { t } = useI18n()
  const here = t('library.here')
  const environments = useEnvironments((state) => state.environments)
  const [reach, setReach] = useState<string[]>([])

  useEffect(() => {
    setReach([])
    if (!alias) return
    let alive = true
    const engine = contextEngine()
    void gatherLibraries(environments, here)
      .then((libraries) => { if (alive) setReach(deleteReach(libraries, engine, alias)) })
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // Solo al abrir el diálogo para un proveedor: los entornos no cambian ahí.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alias])

  return reach
}
