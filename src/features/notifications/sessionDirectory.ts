import { engineApi, isCommandError, type SessionSummary } from '../../services/engine'

/**
 * Lo mínimo de una conversación para los avisos: si existe, a qué perfil
 * pertenece y cómo se llama. La lista de sesiones lo trae casi siempre; para
 * una que no está (más allá del tope de la lista, o borrada) se pregunta al
 * Engine y se recuerda lo que hay (#84, #34). Que no exista no se recuerda:
 * una que acaba de nacer puede no estar todavía.
 */
export interface DirectoryEntry {
  exists: boolean
  archived: boolean
  profileId: string | null
  title: string | null
  projectRoot: string | null
}

const cache = new Map<string, DirectoryEntry>()
const inFlight = new Map<string, Promise<DirectoryEntry | null>>()

export function entryOf(row: SessionSummary): DirectoryEntry {
  return {
    exists: true,
    archived: row.state === 'archived',
    profileId: row.rinari_profile_id ?? null,
    title: row.title ?? null,
    projectRoot: row.project_root ?? null,
  }
}

/** Ids repeat between environments: what is remembered is of one of them. */
const keyOf = (sessionId: string, engine: string | undefined) => `${engine ?? ''}\n${sessionId}`

/** `null` si no se pudo saber (Engine caído, error que no es «no existe»): no se borra nada. */
export function lookupSession(sessionId: string, engine?: string): Promise<DirectoryEntry | null> {
  const key = keyOf(sessionId, engine)
  const known = cache.get(key)
  if (known) return Promise.resolve(known)
  const pending = inFlight.get(key)
  if (pending) return pending
  const job: Promise<DirectoryEntry | null> = (engine ? engineApi.sessionGet(sessionId, engine) : engineApi.sessionGet(sessionId))
    .then((result) => {
      const entry = entryOf(result.session)
      // Dropped while it was being asked: what came may be from before.
      if (inFlight.get(key) === job) cache.set(key, entry)
      return entry
    })
    .catch((error: unknown) => {
      if (isCommandError(error) && (error.code === 'NOT_FOUND' || error.code === 'SESSION_NOT_FOUND')) {
        return { exists: false, archived: false, profileId: null, title: null, projectRoot: null }
      }
      return null
    })
    .finally(() => { if (inFlight.get(key) === job) inFlight.delete(key) })
  inFlight.set(key, job)
  return job
}

/** An event that may change what was remembered: a moved conversation belongs to another profile. */
export function onDirectoryEvent(name: string, payload: unknown): void {
  // Projects and profiles take conversations with them, without naming them.
  if (name === 'project.moved' || name.startsWith('profile_bundle.')) {
    cache.clear()
    inFlight.clear()
    return
  }
  if (!name.startsWith('session.')) return
  const value = (payload ?? {}) as { session_id?: unknown; session?: { id?: unknown } }
  for (const id of [value.session_id, value.session?.id]) {
    if (typeof id !== 'string') continue
    for (const key of [...cache.keys(), ...inFlight.keys()]) {
      if (!key.endsWith(`\n${id}`)) continue
      cache.delete(key)
      inFlight.delete(key)
    }
  }
}

/** Solo tests. */
export function resetSessionDirectoryForTests(): void {
  cache.clear()
  inFlight.clear()
}
