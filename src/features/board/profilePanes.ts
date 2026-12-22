import { useLayoutEffect, useMemo, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { setBoardScope, useBoardStore, type BoardPane } from '../../stores/board'
import { attentionCounts, useBoardStatusStore, type BoardAttentionCounts } from '../../stores/boardStatus'
import { useProfileStore } from '../profiles/profileStore'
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
 * project's. `null` while it is not known: a conversation that is not loaded
 * yet, or a general draft.
 */
export function paneProfile(pane: BoardPane, data: PaneOwners | null = owners): string | null {
  const owner = pane.sessionId
    ? data?.sessionsById[pane.sessionId]
    : data?.projects.find((item) => item.id === pane.draft?.projectId)
  return owner ? owner.rinari_profile_id ?? 'default' : null
}

/** Whether a pane is on screen. One without a known owner is, so nothing vanishes by mistake. */
export function paneInProfile(pane: BoardPane, data: PaneOwners | null, activeId: string | null): boolean {
  const profile = activeId ? paneProfile(pane, data) : null
  return profile === null || profile === activeId
}

const onScreen = (pane: BoardPane) => paneInProfile(pane, owners, useProfileStore.getState().activeId)

// The board store holds every profile's panes and cannot ask whose they are:
// its actions on more than one pane go through this same answer.
setBoardScope(onScreen)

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
  const activeId = useProfileStore((state) => state.activeId)
  const context = useOptionalEngineData()
  const { sessionsById, projects } = known ?? context ?? {}
  useLayoutEffect(() => {
    if (sessionsById && projects) owners = { sessionsById, projects }
  }, [sessionsById, projects])
  const shown = useMemo(
    () => panes.filter((pane) => paneInProfile(pane, sessionsById && projects ? { sessionsById, projects } : owners, activeId)),
    [panes, sessionsById, projects, activeId],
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
