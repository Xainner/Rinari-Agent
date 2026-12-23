import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  commandMessage,
  engineApi,
  type ProjectIntelligence,
  type ProjectPatch,
  type ProjectStatus,
  type ProjectSummary,
} from '../../services/engine'
import { sortProjects } from './workspaceModel'
import { translate } from '../../i18n'
import { useUIStore } from '../../stores/ui'
import { useProjectExpansionStore } from '../../stores/projectExpansion'
import { setProjectPermissionDefaults } from '../../stores/conversationDraft'
import { useProjectOffersCheck } from '../connectors/connectorStore'
import { useEnvironments } from '../../stores/environments'
import { LOCAL_ENGINE } from '../../platform/environments'

/** Este equipo y los servidores conectados ahora. */
function onlineEngines(): string[] {
  return useEnvironments
    .getState()
    .environments.filter((item) => item.engine === LOCAL_ENGINE || item.state === 'ready')
    .map((item) => item.engine)
}

/**
 * Projects: proyectos recientes del engine, apertura, estado Git vivo e
 * inteligencia. Identidad y metadata siempre engine-owned; aquí solo
 * cachés de lectura (status/intelligence por root) + mutación delegada.
 */
export function useProjects(options: { engineReady: boolean }) {
  const { engineReady } = options
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [archivedProjects, setArchivedProjects] = useState<ProjectSummary[]>([])
  const [projectsError, setProjectsError] = useState<string | null>(null)
  const [statusByRoot, setStatusByRoot] = useState<Record<string, ProjectStatus>>({})
  const [statusErrorByRoot, setStatusErrorByRoot] = useState<Record<string, string>>({})
  const [intelByRoot, setIntelByRoot] = useState<Record<string, ProjectIntelligence>>({})
  const statusInFlight = useRef(new Map<string, Promise<void>>())
  const statusLoadedAt = useRef(new Map<string, number>())

  const refreshProjects = useCallback(async (): Promise<void> => {
    try {
      // Los proyectos de cada entorno conectado (E2): las conversaciones de un
      // servidor cuelgan de proyectos del servidor.
      const engines = onlineEngines()
      const lists = await Promise.allSettled(
        engines.map((engine) => Promise.all([engineApi.projectRecents(undefined, engine), engineApi.projectList(true, engine)])),
      )
      const localFailure = lists.find((outcome, index) => outcome.status === 'rejected' && engines[index] === LOCAL_ENGINE)
      if (localFailure && localFailure.status === 'rejected') throw localFailure.reason
      const recent = { projects: lists.flatMap((outcome) => (outcome.status === 'fulfilled' ? outcome.value[0].projects : [])) }
      const all = { projects: lists.flatMap((outcome) => (outcome.status === 'fulfilled' ? outcome.value[1].projects : [])) }
      const byRecent = new Map(recent.projects.map((project) => [project.id, project] as const))
      const active = sortProjects(all.projects
        .filter((project) => !project.archived)
        .map((project) => ({ ...project, ...byRecent.get(project.id) }))
      )
      setProjects(active)
      // De project.list: es la que siempre trae el valor por defecto de permisos.
      setProjectPermissionDefaults(all.projects)
      setArchivedProjects(all.projects.filter((project) => project.archived))
      setProjectsError(null)
    } catch (err) {
      setProjectsError(commandMessage(err))
      toast.error(commandMessage(err))
    }
  }, [])

  useEffect(() => {
    if (engineReady) void refreshProjects()
  }, [engineReady, refreshProjects])

  /** Registra (sin inicializar) y devuelve proyecto + sesión recomendada. */
  const openProject = useCallback(async (path: string) => {
    try {
      // project.open.created describes the recommended session, not registration.
      const added = await engineApi.projectAdd(path)
      if (added.created) {
        useProjectExpansionStore.getState().reveal(added.project.id)
        await refreshProjects()
      }
      const opened = await engineApi.projectOpen(path)
      if (opened.created) useProjectExpansionStore.getState().reveal(opened.project.id)
      return opened
    } catch (err) {
      toast.error(commandMessage(err))
      return null
    }
  }, [refreshProjects])

  const updateProject = useCallback(async (
    projectId: string,
    changes: ProjectPatch,
  ): Promise<boolean> => {
    try {
      await engineApi.projectUpdate(projectId, changes)
      await refreshProjects()
      return true
    } catch (err) {
      toast.error(commandMessage(err))
      return false
    }
  }, [refreshProjects])

  const removeProject = useCallback(async (
    projectId: string,
    sessionPolicy: 'keep' | 'archive' | 'delete' = 'archive',
  ): Promise<boolean> => {
    try {
      await engineApi.projectRemove(projectId, sessionPolicy)
      await refreshProjects()
      return true
    } catch (err) {
      toast.error(commandMessage(err))
      return false
    }
  }, [refreshProjects])

  /** Borrado definitivo de un proyecto ya archivado (el Engine lo exige). */
  const deleteProject = useCallback(async (projectId: string): Promise<number | null> => {
    try {
      const result = await engineApi.projectDelete(projectId)
      await refreshProjects()
      return result.sessions_deleted
    } catch (err) {
      toast.error(commandMessage(err))
      return null
    }
  }, [refreshProjects])

  const loadStatus = useCallback((root: string, force = false, engine?: string): Promise<void> => {
    if (!root) return Promise.resolve()
    const pending = statusInFlight.current.get(root)
    if (pending) return pending
    const loadedAt = statusLoadedAt.current.get(root) ?? 0
    if (!force && Date.now() - loadedAt < 3_000) return Promise.resolve()

    const request = engineApi.projectStatus(root, engine)
      .then((status) => {
        setStatusByRoot((prev) => ({ ...prev, [root]: status }))
        const engineError = status.status.error?.message ?? null
        setStatusErrorByRoot((prev) => {
          const next = { ...prev }
          if (engineError) next[root] = engineError
          else delete next[root]
          return next
        })
        statusLoadedAt.current.set(root, Date.now())
      })
      .catch((err) => {
        // Carpeta ausente, Git agotado o motor caído son estados distintos;
        // commandMessage conserva el código estructurado del puente.
        setStatusErrorByRoot((prev) => ({ ...prev, [root]: commandMessage(err) }))
      })
      .finally(() => {
        statusInFlight.current.delete(root)
      })
    statusInFlight.current.set(root, request)
    return request
  }, [])

  const loadIntelligence = useCallback(async (root: string): Promise<void> => {
    if (!root) return
    try {
      const intel = await engineApi.projectIntelligence(root)
      setIntelByRoot((prev) => ({ ...prev, [root]: intel }))
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }, [])

  const trustProject = useCallback(async (root: string): Promise<boolean> => {
    try {
      await engineApi.projectTrust(root)
      const intel = await engineApi.projectIntelligence(root)
      setIntelByRoot((prev) => ({ ...prev, [root]: intel }))
      toast.success(translate(useUIStore.getState().lang, 'project.trusted'))
      // Confiar puede destapar servidores del .mcp.json: se pregunta ya.
      useProjectOffersCheck.getState().check(root)
      return true
    } catch (err) {
      toast.error(commandMessage(err))
      return false
    }
  }, [])

  return {
    projects,
    archivedProjects,
    projectsError,
    refreshProjects,
    openProject,
    updateProject,
    removeProject,
    deleteProject,
    statusByRoot,
    statusErrorByRoot,
    loadStatus,
    intelByRoot,
    loadIntelligence,
    trustProject,
  }
}

export type Projects = ReturnType<typeof useProjects>
