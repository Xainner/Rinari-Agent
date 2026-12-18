import { useEffect, useRef } from 'react'
import { installTitleTooltips, type TitleTooltipsHandle } from '../../lib/titleTooltips'

/**
 * Capa de títulos de una ventana: todo `title` se ve con el tooltip de la app
 * (`.r-tip`) y no con el recuadro del sistema. Se monta una vez cerca de la
 * raíz de cada página; no pinta nada en el árbol de React.
 *
 * `calm` es «Reducir animaciones» de esa ventana: en la principal,
 * `useCalmMotion()`; en el orbe y las manos, lo que manda main en su vista.
 */
export function TitleTooltips({ calm = false }: { calm?: boolean }) {
  const handle = useRef<TitleTooltipsHandle | null>(null)
  useEffect(() => {
    const installed = installTitleTooltips(document)
    handle.current = installed
    return () => {
      installed.dispose()
      if (handle.current === installed) handle.current = null
    }
  }, [])
  useEffect(() => {
    handle.current?.setCalm(calm)
  }, [calm])
  return null
}
