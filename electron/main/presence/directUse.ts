/**
 * Las conversaciones de uso directo de este equipo (idea-presencia §7.2,
 * RC-17): cuando Presencia vive en un servidor y usa esta PC con
 * `environment.use`, su herramienta corre aquí, en una conversación propia de
 * este equipo por cada conversación suya de allí.
 *
 * Main necesita saber de cuál es cada una: el navegador que corre en ella es
 * el de Presencia en esta PC (su perfil, y las pestañas de sus bandejas que
 * este equipo le guarda). Se aprende de lo que dice el Engine de aquí: la
 * conversación (linaje `errand` con `brief.direct` y la de allí en
 * `brief.session_id`) y el arranque de cada uso (`turn.started` con `origin`
 * de tipo `environment` y `direct`), que llega antes que cualquier petición
 * de su navegador.
 */

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

export class DirectConversations {
  /** La conversación de uso directo de aquí → la suya en el servidor. */
  private readonly sources = new Map<string, string>()
  /** La suya en el servidor → la de uso directo de aquí. */
  private readonly directs = new Map<string, string>()

  private remember(direct: string, source: string): void {
    if (!direct || !source || direct === source) return
    const before = this.sources.get(direct)
    if (before && before !== source) this.directs.delete(before)
    this.sources.set(direct, source)
    this.directs.set(source, direct)
  }

  /** Una conversación como la da el Engine (`session.list`, `session.created`…). */
  learnSession(value: unknown): void {
    const session = record(value)
    const brief = record(session?.brief)
    if (session?.lineage_kind !== 'errand' || brief?.direct !== true) return
    if (typeof session.id === 'string' && typeof brief.session_id === 'string') this.remember(session.id, brief.session_id)
  }

  /** Un evento del Engine de este equipo. */
  learnEvent(value: unknown): void {
    const frame = record(value)
    const payload = record(frame?.payload)
    if (!payload) return
    if (frame?.event === 'turn.started') {
      const origin = record(payload.origin)
      if (origin?.kind !== 'environment' || !record(origin.direct)) return
      if (typeof payload.session_id === 'string' && typeof origin.session_id === 'string') {
        this.remember(payload.session_id, origin.session_id)
      }
      return
    }
    this.learnSession(payload.session)
  }

  /** Lo que devolvió un comando al Engine de este equipo (una conversación o la lista). */
  learnResult(value: unknown): void {
    const result = record(value)
    if (!result) return
    this.learnSession(result.session)
    if (Array.isArray(result.sessions)) for (const session of result.sessions) this.learnSession(session)
  }

  /** La conversación de Presencia en el servidor para la que corre esta de uso directo. */
  sourceOf(sessionId: string | null | undefined): string | null {
    return sessionId ? (this.sources.get(sessionId) ?? null) : null
  }

  /** La de uso directo de aquí para esa conversación de Presencia en el servidor. */
  directOf(sessionId: string | null | undefined): string | null {
    return sessionId ? (this.directs.get(sessionId) ?? null) : null
  }
}
