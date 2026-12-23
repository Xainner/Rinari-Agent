import { useEffect, useRef } from 'react'
import { LOCAL_ENGINE } from '../../platform/environments'
import { useUIStore } from '../../stores/ui'
import { inProfile, useProfileStore } from './profileStore'

/**
 * Un cambio de perfil para abrir una conversación concreta (un aviso de otro
 * perfil, #34): esa conversación llega enseguida, así que no se abre un
 * borrador nuevo por el camino.
 */
let arriving = false

/**
 * Cambia al perfil de la conversación si hace falta; resuelve cuando ya está
 * activo. One of no profile is shown in all of them: there is none to go to.
 * `arrives` is false when the conversation goes to a pane and Normal is not
 * going to open it: Normal still leaves the one of the other profile.
 */
export async function switchToProfileOf(profileId: string | null | undefined, arrives = true, engine?: string): Promise<void> {
  const store = useProfileStore.getState()
  // Asked of this computer while a server is in use: what counts is what is active here.
  const active = engine === LOCAL_ENGINE && store.engine && store.engine !== LOCAL_ENGINE ? store.local?.activeId : store.activeId
  if (!profileId || !active || active === profileId) return
  arriving = arrives
  try {
    // Activated where the conversation lives: this computer may not have that profile.
    await store.activate(profileId, engine)
  } catch (error) {
    arriving = false
    throw error
  }
}

interface Options {
  ready: boolean
  /** The open conversation, if any. */
  activeRecord: { id: string; rinari_profile_id?: string | null; lineage_kind?: string | null } | null
  refreshSessions: () => Promise<unknown> | void
  refreshProjects: () => Promise<unknown> | void
  /** Opens a new conversation draft in the active profile. */
  openDraft: () => void
  /** Takes the screen to that draft. Not asked in Boards, which stays where it is. */
  showDraft?: () => void
}

/**
 * Keeps the desktop in step with the active Rinari profile:
 * - loads it once the Engine is ready and again when the window regains
 *   focus (the CLI may have switched it);
 * - refetches the lists when what a profile holds changes (a switch, a move);
 * - when the open conversation is not part of the active profile (a switch,
 *   or it was moved away), starts a new conversation in this profile instead
 *   of leaving work from elsewhere on screen.
 */
export function useProfileWorkspace({ ready, activeRecord, refreshSessions, refreshProjects, openDraft, showDraft }: Options): void {
  const load = useProfileStore((state) => state.load)
  const activeId = useProfileStore((state) => state.activeId)
  const revision = useProfileStore((state) => state.revision)

  useEffect(() => {
    if (ready) void load(undefined, true)
  }, [ready, load])

  // Al volver a la ventana se relee (la CLI pudo cambiar de perfil), pero
  // nunca antes de que el motor esté listo: era un ENGINE_DOWN por arranque (#91).
  useEffect(() => {
    if (!ready) return
    const onFocus = () => void load(undefined, true)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load, ready])

  const firstRevision = useRef(true)
  useEffect(() => {
    if (firstRevision.current) {
      firstRevision.current = false
      return
    }
    void refreshSessions()
    void refreshProjects()
    // Only the revision: the refresh callbacks may change identity per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision])

  const leftFor = useRef<string | null>(null)
  const seen = useRef<{ id: string; profile: string | null | undefined } | null>(null)
  useEffect(() => {
    // Moved to another profile while it was open: that one does leave.
    const moved = seen.current !== null && seen.current.id === activeRecord?.id && seen.current.profile !== activeRecord?.rinari_profile_id
    seen.current = activeRecord ? { id: activeRecord.id, profile: activeRecord.rinari_profile_id } : null
    if (!activeId || !activeRecord) return
    // La Presencia es una sola en todos los perfiles (8-dic): abrirla desde otro
    // perfil no la cambia por un borrador nuevo.
    if (activeRecord.lineage_kind === 'presence' || inProfile(activeRecord, activeId)) {
      leftFor.current = null
      // It is here: a later change of profile is its own.
      arriving = false
      return
    }
    // A list read again (the window back, a reconnection) never replaces the
    // open conversation: each environment has its own active profile.
    if (!moved && useProfileStore.getState().reread === activeId) return
    const key = `${activeRecord.id}:${activeId}`
    if (leftFor.current === key) return
    leftFor.current = key
    if (arriving) {
      arriving = false
      return
    }
    openDraft()
    if (useUIStore.getState().view !== 'board') showDraft?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, activeRecord?.id, activeRecord?.rinari_profile_id])
}
