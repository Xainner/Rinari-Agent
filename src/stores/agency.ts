import { create } from 'zustand'
import { LOCAL_ENGINE } from '../platform/environments'
import { useEnvironments } from './environments'

/**
 * Rinari Agency: en qué espacio está la app y qué página de la Agency se ve.
 *
 * La Agency es un espacio aparte, no una vista más de Normal | Boards: al
 * entrar cambia la barra lateral entera (agentes y equipos en vez de
 * proyectos y conversaciones). Las vistas auxiliares (Ajustes, Motor…) siguen
 * siendo las de siempre. En memoria: al abrir la app se vuelve a Rinari.
 */
export type AgencySpace = 'rinari' | 'agency'

export type AgencyPage =
  | { kind: 'home' }
  | { kind: 'agent'; agentId: string }
  | { kind: 'new-agent' }
  | { kind: 'edit-agent'; agentId: string }
  /** Ajustes de la Agency (D-24), con el agente o el equipo que estaba abierto si había uno. */
  | { kind: 'settings'; agentId: string | null; teamId?: string | null; scope?: 'archived' }
  /** A2: la oficina de un equipo (su chat de grupo, no una conversación con un modelo). */
  | { kind: 'office'; teamId: string }
  /** A2: el puesto de un agente en un equipo, su conversación ahí. */
  | { kind: 'post'; teamId: string; agentId: string }
  | { kind: 'new-team' }
  | { kind: 'edit-team'; teamId: string }
  /** «Arma tu equipo con Rinari»: describir, revisar la propuesta y crearla; con `templateId`, una plantilla para revisar. */
  | { kind: 'build-team'; templateId?: string }

interface AgencyState {
  space: AgencySpace
  page: AgencyPage
  /**
   * Entrar a la Agency. Un chat o un puesto abiertos antes se vuelven a
   * seleccionar fuera de aquí; si no, se vuelve al inicio, para no mostrar
   * la conversación de Rinari como si fuera la del agente.
   */
  enter: () => void
  leave: () => void
  /**
   * An office of another environment took the composer's: `was` is what it had,
   * given back on leaving, and `now` what it was given.
   */
  borrowed: { was: string | null; now: string } | null
  borrowEnvironment: (was: string | null, now: string) => void
  /** La conversación de Rinari a la que volver al salir de la Agency. */
  returnTo: string | null
  rememberRinari: (sessionId: string | null) => void
  openAgent: (agentId: string) => void
  newAgent: () => void
  editAgent: (agentId: string) => void
  openSettings: (agentId?: string | null, teamId?: string | null, scope?: 'archived') => void
  openOffice: (teamId: string) => void
  openPost: (teamId: string, agentId: string) => void
  newTeam: () => void
  editTeam: (teamId: string) => void
  buildTeam: (templateId?: string) => void
  goHome: () => void
  /** Cómo se llama cada agente (id → nombre), para los avisos que llegan con su id. */
  agentNames: Record<string, string>
  /** De quién es cada chat directo: sesión → agente (para «Reglas» en el panel lateral). */
  agentSessions: Record<string, string>
  setAgentSessions: (agents: { id: string; session_id: string | null; name?: string }[], engine?: string) => void
  /** De quién es cada puesto: sesión → equipo y agente (para «Pizarra» en el panel lateral). */
  postSessions: Record<string, { teamId: string; agentId: string }>
  setPostSessions: (teams: { id: string; posts: { agent_id: string; session_id: string }[] }[], engine?: string) => void
  /**
   * Cómo se llama cada conversación de la Agency (chat directo: el agente;
   * puesto: «agente · equipo»): no están en la lista de Rinari, y los avisos
   * y la campana las nombran con esto.
   */
  sessionLabels: Record<string, string>
  setSessionLabels: (labels: Record<string, string>, engine?: string) => void
  /**
   * What each environment listed. The maps above are all of them together: the
   * chats of one stay known while the Agency shows another.
   */
  byEngine: Record<string, Listed>
  /**
   * Otras conversaciones de un agente que la app ya vio (hijos y forks de un
   * chat directo o de un puesto: el Engine les copia el agent_id). Tampoco
   * están en session.list.
   */
  agentRows: Record<string, true>
  markAgentRows: (ids: string[]) => void
  /** Una conversación borrada deja de contar como de la Agency. */
  forgetAgentRow: (id: string) => void
  /** Al cambiar de perfil: eran conversaciones de los agentes del otro (menos las de keep: la que está abierta). */
  clearAgentRows: (keep?: string[]) => void
}

type Listed = Partial<Pick<AgencyState, 'agentSessions' | 'agentNames' | 'postSessions' | 'sessionLabels'>>

/** Replaces what one environment listed; where two share an agent id, the last one listed names it. */
function relist(byEngine: Record<string, Listed>, engine: string, listed: Listed) {
  const rest = { ...byEngine }
  delete rest[engine]
  const next: Record<string, Listed> = { ...rest, [engine]: { ...byEngine[engine], ...listed } }
  const merged = Object.fromEntries((Object.keys(listed) as (keyof Listed)[]).map((key) => [
    key,
    Object.assign({}, ...Object.values(next).map((item) => item[key])),
  ]))
  return { byEngine: next, ...(merged as Listed) }
}

export const useAgencyStore = create<AgencyState>((set) => ({
  byEngine: {},
  space: 'rinari',
  page: { kind: 'home' },
  enter: () => set((state) => ({
    space: 'agency',
    page: state.page.kind === 'agent' || state.page.kind === 'post' ? { kind: 'home' } : state.page,
  })),
  leave: () => set(({ borrowed }) => {
    // A choice made since is the owner's, and stays.
    const environments = useEnvironments.getState()
    if (borrowed && environments.draftEngine === borrowed.now) environments.setDraftEngine(borrowed.was)
    return { space: 'rinari' as const, borrowed: null }
  }),
  borrowed: null,
  borrowEnvironment: (was, now) => set(({ borrowed }) => (
    // A second office: what the owner had is still what the first one found.
    { borrowed: { was: borrowed && borrowed.now === was ? borrowed.was : was, now } }
  )),
  returnTo: null,
  rememberRinari: (sessionId) => set({ returnTo: sessionId }),
  openAgent: (agentId) => set({ space: 'agency', page: { kind: 'agent', agentId } }),
  newAgent: () => set({ space: 'agency', page: { kind: 'new-agent' } }),
  editAgent: (agentId) => set({ space: 'agency', page: { kind: 'edit-agent', agentId } }),
  openSettings: (agentId = null, teamId = null, scope) => set({ space: 'agency', page: { kind: 'settings', agentId, teamId, ...(scope ? { scope } : {}) } }),
  openOffice: (teamId) => set({ space: 'agency', page: { kind: 'office', teamId } }),
  openPost: (teamId, agentId) => set({ space: 'agency', page: { kind: 'post', teamId, agentId } }),
  newTeam: () => set({ space: 'agency', page: { kind: 'new-team' } }),
  editTeam: (teamId) => set({ space: 'agency', page: { kind: 'edit-team', teamId } }),
  buildTeam: (templateId) => set({ space: 'agency', page: { kind: 'build-team', ...(templateId ? { templateId } : {}) } }),
  goHome: () => set({ page: { kind: 'home' } }),
  agentSessions: {},
  agentNames: {},
  setAgentSessions: (agents, engine = LOCAL_ENGINE) => set(({ byEngine }) => relist(byEngine, engine, {
    agentSessions: Object.fromEntries(
      agents.filter((agent) => agent.session_id).map((agent) => [agent.session_id as string, agent.id]),
    ),
    agentNames: Object.fromEntries(agents.filter((agent) => agent.name).map((agent) => [agent.id, agent.name as string])),
  })),
  postSessions: {},
  sessionLabels: {},
  setSessionLabels: (sessionLabels, engine = LOCAL_ENGINE) => set(({ byEngine }) => relist(byEngine, engine, { sessionLabels })),
  agentRows: {},
  markAgentRows: (ids) => set((state) => (
    ids.every((id) => state.agentRows[id])
      ? state
      : { agentRows: { ...state.agentRows, ...Object.fromEntries(ids.map((id) => [id, true as const])) } }
  )),
  forgetAgentRow: (id) => set((state) => {
    if (!state.agentRows[id]) return state
    const agentRows = { ...state.agentRows }
    delete agentRows[id]
    return { agentRows }
  }),
  clearAgentRows: (keep = []) => set((state) => ({
    agentRows: Object.fromEntries(keep.filter((id) => state.agentRows[id]).map((id) => [id, true as const])),
  })),
  setPostSessions: (teams, engine = LOCAL_ENGINE) => set(({ byEngine }) => relist(byEngine, engine, {
    postSessions: Object.fromEntries(
      teams.flatMap((team) => team.posts.map((post) => [post.session_id, { teamId: team.id, agentId: post.agent_id }])),
    ),
  })),
}))

/**
 * Una conversación de la Agency (chat directo o puesto): no está en la lista
 * de Rinari, y eso no la hace desaparecer.
 */
export function isAgencySession(sessionId: string): boolean {
  if (!sessionId) return false
  const state = useAgencyStore.getState()
  return Boolean(
    state.agentSessions[sessionId] || state.postSessions[sessionId] || state.sessionLabels[sessionId] || state.agentRows[sessionId],
  )
}

/**
 * El tutorial de la primera vez (D-20) se ve una vez **por perfil de Rinari**:
 * cada perfil tiene su Agency. Visto o saltado, no vuelve solo.
 */
const TUTORIAL_KEY = 'rinari.agency.tutorial.seen'

function readSeen(): string[] {
  try {
    const raw = window.localStorage.getItem(TUTORIAL_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function agencyTutorialSeen(profileId: string | null): boolean {
  return readSeen().includes(profileId ?? 'default')
}

export function markAgencyTutorialSeen(profileId: string | null): void {
  const id = profileId ?? 'default'
  const seen = readSeen()
  if (seen.includes(id)) return
  try {
    window.localStorage.setItem(TUTORIAL_KEY, JSON.stringify([...seen, id]))
  } catch {
    // Sin almacenamiento, el tutorial puede volver a salir; no rompe nada.
  }
}
