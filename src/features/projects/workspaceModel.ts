import type { ProjectSummary, SessionSummary } from '../../services/engine'

/**
 * Modelo puro para el sidebar: agrupa sesiones bajo su proyecto por
 * `project_id` (identidad, nunca path matcheado a mano salvo fallback a
 * `project_root` para sesiones que lo traen sin id). Sin React: testeable.
 */
export interface ProjectSection {
  project: ProjectSummary
  sessions: SessionSummary[]
}

export interface PinnedEntry {
  session: SessionSummary
  /** Proyecto de la conversación, para mostrar su nombre; null si es suelta. */
  project: ProjectSummary | null
}

export interface WorkspaceModel {
  /** Conversaciones fijadas, la más reciente primero. No se repiten abajo. */
  pinned: PinnedEntry[]
  /** Una sección por proyecto reciente (aunque no tenga sesiones). */
  sections: ProjectSection[]
  /** CHATs + sesiones sin proyecto resoluble. */
  chats: SessionSummary[]
}

/** Fijadas visibles antes de «Ver más». */
export const PINNED_VISIBLE_LIMIT = 8

/** Nombre de display: última parte de la ruta. Solo presentación. */
export function projectDisplayName(root: string): string {
  const base = root.split(/[/\\]/).filter(Boolean).pop()
  return base && base.length > 0 ? base : root
}

export function buildWorkspaceModel(
  sessions: SessionSummary[],
  projects: ProjectSummary[],
  query = '',
): WorkspaceModel {
  const byId = new Map(projects.map((p) => [p.id, p] as const))
  // By environment too: two of them can have the same folder.
  const at = (engine: string | undefined, root: string) => `${engine ?? 'local'}\n${root}`
  const byRoot = new Map(projects.map((p) => [at(p.engine, p.root), p] as const))
  const buckets = new Map<string, SessionSummary[]>()
  const chats: SessionSummary[] = []
  const pinned: PinnedEntry[] = []

  for (const session of sessions) {
    let projectId: string | null = null
    if (session.project_id && byId.has(session.project_id)) {
      projectId = session.project_id
    } else if (session.project_root) {
      projectId = byRoot.get(at(session.engine, session.project_root))?.id ?? null
    }
    if (session.pinned_at) {
      // Sale de su proyecto o de los chats: una fijada se ve una sola vez.
      pinned.push({ session, project: projectId ? byId.get(projectId)! : null })
    } else if (session.kind === 'PROJECT' && projectId) {
      const bucket = buckets.get(projectId) ?? []
      bucket.push(session)
      buckets.set(projectId, bucket)
    } else {
      chats.push(session)
    }
  }

  pinned.sort((left, right) => (right.session.pinned_at ?? '').localeCompare(left.session.pinned_at ?? ''))
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const sections = projects.map((project) => ({
      project,
      sessions: buckets.get(project.id) ?? [],
    }))
  if (!normalizedQuery) return { pinned, sections, chats }
  const includes = (value: string | null | undefined) =>
    value?.toLocaleLowerCase().includes(normalizedQuery) ?? false
  return {
    pinned: pinned.filter((entry) => includes(entry.session.title) || includes(entry.project?.name)),
    sections: sections
      .map((section) => {
        const projectMatches = includes(section.project.name)
          || includes(section.project.description)
          || includes(section.project.root)
        const matchingSessions = section.sessions.filter((session) => includes(session.title))
        return projectMatches ? section : { ...section, sessions: matchingSessions }
      })
      .filter((section) =>
        includes(section.project.name)
        || includes(section.project.description)
        || includes(section.project.root)
        || section.sessions.length > 0,
      ),
    chats: chats.filter((session) => includes(session.title)),
  }
}

export function sortProjects(projects: ProjectSummary[]): ProjectSummary[] {
  return [...projects].sort((left, right) =>
    Number(Boolean(right.pinned)) - Number(Boolean(left.pinned))
    || (right.last_opened_at ?? '').localeCompare(left.last_opened_at ?? ''),
  )
}

/** Calendar boundaries use local time, including daylight-saving changes. */
export function groupRecentChats(sessions: SessionSummary[], now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()
  const week = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime()
  const groups: { key: 'today' | 'yesterday' | 'week' | 'older'; sessions: SessionSummary[] }[] = [
    { key: 'today', sessions: [] }, { key: 'yesterday', sessions: [] }, { key: 'week', sessions: [] }, { key: 'older', sessions: [] },
  ]
  const date = (session: SessionSummary) => Date.parse(session.last_active_at || session.updated_at) || 0
  for (const session of [...sessions].sort((a, b) => date(b) - date(a))) {
    const time = date(session)
    groups[time >= today ? 0 : time >= yesterday ? 1 : time >= week ? 2 : 3].sessions.push(session)
  }
  return groups.filter(group => group.sessions.length > 0)
}

/**
 * Sesiones hijas bajo su madre (#40, sesiones hijas A1): de una lista,
 * las que cuelgan de otra sesión **de la misma lista** salen de arriba y quedan
 * en `children` de su madre, en el orden en que nacieron. Una hija cuya madre
 * no está en la lista (otro proyecto, cerrada o filtrada) sigue arriba.
 */
export function nestSessions(list: SessionSummary[]): { tops: SessionSummary[]; children: Map<string, SessionSummary[]> } {
  const ids = new Set(list.map((session) => session.id))
  const children = new Map<string, SessionSummary[]>()
  const tops: SessionSummary[] = []
  for (const session of list) {
    const parent = session.parent_session_id
    if (parent && parent !== session.id && ids.has(parent)) {
      const siblings = children.get(parent) ?? []
      siblings.push(session)
      children.set(parent, siblings)
    } else {
      tops.push(session)
    }
  }
  // En el orden en que nacieron: los ids de sesión son ULID, ordenables por fecha.
  for (const siblings of children.values()) siblings.sort((a, b) => a.id.localeCompare(b.id))
  return { tops, children }
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** Cuándo nació una sesión, por su id (un ULID con prefijo, `ses_01H…`); `null` si no lo es. */
export function bornAt(id: string): number | null {
  const ulid = id.slice(id.lastIndexOf('_') + 1)
  if (ulid.length !== 26) return null
  let ms = 0
  for (const char of ulid.slice(0, 10).toUpperCase()) {
    const value = CROCKFORD.indexOf(char)
    if (value < 0) return null
    ms = ms * 32 + value
  }
  return ms
}
