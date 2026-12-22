import type { SessionSummary } from '../../services/engine'

/**
 * La carpeta en la que trabaja una conversación de proyecto: la del proyecto o,
 * si es hija y tiene una copia propia, esa copia. Sus cambios, su rama y sus
 * puntos son de ahí; su proyecto sigue siendo `project_root`.
 */
export function workRoot(session: Pick<SessionSummary, 'project_root' | 'work_root'> | null | undefined): string | null {
  return session?.work_root ?? session?.project_root ?? null
}
