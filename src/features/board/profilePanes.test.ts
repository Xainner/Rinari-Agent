import { describe, expect, it } from 'vitest'
import { paneInProfile } from './profilePanes'
import type { BoardPane } from '../../stores/board'

const pane = (patch: Partial<BoardPane>): BoardPane => ({ paneId: 'p', sessionId: '', width: 600, collapsed: false, ...patch })
const data = {
  sessionsById: { s_cafe: { rinari_profile_id: 'cafe' }, s_home: { rinari_profile_id: 'default' } },
  projects: [{ id: 'prj_cafe', rinari_profile_id: 'cafe' }],
}

describe('one board per profile', () => {
  it('shows a pane only in its conversation profile', () => {
    expect(paneInProfile(pane({ sessionId: 's_cafe' }), data, 'cafe')).toBe(true)
    expect(paneInProfile(pane({ sessionId: 's_cafe' }), data, 'default')).toBe(false)
    expect(paneInProfile(pane({ sessionId: 's_home' }), data, 'default')).toBe(true)
  })

  it('a draft follows its project; a general draft or an unloaded conversation stays', () => {
    expect(paneInProfile(pane({ draft: { projectId: 'prj_cafe' } as BoardPane['draft'] }), data, 'default')).toBe(false)
    expect(paneInProfile(pane({ draft: { projectId: null } as BoardPane['draft'] }), data, 'default')).toBe(true)
    expect(paneInProfile(pane({ sessionId: 's_unknown' }), data, 'default')).toBe(true)
  })

  it('until its conversation is loaded, a pane is on the board it was opened in', () => {
    expect(paneInProfile(pane({ sessionId: 's_unknown', profileId: 'cafe' }), data, 'default')).toBe(false)
    expect(paneInProfile(pane({ sessionId: 's_unknown', profileId: 'cafe' }), null, 'cafe')).toBe(true)
    expect(paneInProfile(pane({ draft: { projectId: null } as BoardPane['draft'], profileId: 'cafe' }), data, 'default')).toBe(false)
    // What the Engine says of the conversation wins over what was kept.
    expect(paneInProfile(pane({ sessionId: 's_home', profileId: 'cafe' }), data, 'default')).toBe(true)
  })

  it('a conversation or a project that does not say its profile is not taken for one of the default', () => {
    const silent = { sessionsById: { s_old: {} }, projects: [{ id: 'prj_old' }] }
    expect(paneInProfile(pane({ sessionId: 's_old' }), silent, 'cafe')).toBe(true)
    expect(paneInProfile(pane({ sessionId: 's_old', profileId: 'cafe' }), silent, 'cafe')).toBe(true)
    expect(paneInProfile(pane({ draft: { projectId: 'prj_old' } as BoardPane['draft'], profileId: 'cafe' }), silent, 'cafe')).toBe(true)
  })
})
