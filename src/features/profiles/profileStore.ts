import { create } from 'zustand'
import { contextEngine, LOCAL_ENGINE } from '../../platform/environments'
import { engineApi, type ProfileBundle } from '../../services/engine'

/** Engine events that change which profile is active or what belongs to each. */
export const PROFILE_EVENTS = new Set(['profile_bundle.activated', 'profile_bundle.changed', 'project.moved', 'session.moved'])

interface ProfileState {
  /** null until loaded, or with an Engine that has no active profile. */
  activeId: string | null
  /** The environment that said so: each one has its own active profile. */
  engine: string | null
  profiles: ProfileBundle[]
  loaded: boolean
  /**
   * What this computer answered last. Boards follows it, whatever environment
   * Normal is using.
   */
  local: { activeId: string | null; profiles: ProfileBundle[] } | null
  /** Bumps whenever what each profile holds may have changed (refetch lists). */
  revision: number
  /**
   * The active profile that the last reading again answered, when nobody asked
   * for a switch: it never takes the open conversation off the screen.
   */
  reread: string | null
  /** `on` asks one environment; without it, the one in use. `again`: only reads again what was known. */
  load(on?: string, again?: boolean): Promise<void>
  /** In the environment in use, or in `on`: where the conversation being opened lives. */
  activate(id: string, on?: string): Promise<boolean>
  touch(): void
}

/**
 * The active Rinari profile and the list of profiles. The Engine owns it
 * (shared with the CLI); the desktop reads it, reloads it on the Engine's
 * events and when the window regains focus (the CLI may have switched).
 */
export const useProfileStore = create<ProfileState>((set, get) => ({
  activeId: null,
  engine: null,
  profiles: [],
  loaded: false,
  revision: 0,
  local: null,
  reread: null,
  load: async (on, again) => {
    const engine = on ?? contextEngine()
    const answerHere = (result: { profiles: ProfileBundle[]; active_id?: string }) =>
      set({ local: { profiles: result.profiles, activeId: result.active_id ?? null } })
    // With a server in use its answer says nothing of this computer's.
    const here = engine === LOCAL_ENGINE ? null : engineApi.bundleList(LOCAL_ENGINE).then(answerHere, () => undefined)
    try {
      const result = await (on ? engineApi.bundleList(on) : engineApi.bundleList())
      if (engine === LOCAL_ENGINE) answerHere(result)
      const activeId = result.active_id ?? null
      // Reading again what a switch just set keeps it a switch.
      set((state) => ({
        profiles: result.profiles,
        activeId,
        engine,
        loaded: true,
        reread: again && state.loaded && state.activeId !== activeId ? activeId : state.activeId === activeId ? state.reread : null,
      }))
    } catch {
      // No answer is not «no profiles»: what was known stays. A server that did
      // not answer must not pass for this computer either.
      if (engine !== LOCAL_ENGINE && get().engine === null) set({ engine })
    }
    await here
  },
  activate: async (id, on) => {
    const engine = on ?? contextEngine()
    // Already active, unless it is another environment's settings that ask.
    if (get().activeId === id && (get().engine ?? engine) === engine) return true
    const result = await (on ? engineApi.bundleActivate(id, on) : engineApi.bundleActivate(id))
    set((state) => ({
      activeId: result.active_id,
      reread: null,
      engine,
      profiles: state.profiles.map((profile) => ({ ...profile, active: profile.id === result.active_id })),
      local: engine === LOCAL_ENGINE && state.local ? { ...state.local, activeId: result.active_id } : state.local,
      revision: state.revision + 1,
    }))
    void get().load(on)
    return true
  },
  touch: () => set((state) => ({ revision: state.revision + 1 })),
}))

/** The active profile, or null when the Engine does not organize work by profile. */
export function useActiveProfile(): ProfileBundle | null {
  return useProfileStore((state) => state.profiles.find((profile) => profile.id === state.activeId) ?? null)
}

/**
 * Whether a project or conversation belongs to the active profile. Anything
 * without a profile (an older Engine) or no active profile at all is shown,
 * so nothing disappears by mistake.
 */
export function inProfile(item: { rinari_profile_id?: string | null }, activeId: string | null): boolean {
  return !activeId || !item.rinari_profile_id || item.rinari_profile_id === activeId
}

/** Reacts to an Engine event that can change profiles or their contents. */
export function onProfileEvent(name: string): void {
  if (!PROFILE_EVENTS.has(name)) return
  const store = useProfileStore.getState()
  store.touch()
  if (name.startsWith('profile_bundle.')) void store.load()
}
