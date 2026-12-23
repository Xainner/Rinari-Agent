import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'
import type { SessionSummary } from '../../services/engine'

/**
 * La carpeta en la que trabaja una conversación de proyecto: la del proyecto o,
 * si es hija y tiene una copia propia, esa copia. Sus cambios, su rama y sus
 * puntos son de ahí; su proyecto sigue siendo `project_root`.
 */
export function workRoot(session: Pick<SessionSummary, 'project_root' | 'work_root'> | null | undefined): string | null {
  return session?.work_root ?? session?.project_root ?? null
}

/** El entorno de una carpeta: el que se dice o, si no, el de su proyecto. `undefined`: nadie lo sabe. */
export function folderEngine(root: string, engine?: string | null): string | undefined {
  return engine ?? engineOfSession(root) ?? undefined
}

/**
 * Lo que distingue a una carpeta de las demás. La ruta sola no: dos servidores
 * pueden tener la misma, y son dos carpetas con sus ramas y sus cambios.
 */
export function folderKey(root: string, engine?: string | null): string {
  const home = folderEngine(root, engine)
  return home && home !== LOCAL_ENGINE ? `${home}\u0000${root}` : root
}
