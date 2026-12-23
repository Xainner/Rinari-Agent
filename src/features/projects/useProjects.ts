import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  commandMessage,
  engineApi,
  type ProjectIntelligence,
  type ProjectPatch,
  type ProjectStatus,
  type ProjectSummary,
  type DeletedFiles,
} from '../../services/engine'
import { sortProjects } from './workspaceModel'
import { translate } from '../../i18n'
import { useUIStore } from '../../stores/ui'
import { useProjectExpansionStore } from '../../stores/projectExpansion'
import { setProjectPermissionDefaults } from '../../stores/conversationDraft'
import { useProjectOffersCheck } from '../connectors/connectorStore'
import { useEnvironments } from '../../stores/environments'
import { LOCAL_ENGINE } from '../../platform/environments'
import { folderEngine, folderKey } from './workRoot'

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
 * cachés de lectura (status/intelligence por carpeta: `folderKey`) + mutación
 * delegada. Lo de una carpeta se pide donde está, no en el entorno en uso.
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
  /** Una carpeta de este equipo, la que pide `rinari desktop <carpeta>`: aunque el entorno en uso sea otro. */
  const openProject = useCallback(async (path: string) => {
    try {
      // project.open.created describes the recommended session, not registration.
      const added = await engineApi.projectAdd(path, undefined, undefined, LOCAL_ENGINE)
      if (added.created) {
        useProjectExpansionStore.getState().reveal(added.project.id)
        await refreshProjects()
      }
      const opened = await engineApi.projectOpen(path, LOCAL_ENGINE)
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
  const deleteProject = useCallback(async (projectId: string): Promise<{ files?: DeletedFiles } | null> => {
    try {
      const result = await engineApi.projectDelete(projectId)
      await refreshProjects()
      return { files: result.files }
    } catch (err) {
      toast.error(commandMessage(err))
      return null
    }
  }, [refreshProjects])

  const loadStatus = useCallback((root: string, force = false, engine?: string): Promise<void> => {
    if (!root) return Promise.resolve()
    const key = folderKey(root, engine)
    const pending = statusInFlight.current.get(key)
    if (pending) return pending
    const loadedAt = statusLoadedAt.current.get(key) ?? 0
    if (!force && Date.now() - loadedAt < 3_000) return Promise.resolve()

    const request = engineApi.projectStatus(root, folderEngine(root, engine))
      .then((status) => {
        setStatusByRoot((prev) => ({ ...prev, [key]: status }))
        const engineError = status.status.error?.message ?? null
        setStatusErrorByRoot((prev) => {
          const next = { ...prev }
          if (engineError) next[key] = engineError
          else delete next[key]
          return next
        })
        statusLoadedAt.current.set(key, Date.now())
      })
      .catch((err) => {
        // Carpeta ausente, Git agotado o motor caído son estados distintos;
        // commandMessage conserva el código estructurado del puente.
        setStatusErrorByRoot((prev) => ({ ...prev, [key]: commandMessage(err) }))
      })
      .finally(() => {
        statusInFlight.current.delete(key)
      })
    statusInFlight.current.set(key, request)
    return request
  }, [])

  const loadIntelligence = useCallback(async (root: string, engine?: string): Promise<void> => {
    if (!root) return
    try {
      const intel = await engineApi.projectIntelligence(root, folderEngine(root, engine))
      setIntelByRoot((prev) => ({ ...prev, [folderKey(root, engine)]: intel }))
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }, [])

  const trustProject = useCallback(async (root: string, where?: string): Promise<boolean> => {
    try {
      const engine = folderEngine(root, where)
      await engineApi.projectTrust(root, engine)
      const intel = await engineApi.projectIntelligence(root, engine)
      setIntelByRoot((prev) => ({ ...prev, [folderKey(root, where)]: intel }))
      toast.success(translate(useUIStore.getState().lang, 'project.trusted'))
      // Confiar puede destapar servidores del .mcp.json: se pregunta ya.
      useProjectOffersCheck.getState().check(root, engine)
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
