/**
 * Los Engines con los que la app trabaja a la vez (plan «Entornos», E2).
 *
 * El de este equipo siempre está. Cada servidor emparejado suma el suyo, con
 * su conexión y su reconexión. Un comando va al Engine de su entorno: el que
 * nombra el renderer o, si no lo nombra, el de la conversación, aprobación o
 * pregunta que lleva (`EngineRoutes`). Sin nada de eso, al de este equipo.
 */

import { EngineCommandError, type EngineStatus, type EngineSupervisor } from './EngineSupervisor'

export const LOCAL_ENGINE = 'local'

export class EnginePool {
  private readonly engines = new Map<string, EngineSupervisor>()

  constructor(private readonly create: (id: string) => EngineSupervisor) {
    this.engines.set(LOCAL_ENGINE, create(LOCAL_ENGINE))
  }

  /** El Engine de este equipo: el navegador nativo, los procesos y el diagnóstico son suyos. */
  local(): EngineSupervisor {
    return this.engines.get(LOCAL_ENGINE) as EngineSupervisor
  }

  has(id: string): boolean {
    return this.engines.has(id)
  }

  /** El Engine de `id`. Uno que ya no está emparejado es un error que se puede explicar. */
  get(id: string | null | undefined): EngineSupervisor {
    const engine = this.engines.get(id ?? LOCAL_ENGINE)
    if (!engine) {
      throw new EngineCommandError('ENGINE_UNKNOWN', 'That environment is no longer paired with this computer')
    }
    return engine
  }

  ids(): string[] {
    return [...this.engines.keys()]
  }

  remotes(): EngineSupervisor[] {
    return [...this.engines.values()].filter((engine) => engine.id !== LOCAL_ENGINE)
  }

  statuses(): EngineStatus[] {
    return [...this.engines.values()].map((engine) => engine.status())
  }

  /**
   * Deja en el grupo justo estos servidores: los nuevos se crean (y se
   * conectan si `start` lo dice), los olvidados se cierran y salen.
   */
  async sync(remoteIds: readonly string[], start: boolean | ((id: string) => boolean) = true): Promise<void> {
    const wanted = new Set(remoteIds)
    for (const [id, engine] of [...this.engines]) {
      if (id === LOCAL_ENGINE || wanted.has(id)) continue
      this.engines.delete(id)
      await engine.shutdown().catch(() => undefined)
    }
    for (const id of remoteIds) {
      if (id === LOCAL_ENGINE || this.engines.has(id)) continue
      const engine = this.create(id)
      this.engines.set(id, engine)
      if (typeof start === 'function' ? start(id) : start) void engine.start().catch(() => undefined)
    }
  }

  /** Conecta los servidores; uno apagado reintenta solo (EngineSupervisor). */
  startRemotes(): void {
    for (const engine of this.remotes()) void engine.start().catch(() => undefined)
  }

  async shutdownAll(): Promise<void> {
    await Promise.all([...this.engines.values()].map((engine) => engine.shutdown().catch(() => undefined)))
  }
}

/** Los campos de una petición o un evento que nombran algo de un entorno. */
const SESSION_KEYS = ['session_id', 'ref', 'session', 'parent_session_id', 'project_id'] as const
const OWNED_KEYS = ['approval_id', 'question_id'] as const

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/**
 * De qué entorno es cada conversación, aprobación y pregunta.
 *
 * Los ids son ULID, únicos entre entornos (continuar en otro entorno crea una
 * conversación nueva, plan «Entornos» §8). Se aprenden de lo que cada Engine
 * dice: sus eventos, las listas de conversaciones y lo que crea. Así un
 * comando de una conversación llega a su Engine aunque el renderer no lo
 * nombre, y el archivo de un turno se pide a quien lo tiene.
 */
export class EngineRoutes {
  private readonly owners = new Map<string, string>()

  private remember(id: unknown, engine: string): void {
    if (typeof id === 'string' && id.length > 0 && id.length <= 200) this.owners.set(id, engine)
  }

  /** Un evento de `engine`: lo que nombra es suyo. */
  learnEvent(engine: string, event: unknown): void {
    const payload = record(record(event)?.payload)
    if (!payload) return
    this.remember(payload.session_id, engine)
    for (const key of OWNED_KEYS) this.remember(payload[key], engine)
    this.remember(record(payload.session)?.id, engine)
  }

  /** Lo que `engine` devolvió: conversaciones listadas o creadas. */
  learnResult(engine: string, result: unknown): void {
    const value = record(result)
    if (!value) return
    this.remember(record(value.session)?.id, engine)
    this.remember(record(value.project)?.id, engine)
    for (const key of ['sessions', 'items', 'projects'] as const) {
      const rows = value[key]
      if (!Array.isArray(rows)) continue
      for (const row of rows) this.remember(record(row)?.id, engine)
    }
    const approvals = value.approvals
    if (Array.isArray(approvals)) {
      for (const row of approvals) this.remember(record(row)?.approval_id, engine)
    }
  }

  /** Una petición que el renderer mandó a `engine` por nombre: la conversación que lleva es de allí. */
  learnParams(engine: string, params: unknown): void {
    const value = record(params)
    if (!value) return
    for (const key of SESSION_KEYS) this.remember(value[key], engine)
  }

  /** El entorno de una petición sin entorno nombrado, por lo que lleva; `null` si nada es conocido. */
  ownerOf(params: unknown): string | null {
    const value = record(params)
    if (!value) return null
    for (const key of [...SESSION_KEYS, ...OWNED_KEYS]) {
      const raw = value[key]
      const owner = typeof raw === 'string' ? this.owners.get(raw) : undefined
      if (owner) return owner
    }
    return null
  }

  /** El entorno de una conversación, si se conoce. */
  sessionOwner(sessionId: string): string | null {
    return this.owners.get(sessionId) ?? null
  }

  /** Un entorno olvidado: lo suyo deja de enrutarse allí. */
  forget(engine: string): void {
    for (const [id, owner] of [...this.owners]) if (owner === engine) this.owners.delete(id)
  }
}
