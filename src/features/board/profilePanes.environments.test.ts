// @vitest-environment jsdom
// Boards belongs to this computer: what a server has active, or a profile that
// no longer exists, never hides or mixes its panes.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_ENGINE, resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'
import { engineApi, type ProfileBundle } from '../../services/engine'
import { defaultBoard, useBoardStore } from '../../stores/board'
import { useProfileStore } from '../profiles/profileStore'
import { visiblePanes } from './profilePanes'

const profile = (id: string, builtin = false) => ({ id, name: id, builtin }) as ProfileBundle
const here = [profile('default', true), profile('work')]

/** This computer answers `local`; the server in use, its own profile. */
function answer(local: string, server: string | Error) {
  vi.spyOn(engineApi, 'bundleList').mockImplementation(async (engine?: string) => {
    if (engine === LOCAL_ENGINE) return { profiles: here, active_id: local }
    if (server instanceof Error) throw server
    return { profiles: [profile(server)], active_id: server }
  })
}

const shown = () => visiblePanes().map((pane) => pane.sessionId)

/** One conversation on each profile's board, left on «work». */
function board() {
  useBoardStore.getState().hydrate({
    ...defaultBoard(),
    selectionProfile: 'work',
    panes: [
      { paneId: 'a', sessionId: 'ses_work', profileId: 'work', width: 600, collapsed: false },
      { paneId: 'b', sessionId: 'ses_home', profileId: 'default', width: 600, collapsed: false },
    ],
  })
}

beforeEach(() => {
  vi.restoreAllMocks()
  resetEnvironmentsForTests()
  useProfileStore.setState({ activeId: null, engine: null, profiles: [], loaded: false, local: null })
  board()
})

describe('the board and the profiles of other environments', () => {
  it('another profile active in the server in use does not change the board of this computer', async () => {
    setContextEngine('srv_1')
    answer('work', 'remote')
    await useProfileStore.getState().load()
    expect(useProfileStore.getState().activeId).toBe('remote')
    expect(shown()).toEqual(['ses_work'])
    useBoardStore.getState().removePanes(visiblePanes().map((pane) => pane.paneId))
    expect(useBoardStore.getState().panes.map((pane) => pane.sessionId)).toEqual(['ses_home'])
  })

  it('a server that does not answer does not mix the panes of every profile', async () => {
    setContextEngine('srv_1')
    answer('work', new Error('unreachable'))
    await useProfileStore.getState().load()
    expect(shown()).toEqual(['ses_work'])
  })

  it('until this computer answers, the board is the one it was left in', async () => {
    setContextEngine('srv_1')
    vi.spyOn(engineApi, 'bundleList').mockImplementation(async (engine?: string) => {
      if (engine === LOCAL_ENGINE) throw new Error('not yet')
      return { profiles: [profile('remote')], active_id: 'remote' }
    })
    await useProfileStore.getState().load()
    expect(shown()).toEqual(['ses_work'])
  })

  it('a general draft of a deleted profile is shown with the default one', () => {
    useBoardStore.getState().hydrate({
      ...defaultBoard(),
      panes: [{ paneId: 'd', sessionId: '', profileId: 'gone', width: 600, collapsed: false, draft: { projectId: null, mode: 'build', permissionProfile: 'workspace' } }],
    })
    useProfileStore.setState({ activeId: 'default', profiles: here, loaded: true })
    expect(visiblePanes().map((pane) => pane.paneId)).toEqual(['d'])
    useProfileStore.setState({ activeId: 'work' })
    expect(visiblePanes()).toEqual([])
    // What was kept of it is not rewritten.
    expect(useBoardStore.getState().panes[0].profileId).toBe('gone')
  })
})
