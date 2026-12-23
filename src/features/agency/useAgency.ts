import { useCallback, useEffect, useRef, useState } from 'react'
import { LOCAL_ENGINE, contextEngine, onContextEngineChange } from '../../platform/environments'
import { engineApi, onEngineEvent } from '../../services/engine'
import { isAgencySession, useAgencyStore } from '../../stores/agency'
import { useProfileStore } from '../profiles/profileStore'
import type { AgencyAgent, AgencyStatus, AgencyTeam } from './types'

/** Eventos de la Agency que cambian lo que dice: sus agentes, sus equipos, si está detenida y lo que espera al dueño. */
const AGENCY_EVENTS = new Set(['agency.agent.changed', 'agency.team.changed', 'agency.stopped', 'agency.chain.stopped', 'agency.office.message', 'profile_bundle.activated'])
/** Eventos de una conversación: cuentan solo si es de la Agency (un chat directo o un puesto). */
const SESSION_EVENTS = new Set([
  'turn.started',
  'turn.completed',
  'turn.failed',
  'turn.cancelled',
  'turn.stopped',
  'approval.requested',
  'approval.resolved',
])
/** Una ráfaga de eventos es una sola recarga. */
const RELOAD_DEBOUNCE_MS = 250

export interface AgencyData {
  agents: AgencyAgent[]
  /** A2: vacío sin `agency_teams_v1`. */
  teams: AgencyTeam[]
  status: AgencyStatus | null
  loaded: boolean
  /** «Detener a todos» paró el tablero de este perfil, hasta reanudarlo (`agency_board_v2`). */
  halted: boolean
  /** The environment these agents and teams live in: what is done to all of them goes there. */
  engine: string
  reload: () => Promise<void>
}

/**
 * Los agentes del perfil activo y el estado de la tarjeta, al día con los
 * eventos del Engine. Sin la capacidad `agency_agents_v1` no pide nada: la
 * Agency no se ofrece si esta versión de Rinari no la tiene.
 *
 * Son los de un entorno: el que estaba en uso al pedirlos. Lo que pase en ese
 * los vuelve a pedir allí, aunque ahora se use otro.
 */
export function useAgency(enabled: boolean, teamsEnabled = false, haltEnabled = false): AgencyData {
  const [agents, setAgents] = useState<AgencyAgent[]>([])
  const [teams, setTeams] = useState<AgencyTeam[]>([])
  // The posts of the loaded teams: their turns count even if the owner never
  // opened them (the store only learns a post's session when it is opened).
  const postSessions = useRef(new Set<string>())
  postSessions.current = new Set(teams.flatMap((team) => team.posts.map((post) => post.session_id)))
  const [status, setStatus] = useState<AgencyStatus | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [halted, setHalted] = useState(false)
  const [listed, setListed] = useState(contextEngine)
  const listedRef = useRef(listed)
  // The environment whose list is on screen.
  const shownRef = useRef(listed)
  // Numbered: an older answer arriving late never overwrites a newer one that
  // was shown. If the newest fails, the last good one of the same profile stays.
  const seq = useRef(0)
  const applied = useRef(0)
  // The reload an event asked for, still waiting.
  const pending = useRef<number | undefined>(undefined)

  const load = useCallback(async (from: string) => {
    if (!enabled) return
    const mine = ++seq.current
    // The profile the Engine answers for. Unknown (null) while the app still
    // loads its profiles: the answer is then for the Engine's active profile,
    // never «another profile».
    const asked = useProfileStore.getState().activeId
    try {
      const [list, current, teamList, settings] = await Promise.all([
        engineApi.agencyAgents(undefined, from),
        engineApi.agencyStatus(from),
        teamsEnabled ? engineApi.agencyTeams(from) : Promise.resolve({ teams: [] as AgencyTeam[] }),
        haltEnabled ? engineApi.agencySettings(from) : Promise.resolve(null),
      ])
      const now = useProfileStore.getState().activeId
      if (mine < applied.current || (asked !== null && now !== null && now !== asked)) return
      const profile = now ?? asked ?? 'default'
      applied.current = mine
      // An answer from the environment just left does not make its events count again.
      if (from === contextEngine()) listedRef.current = from
      shownRef.current = from
      setListed(from)
      // `agency_audit_v1` says it in the status too; either one is enough.
      setHalted(Boolean(settings?.stopped_profiles?.includes(profile)) || current?.stopped === true)
      setAgents(list.agents)
      setStatus(current)
      setTeams(teamList.teams)
      useAgencyStore.getState().setAgentSessions(list.agents, from)
      useAgencyStore.getState().setPostSessions(teamList.teams, from)
      const names = new Map(list.agents.map((agent) => [agent.id, agent.name]))
      useAgencyStore.getState().setSessionLabels(Object.fromEntries([
        ...list.agents.filter((agent) => agent.session_id).map((agent) => [agent.session_id as string, agent.name]),
        // Never a raw id: a post whose agent is unknown is named by its team.
        ...teamList.teams.flatMap((team) => team.posts.map((post) => [post.session_id, names.has(post.agent_id) ? `${names.get(post.agent_id)} · ${team.name}` : team.name])),
      ]), from)
    } catch {
      // El Engine puede estar reiniciando: se conserva lo último que se supo.
      // If the environment in use is the one that cannot be read (off, or an
      // older Rinari), what stays on screen keeps hearing its own events.
      if (mine === seq.current && from === contextEngine()) listedRef.current = shownRef.current
    } finally {
      if (mine === seq.current || mine === applied.current) setLoaded(true)
    }
  }, [enabled, teamsEnabled, haltEnabled])
  const reload = useCallback(() => load(contextEngine()), [load])

  // A profile switch (or the active profile becoming known) reloads: what was
  // shown belonged to the profile before.
  useEffect(() => {
    if (!enabled) return
    return useProfileStore.subscribe((state, previous) => {
      if (state.activeId !== previous.activeId) void reload()
    })
  }, [enabled, reload])

  // Its screens ask the environment in use (a team names no conversation): the
  // Agency listed is that one's, also after opening a chat of another.
  useEffect(() => {
    if (!enabled) return
    return onContextEngineChange(() => {
      // What was asked for the one left would arrive last, and win.
      window.clearTimeout(pending.current)
      listedRef.current = contextEngine()
      void reload()
    })
  }, [enabled, reload])

  useEffect(() => {
    if (!enabled) return
    void reload()
    let stop: (() => void) | undefined
    let disposed = false
    const later = (from: string) => {
      window.clearTimeout(pending.current)
      pending.current = window.setTimeout(() => void load(from), RELOAD_DEBOUNCE_MS)
    }
    void onEngineEvent((event) => {
      const from = event.engine ?? LOCAL_ENGINE
      // What happens elsewhere says nothing of the ones listed, nor of the ones in use.
      if (from !== listedRef.current && from !== contextEngine()) return
      if (AGENCY_EVENTS.has(event.event)) later(from)
      else if (SESSION_EVENTS.has(event.event)) {
        const sessionId = (event.payload as { session_id?: unknown } | undefined)?.session_id
        // Any turn of Rinari's own conversations is not the Agency's business.
        if (typeof sessionId === 'string' && (isAgencySession(sessionId) || postSessions.current.has(sessionId))) later(from)
      }
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    })
    return () => {
      disposed = true
      window.clearTimeout(pending.current)
      stop?.()
    }
  }, [enabled, load, reload])

  return { agents, teams, status, loaded, halted, engine: listed, reload }
}
