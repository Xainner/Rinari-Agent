import { useLayoutEffect, useMemo, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { contextEngine, engineOfSession, LOCAL_ENGINE, rememberSessionEngine } from '../../platform/environments'
import { setBoardScope, useBoardStore, type BoardPane } from '../../stores/board'
import { attentionCounts, useBoardStatusStore, type BoardAttentionCounts } from '../../stores/boardStatus'
import { environmentOf, useEnvironments } from '../../stores/environments'
import { useProfileStore } from '../profiles/profileStore'
import { switchToProfileOf } from '../profiles/useProfileWorkspace'
import { useOptionalEngineData } from '../engine/EngineContext'

/** What says whose a pane is: the conversations and the projects the app knows. */
export type PaneOwners = {
  sessionsById: Record<string, { rinari_profile_id?: string | null } | undefined>
  projects: ReadonlyArray<{ id: string; rinari_profile_id?: string | null }>
}

/** The owners the app last drew the board with, for whatever runs outside React. */
let owners: PaneOwners | null = null

/**
 * The profile a pane belongs to: its conversation's, or for a draft its
 * project's. While neither is loaded or says it, and for a general draft, the
 * one it was opened in. `null` while nobody knows.
 */
export function paneProfile(pane: BoardPane, data: PaneOwners | null = owners): string | null {
  const owner = pane.sessionId
    ? data?.sessionsById[pane.sessionId]
    : data?.projects.find((item) => item.id === pane.draft?.projectId)
  return owner?.rinari_profile_id ?? pane.profileId ?? null
}

/** Where a pane's conversation lives, or its project: what the lists say now, or what was kept. */
function home({ sessionId, draft, engine }: BoardPane): string | null {
  return engineOfSession(sessionId) ?? engineOfSession(draft?.sessionId) ?? engineOfSession(draft?.projectId) ?? engine ?? null
}

/**
 * The environment a pane works in: its models, its settings and, for a draft,
 * where its conversation will be created. `null` while nobody knows. A draft
 * whose server is not paired any more starts where a new one would.
 */
export function paneEngine(pane: BoardPane): string | null {
  const engine = home(pane)
  return pane.draft && !(engine && environmentOf(engine)) ? useEnvironments.getState().defaultEngine : engine
}

type ProfileView = ReturnType<typeof useProfileStore.getState>

/** This computer's profiles, not the ones of the server Normal may be using. `null` while it has not answered. */
function here(state: ProfileView) {
  return state.engine === null || state.engine === LOCAL_ENGINE ? state : state.local
}

const NO_PROFILES: ProfileView['profiles'] = []
const profilesHere = (state: ProfileView) => here(state)?.profiles ?? NO_PROFILES

/**
 * Whether something of `profile` is on the board of `activeId`. One without a
 * known profile is, so nothing vanishes by mistake; a profile that is not in the
 * list any more (deleted) goes with the default one.
 */
export function onBoardOf(profile: string | null | undefined, activeId: string | null, known = profilesHere(useProfileStore.getState())): boolean {
  if (!activeId || !profile) return true
  const owner = boardOf(profile, known)
  return !owner || owner === activeId
}

/** The profile of this computer whose board has what is of `profile`. */
export function boardOf(profile: string, known = profilesHere(useProfileStore.getState())): string | null {
  return known.length === 0 || known.some((item) => item.id === profile)
    ? profile
    : known.find((item) => item.builtin)?.id ?? null
}

/**
 * Brings on screen the board that has what is of `profile`: a change of this
 * computer's profile, also while a server is in use. One this computer does
 * not have is on the default board.
 */
export async function switchToBoardOf(profile: string | null): Promise<void> {
  const owner = profile ? boardOf(profile) : null
  await switchToProfileOf(owner, false, contextEngine() === LOCAL_ENGINE ? undefined : LOCAL_ENGINE)
}

/** Whether a pane is on screen. */
export function paneInProfile(pane: BoardPane, data: PaneOwners | null, activeId: string | null, known?: ProfileView['profiles']): boolean {
  return onBoardOf(activeId ? paneProfile(pane, data) : null, activeId, known)
}

/** The profile on screen. Until this computer says which one is active, the one the board was left in. */
function shownProfile(state: ProfileView, left: string | null): string | null {
  const answer = here(state)
  if (!answer) return left
  return answer.activeId ?? (answer === state && !state.loaded ? left : null)
}

/** The profile of the board on screen, for whatever acts on Boards. */
export function boardProfile(): string | null {
  return shownProfile(useProfileStore.getState(), useBoardStore.getState().selectionProfile)
}

export function useBoardProfile(): string | null {
  const left = useBoardStore((state) => state.selectionProfile)
  return useProfileStore((state) => shownProfile(state, left))
}

const onScreen = (pane: BoardPane) => paneInProfile(pane, owners, boardProfile())

// The board store holds every profile's panes and cannot ask whose they are:
// its actions on more than one pane go through this same answer.
setBoardScope(onScreen)

/**
 * Keeps in each pane what is known now of whose it is and where its conversation
 * lives: at the next start the board comes up before the lists do, and a server
 * may not answer. Then puts on screen the board of the active profile.
 */
function follow(): void {
  useBoardStore.setState((state) => {
    let changed = false
    const panes = state.panes.map((pane) => {
      const profileId = paneProfile(pane) ?? undefined
      const engine = home(pane) ?? undefined
      // Without this, what is asked about it would go to this computer's Rinari,
      // which answers that it does not exist.
      if (engine && engine === pane.engine && engineOfSession(pane.sessionId) === null) rememberSessionEngine(pane.sessionId, engine)
      if (profileId === pane.profileId && engine === pane.engine) return pane
      changed = true
      return { ...pane, ...(profileId ? { profileId } : {}), ...(engine ? { engine } : {}) }
    })
    return changed ? { panes } : state
  })
  useBoardStore.getState().showProfile(here(useProfileStore.getState())?.activeId ?? null)
}

follow()
useProfileStore.subscribe((state, before) => {
  if (here(state)?.activeId !== here(before)?.activeId || profilesHere(state) !== profilesHere(before)) follow()
})
useBoardStore.subscribe((state, before) => {
  if (state.panes !== before.panes || state.selectionProfile !== before.selectionProfile) follow()
})

/** What the app knows now of conversations and projects. */
function publishOwners(next: PaneOwners): void {
  if (owners?.sessionsById === next.sessionsById && owners.projects === next.projects) return
  owners = next
  follow()
}

/**
 * The panes on screen, in order: one board per profile. Commands, shortcuts,
 * the bell and anything else that acts on Boards starts here. The sessions to
 * follow are another list, every profile's (`BoardActivityController`): work
 * in a hidden pane still has to be known.
 */
export function visiblePanes(): BoardPane[] {
  return useBoardStore.getState().panes.filter(onScreen)
}

/** The focused pane, only if it can be seen. */
export function focusedPane(): BoardPane | null {
  const { focusedPaneId } = useBoardStore.getState()
  return visiblePanes().find((pane) => pane.paneId === focusedPaneId) ?? null
}

/**
 * `visiblePanes` for a component. `known` is for `App`, which holds the engine
 * data itself instead of reading it from the context it provides.
 */
export function useProfilePanes(known?: PaneOwners): BoardPane[] {
  const panes = useBoardStore((state) => state.panes)
  const profile = useBoardProfile()
  const profiles = useProfileStore(profilesHere)
  const context = useOptionalEngineData()
  const { sessionsById, projects } = known ?? context ?? {}
  useLayoutEffect(() => {
    if (sessionsById && projects) publishOwners({ sessionsById, projects })
  }, [sessionsById, projects])
  const shown = useMemo(
    () => panes.filter((pane) => paneInProfile(pane, sessionsById && projects ? { sessionsById, projects } : owners, profile, profiles)),
    [panes, sessionsById, projects, profile, profiles],
  )
  // The session list is replaced on every refresh: the same panes keep the same array.
  const last = useRef(shown)
  if (last.current.length !== shown.length || last.current.some((pane, index) => pane !== shown[index])) last.current = shown
  return last.current
}

/**
 * The board's counters: the panes on screen, never another profile's. Every
 * step of a turn publishes the statuses again; only a new number re-renders.
 */
export function useBoardCounts(panes: BoardPane[]): BoardAttentionCounts {
  return useBoardStatusStore(useShallow((state) => attentionCounts(panes.flatMap((pane) => state.byPane[pane.paneId] ?? []))))
}
