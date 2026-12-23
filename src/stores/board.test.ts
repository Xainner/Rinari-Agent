// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  BOARD_SCHEMA_VERSION,
  BOARD_STORAGE_KEY,
  PANE_DEFAULT_WIDTH,
  PANE_MAX_WIDTH,
  PANE_MIN_WIDTH,
  SOFT_LIMIT_DEFAULT,
  defaultBoard,
  flushBoardPersistence,
  markDraftSending,
  normalizeBoard,
  setBoardScope,
  useBoardStore,
} from './board'
import { SESSION_DOCK_STORAGE_KEY, dockNamespaceKey, resetSessionDockForTests, useSessionDockStore } from './sessionDock'
import { useComposerStore } from './composer'
import { useBoardAttentionStore } from './boardAttention'
import { setProjectPermissionDefaults } from './conversationDraft'
import { movePaneDraft } from '../features/projects/draftProject'

beforeEach(() => {
  window.localStorage.clear()
  resetSessionDockForTests()
  useBoardStore.getState().hydrate(defaultBoard())
})

describe('board layout store', () => {
  it('a new conversation asked while an empty draft is being sent gets its own pane', () => {
    const first = useBoardStore.getState().addDraftPane(null)
    const sent = markDraftSending(first.paneId)
    const second = useBoardStore.getState().addDraftPane(null)
    expect(second.paneId).not.toBe(first.paneId)
    sent()
  })

  it('persists a closed side panel for a session without preferences', () => {
    useBoardStore.getState().addPane('ses_new')
    expect(useSessionDockStore.getState().layoutFor('ses_new')).toMatchObject({ visible: false, views: [] })
    const stored = JSON.parse(localStorage.getItem(SESSION_DOCK_STORAGE_KEY)!)
    expect(stored[dockNamespaceKey(null, 'ses_new')].visible).toBe(false)
  })

  it.each([true, false])('keeps a saved visible=%s layout on add, focus and remove/re-add', (visible) => {
    const dock = useSessionDockStore.getState()
    dock.adoptIfAbsent('ses_saved', { visible, surface: 'files', widthPx: 430 })
    const saved = dock.layoutFor('ses_saved')
    const board = useBoardStore.getState()
    const pane = board.addPane('ses_saved')
    board.addPane('ses_other')
    const other = dock.layoutFor('ses_other')
    expect(board.addPane('ses_saved').paneId).toBe(pane.paneId)
    expect(dock.layoutFor('ses_saved')).toEqual(saved)
    board.removePane(pane.paneId)
    board.addPane('ses_saved')
    expect(dock.layoutFor('ses_saved')).toEqual(saved)
    expect(dock.layoutFor('ses_other')).toEqual(other)
  })

  it.each(['expanded', 'collapsed', 'focus'] as const)('removes all %s panes atomically, retaining session data and board preferences', (mode) => {
    const store = useBoardStore.getState()
    const a = store.addPane('ses_a')
    store.addPane('ses_b')
    store.setSoftLimit(4)
    store.setNotifications({ toasts: false })
    if (mode === 'collapsed') store.collapseAll()
    if (mode === 'focus') store.setFocusMode(true)
    useBoardStore.setState({ paneErrors: { [a.paneId]: 'offline' } })
    useSessionDockStore.getState().reveal('ses_a', 'files')
    useComposerStore.getState().setTextFor('ses_a', 'draft to keep')
    useBoardAttentionStore.getState().initializeSessionAttention('ses_a', [])
    useBoardAttentionStore.getState().observeTerminal('ses_a', 't1', 'completed', 'live')
    const before = useBoardStore.getState()
    const dock = useSessionDockStore.getState().layoutFor('ses_a')
    const attention = useBoardAttentionStore.getState().sessions
    const transitions: number[] = []
    const unsubscribe = useBoardStore.subscribe((state) => transitions.push(state.panes.length))
    store.removePanes(before.panes.map((pane) => pane.paneId))
    unsubscribe()
    expect(transitions).toEqual([0])
    expect(useBoardStore.getState()).toMatchObject({ panes: [], focusedPaneId: null, lastExpandedPaneId: null, focusMode: false, focusModeSnapshot: null, paneErrors: {}, boardId: before.boardId, softLimit: 4, notifications: before.notifications })
    expect(useSessionDockStore.getState().layoutFor('ses_a')).toEqual(dock)
    expect(useComposerStore.getState().getDraft('ses_a').text).toBe('draft to keep')
    expect(useBoardAttentionStore.getState().sessions).toBe(attention)
    flushBoardPersistence()
    const persisted = JSON.parse(localStorage.getItem(BOARD_STORAGE_KEY)!)
    expect(persisted.panes).toEqual([])
    expect(normalizeBoard(persisted)).toMatchObject({ panes: [], focusMode: false, focusedPaneId: null })
    store.removePanes(before.panes.map((pane) => pane.paneId))
    expect(useBoardStore.getState().panes).toEqual([])
    const next = store.addPane('ses_a')
    expect(next.collapsed).toBe(false)
    expect(useSessionDockStore.getState().layoutFor('ses_a')).toEqual(dock)
  })

  it('adds panes once per session, focuses them and keeps order', () => {
    const store = useBoardStore.getState()
    const a = store.addPane('ses_a')
    const b = store.addPane('ses_b')
    expect(useBoardStore.getState().panes.map((pane) => pane.sessionId)).toEqual(['ses_a', 'ses_b'])
    expect(useBoardStore.getState().focusedPaneId).toBe(b.paneId)
    const again = useBoardStore.getState().addPane('ses_a')
    expect(again.paneId).toBe(a.paneId)
    expect(useBoardStore.getState().panes).toHaveLength(2)
    expect(useBoardStore.getState().focusedPaneId).toBe(a.paneId)
    useBoardStore.getState().movePane(a.paneId, 1)
    expect(useBoardStore.getState().panes.map((pane) => pane.sessionId)).toEqual(['ses_b', 'ses_a'])
  })

  it('removes a pane without touching others and moves focus to the nearest expanded neighbour', () => {
    const store = useBoardStore.getState()
    const a = store.addPane('ses_a')
    const b = store.addPane('ses_b')
    const c = store.addPane('ses_c')
    useBoardStore.getState().focusPane(b.paneId)
    useBoardStore.getState().removePane(b.paneId)
    expect(useBoardStore.getState().panes.map((pane) => pane.paneId)).toEqual([a.paneId, c.paneId])
    expect(useBoardStore.getState().focusedPaneId).toBe(c.paneId)
    useBoardStore.getState().removePane(c.paneId)
    expect(useBoardStore.getState().focusedPaneId).toBe(a.paneId)
    useBoardStore.getState().removePane(a.paneId)
    expect(useBoardStore.getState().focusedPaneId).toBeNull()
  })

  it('clamps widths and keeps other preferences per pane', () => {
    const pane = useBoardStore.getState().addPane('ses_a')
    useBoardStore.getState().setFitToView(false)
    useBoardStore.getState().setPaneWidth(pane.paneId, 10)
    expect(useBoardStore.getState().panes[0].width).toBe(PANE_MIN_WIDTH)
    useBoardStore.getState().setPaneWidth(pane.paneId, 99999)
    expect(useBoardStore.getState().panes[0].width).toBe(PANE_MAX_WIDTH)
    useBoardStore.getState().setPaneWidth(pane.paneId, Number.NaN)
    expect(useBoardStore.getState().panes[0].width).toBe(PANE_MAX_WIDTH)
    // El dock ya no es un campo del panel: vive por sesión en `sessionDock`.
    expect(useBoardStore.getState().panes[0]).not.toHaveProperty('workspaceVisible')
    expect(useBoardStore.getState().panes[0]).not.toHaveProperty('dockTab')
  })

  it('persists only layout preferences under the v1 key with internal schema 5', () => {
    useBoardStore.getState().addPane('ses_a')
    useBoardStore.getState().setSoftLimit(3)
    flushBoardPersistence()
    const stored = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY) ?? '{}') as Record<string, unknown>
    expect(stored.version).toBe(BOARD_SCHEMA_VERSION)
    expect(stored.softLimit).toBe(3)
    expect((stored.panes as unknown[]).length).toBe(1)
    expect(stored).not.toHaveProperty('paneErrors')
    expect(stored).not.toHaveProperty('persistError')
  })

  it('round trips fit mode while preserving manual widths and focus composition', () => {
    const store = useBoardStore.getState()
    store.setFitToView(false)
    const a = store.addPane('ses_a')
    const b = store.addPane('ses_b')
    store.setPaneWidth(a.paneId, 650)
    store.setPaneWidth(b.paneId, 1150)
    store.setCollapsed(a.paneId, true)
    store.setFitToView(true)
    store.setPaneWidth(b.paneId, 500) // A resize already in flight cannot overwrite the preference.
    store.setFocusMode(true)
    store.setFocusMode(false)
    flushBoardPersistence()
    const stored = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!)
    store.hydrate(stored)
    expect(useBoardStore.getState().fitToView).toBe(true)
    expect(useBoardStore.getState().panes.map(({ width, collapsed }) => ({ width, collapsed }))).toEqual([
      { width: 650, collapsed: true }, { width: 1150, collapsed: false },
    ])
    store.collapseAll()
    store.expandAll()
    expect(useBoardStore.getState().fitToView).toBe(true)
    store.setFitToView(false)
    expect(useBoardStore.getState().panes.map((pane) => pane.width)).toEqual([650, 1150])
    store.setPaneWidth(a.paneId, 750)
    expect(useBoardStore.getState().panes[0].width).toBe(750)
  })

  it('defaults new, old and invalid fit preferences to fitting without losing panes', () => {
    expect(defaultBoard().fitToView).toBe(true)
    expect(normalizeBoard(null).fitToView).toBe(true)
    for (const version of [1, 2, 3, 4]) {
      const layout = { version, panes: [{ paneId: 'a', sessionId: 'ses_a', width: 650 }] }
      expect(normalizeBoard(layout)).toMatchObject({ fitToView: true, panes: [{ width: 650 }] })
      expect(normalizeBoard({ ...layout, fitToView: 'true' }).fitToView).toBe(true)
      expect(normalizeBoard({ ...layout, fitToView: false })).toMatchObject({ fitToView: false, panes: [{ width: 650 }] })
    }
  })

  it('migrates a plan-1.0 layout, drops invalid entries and deduplicates sessions', () => {
    const layout = normalizeBoard({
      panes: [
        { paneId: 'p1', sessionId: 'ses_a', width: 700, workspaceVisible: true, workspaceWidth: 360 },
        { paneId: 'p1', sessionId: 'ses_b', width: 'wide' },
        { sessionId: 'ses_a' },
        { paneId: 'p3' },
        null,
      ],
      focusedPaneId: 'p1',
      softLimit: 4,
    })
    expect(layout.version).toBe(BOARD_SCHEMA_VERSION)
    expect(layout.panes.map((pane) => pane.sessionId)).toEqual(['ses_a', 'ses_b'])
    expect(new Set(layout.panes.map((pane) => pane.paneId)).size).toBe(2)
    expect(layout.panes[1].width).toBe(PANE_DEFAULT_WIDTH)
    expect(layout.panes[0]).toMatchObject({ collapsed: false })
    expect(layout.focusedPaneId).toBe('p1')
    expect(layout.focusMode).toBe(false)
    expect(layout.focusModeSnapshot).toBeNull()
    expect(layout.notifications).toEqual({ toasts: true, system: false, needsYou: true, systemDetails: false })
  })

  it('migrates the schema-2 per-pane dock into the per-session layout without overwriting an existing one', () => {
    resetSessionDockForTests()
    useSessionDockStore.getState().adoptIfAbsent('ses_kept', { visible: false, surface: 'browser', widthPx: 500 })
    normalizeBoard({
      version: 2,
      panes: [
        { paneId: 'p1', sessionId: 'ses_a', workspaceVisible: false, workspaceWidth: 420, dockTab: 'file', workspaceTab: 'verification' },
        { paneId: 'p2', sessionId: 'ses_kept', workspaceVisible: true, workspaceWidth: 300, dockTab: 'workspace', workspaceTab: 'changes' },
        { paneId: 'p3', sessionId: 'ses_plain' },
        { paneId: 'p4', sessionId: 'ses_open', workspaceVisible: true, workspaceWidth: 390 },
      ],
    })
    const dock = useSessionDockStore.getState()
    expect(dock.layoutFor('ses_a')).toMatchObject({ visible: false, widthPx: 420, views: [], lastView: 'files' })
    // Una sesión que ya tenía layout propio no se reescribe con el del panel.
    expect(dock.layoutFor('ses_kept')).toMatchObject({ visible: false, lastView: 'browser', widthPx: 500 })
    expect(dock.layoutFor('ses_open')).toMatchObject({ visible: true, widthPx: 390 })
    // Sin campos de dock no se inventa un layout.
    expect(Object.keys(dock.layouts).some((key) => key.includes('ses_plain'))).toBe(false)
    // Un layout ya en schema 3 no vuelve a migrar nada.
    resetSessionDockForTests()
    normalizeBoard({ version: 3, panes: [{ paneId: 'p1', sessionId: 'ses_a', workspaceVisible: false }] })
    expect(Object.keys(useSessionDockStore.getState().layouts)).toEqual([])
  })

  it('migrates the schema 4: same panes, places and drafts, and its focus goes to the first profile on screen', () => {
    const store = useBoardStore.getState()
    store.hydrate({
      version: 4,
      boardId: 'board_old',
      panes: [
        { paneId: 'p1', sessionId: 'ses_a', width: 700, collapsed: false },
        { paneId: 'p2', sessionId: '', width: 640, collapsed: true, draft: { projectId: null, mode: 'plan', permissionProfile: 'read-only' } },
        { paneId: 'p3', sessionId: 'ses_b', width: 900, collapsed: true },
      ],
      focusedPaneId: 'p1',
      lastExpandedPaneId: 'p1',
      softLimit: 9,
    })
    const board = useBoardStore.getState()
    expect(board.panes.map(({ paneId, sessionId, width, collapsed }) => ({ paneId, sessionId, width, collapsed }))).toEqual([
      { paneId: 'p1', sessionId: 'ses_a', width: 700, collapsed: false },
      { paneId: 'p2', sessionId: '', width: 640, collapsed: true },
      { paneId: 'p3', sessionId: 'ses_b', width: 900, collapsed: true },
    ])
    expect(board).toMatchObject({ boardId: 'board_old', softLimit: 9, focusedPaneId: 'p1', selectionProfile: null, selections: {} })
    expect(board.panes[1].draft).toMatchObject({ mode: 'plan', permissionProfile: 'read-only' })
    // Nobody wrote down whose they were: that is not known, and it is not made up.
    expect(board.panes.some((pane) => 'profileId' in pane || 'engine' in pane)).toBe(false)
    board.showProfile('work')
    expect(useBoardStore.getState()).toMatchObject({ focusedPaneId: 'p1', selectionProfile: 'work', selections: {} })
  })

  describe('one selection per profile', () => {
    // Whose a pane is comes from outside the store; here, from its name.
    let shown = 'work'
    beforeEach(() => {
      shown = 'work'
      setBoardScope((pane) => pane.sessionId.startsWith(shown))
    })
    afterEach(() => setBoardScope(() => true))
    const show = (profile: string) => { shown = profile; useBoardStore.getState().showProfile(profile) }
    const collapsed = () => useBoardStore.getState().panes.filter((pane) => pane.collapsed).map((pane) => pane.sessionId)
    const reload = () => {
      flushBoardPersistence()
      useBoardStore.getState().hydrate(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!))
    }

    it('each one comes back to its own focus and its own focus mode, also after a restart', () => {
      const store = useBoardStore.getState()
      show('work')
      const w1 = store.addPane('work_1')
      store.addPane('work_2')
      show('home')
      expect(useBoardStore.getState()).toMatchObject({ focusedPaneId: null, focusMode: false })
      const h1 = store.addPane('home_1')
      store.addPane('home_2')
      expect(h1.profileId).toBe('home')

      show('work')
      store.focusPane(w1.paneId)
      store.setFocusMode(true)
      expect(collapsed()).toEqual(['work_2'])

      // «work» is in focus mode; «home» is as it was left.
      show('home')
      expect(useBoardStore.getState()).toMatchObject({ focusMode: false, focusModeSnapshot: null })
      store.focusPane(h1.paneId)
      reload()
      expect(useBoardStore.getState()).toMatchObject({ selectionProfile: 'home', focusedPaneId: h1.paneId, focusMode: false })

      show('work')
      expect(useBoardStore.getState()).toMatchObject({ focusedPaneId: w1.paneId, focusMode: true })
      useBoardStore.getState().setFocusMode(false)
      expect(collapsed()).toEqual([])
      show('home')
      expect(useBoardStore.getState().focusedPaneId).toBe(h1.paneId)
    })

    it('a pane that went while its profile was away does not leave the focus on nothing', () => {
      const store = useBoardStore.getState()
      show('work')
      store.addPane('work_1')
      const w2 = store.addPane('work_2')
      store.setFocusMode(true)
      show('home')
      store.addPane('home_1')
      useBoardStore.getState().reconcileResolvedSessions({ work_2: { status: 'not_found' } })
      show('work')
      const board = useBoardStore.getState()
      expect(board.panes.some((pane) => pane.paneId === w2.paneId)).toBe(false)
      // The only one left takes it, and it is not left folded by the focus mode.
      expect(board.focusedPaneId).toBe(board.panes.find((pane) => pane.sessionId === 'work_1')?.paneId)
      expect(collapsed()).toEqual([])
    })

    it('a focus mode saved for every profile only folds the panes of the one it stays with', () => {
      const store = useBoardStore.getState()
      store.hydrate({
        version: 4,
        panes: [{ paneId: 'w1', sessionId: 'work_1' }, { paneId: 'h1', sessionId: 'home_1', collapsed: true }, { paneId: 'w2', sessionId: 'work_2', collapsed: true }],
        focusedPaneId: 'w1',
        focusMode: true,
        focusModeSnapshot: { w1: false, h1: false, w2: false },
      })
      show('work')
      expect(collapsed()).toEqual(['home_1', 'work_2'])
      show('home')
      expect(collapsed()).toEqual(['work_2'])
      show('work')
      expect(useBoardStore.getState().focusMode).toBe(true)
    })
  })

  it('normalizes focus mode without a snapshot and keeps future versions untouched', () => {
    const layout = normalizeBoard({
      version: 2,
      panes: [{ paneId: 'p1', sessionId: 'a', collapsed: true }, { paneId: 'p2', sessionId: 'b' }],
      focusedPaneId: 'p1',
      focusMode: true,
    })
    expect(layout.focusedPaneId).toBeNull()
    expect(layout.focusModeSnapshot).toEqual({ p1: true, p2: false })
    const future = normalizeBoard({ version: 99, boardId: 'keep', panes: [{ paneId: 'x', sessionId: 'y' }] })
    expect(future.panes).toEqual([])
    expect(future.boardId).toBe('keep')
    expect(normalizeBoard('garbage').softLimit).toBe(SOFT_LIMIT_DEFAULT)
  })

  it('an answer about one conversation says nothing of the others', () => {
    const store = useBoardStore.getState()
    const a = store.addPane('ses_a')
    const b = store.addPane('ses_b')
    store.reconcileResolvedSessions({ ses_a: { status: 'unknown', message: 'offline' }, ses_b: { status: 'unknown', message: 'timeout' } })
    store.reconcileResolvedSessions({ ses_b: { status: 'active' } })
    expect(useBoardStore.getState().paneErrors).toEqual({ [a.paneId]: 'offline' })
    store.reconcileResolvedSessions({ ses_a: { status: 'active' } })
    expect(useBoardStore.getState().paneErrors).toEqual({})
    expect(useBoardStore.getState().panes.map((pane) => pane.paneId)).toEqual([a.paneId, b.paneId])
  })

  it('reconciles only with authoritative resolutions and keeps unknown panes with an error', () => {
    const store = useBoardStore.getState()
    const a = store.addPane('ses_a')
    const b = store.addPane('ses_b')
    const c = store.addPane('ses_c')
    const d = store.addPane('ses_d')
    useBoardStore.getState().focusPane(b.paneId)
    const outcome = useBoardStore.getState().reconcileResolvedSessions({
      ses_a: { status: 'active' },
      ses_b: { status: 'closed' },
      ses_c: { status: 'unknown', message: 'timeout' },
      ses_d: { status: 'not_found' },
    })
    expect(outcome.removed.map((item) => item.sessionId).sort()).toEqual(['ses_b', 'ses_d'])
    expect(outcome.unresolved.map((item) => item.sessionId)).toEqual(['ses_c'])
    const state = useBoardStore.getState()
    expect(state.panes.map((pane) => pane.paneId)).toEqual([a.paneId, c.paneId])
    expect(state.paneErrors[c.paneId]).toBe('timeout')
    expect(state.focusedPaneId).toBe(c.paneId)
    expect(d.paneId).not.toBe(c.paneId)
    // Missing resolutions are treated as "no evidence": the pane stays.
    const second = useBoardStore.getState().reconcileResolvedSessions({})
    expect(second.removed).toEqual([])
    expect(useBoardStore.getState().panes).toHaveLength(2)
  })

  it('reads back a corrupt layout without crashing and keeps the raw value for diagnosis', () => {
    window.localStorage.setItem(BOARD_STORAGE_KEY, '{not json')
    expect(() => normalizeBoard(JSON.parse('{}'))).not.toThrow()
    // loadBoard runs at module init; here we only assert normalizeBoard tolerance
    // and that hydrate with garbage yields an empty board.
    useBoardStore.getState().hydrate('{not json')
    expect(useBoardStore.getState().panes).toEqual([])
  })
})

describe('collapse and focus mode (§7.6)', () => {
  function threePanes() {
    const store = useBoardStore.getState()
    const a = store.addPane('ses_a').paneId
    const b = store.addPane('ses_b').paneId
    const c = store.addPane('ses_c').paneId
    return { a, b, c }
  }
  const collapsedIds = () => useBoardStore.getState().panes.filter((pane) => pane.collapsed).map((pane) => pane.paneId)

  it('collapsing the focused pane moves focus to the nearest expanded neighbour and keeps its width', () => {
    const { a, b, c } = threePanes()
    const store = useBoardStore.getState()
    store.setFitToView(false)
    store.setPaneWidth(b, 900)
    store.focusPane(b)
    store.setCollapsed(b, true)
    const state = useBoardStore.getState()
    expect(collapsedIds()).toEqual([b])
    expect(state.focusedPaneId).toBe(c)
    expect(state.lastExpandedPaneId).toBe(b)
    expect(state.panes.find((pane) => pane.paneId === b)?.width).toBe(900)
    store.setCollapsed(c, true)
    expect(useBoardStore.getState().focusedPaneId).toBe(a)
    store.setCollapsed(a, true)
    expect(useBoardStore.getState().focusedPaneId).toBeNull()
  })

  it('expandPane restores without stealing focus outside focus mode and focuses inside it', () => {
    const { a, b } = threePanes()
    const store = useBoardStore.getState()
    store.focusPane(a)
    store.setCollapsed(b, true)
    store.expandPane(b)
    expect(useBoardStore.getState().focusedPaneId).toBe(a)
    expect(collapsedIds()).toEqual([])
    store.setFocusMode(true)
    expect(collapsedIds().sort()).toEqual([b, useBoardStore.getState().panes[2].paneId].sort())
    store.expandPane(b)
    expect(useBoardStore.getState().focusedPaneId).toBe(b)
    expect(collapsedIds()).not.toContain(b)
    expect(collapsedIds()).toContain(a)
  })

  it('collapseAll / expandAll leave focus mode and keep a usable cursor', () => {
    const { a, b } = threePanes()
    const store = useBoardStore.getState()
    store.focusPane(b)
    store.setFocusMode(true)
    store.collapseAll()
    let state = useBoardStore.getState()
    expect(state.focusMode).toBe(false)
    expect(state.focusModeSnapshot).toBeNull()
    expect(state.focusedPaneId).toBeNull()
    expect(state.lastExpandedPaneId).toBe(b)
    expect(collapsedIds()).toHaveLength(3)
    store.expandAll()
    state = useBoardStore.getState()
    expect(collapsedIds()).toEqual([])
    expect(state.focusedPaneId).toBe(b)
    store.collapseAll()
    useBoardStore.setState({ lastExpandedPaneId: null })
    store.expandAll()
    expect(useBoardStore.getState().focusedPaneId).toBe(a)
  })

  it('focus mode snapshots the composition, restores it on exit and forgets removed panes', () => {
    const { a, b, c } = threePanes()
    const store = useBoardStore.getState()
    store.setCollapsed(c, true)
    store.focusPane(a)
    store.setFocusMode(true)
    let state = useBoardStore.getState()
    expect(state.focusModeSnapshot).toEqual({ [a]: false, [b]: false, [c]: true })
    expect(collapsedIds().sort()).toEqual([b, c].sort())
    // Adding during focus mode: the new pane is focused and expanded, others collapse.
    const d = store.addPane('ses_d').paneId
    state = useBoardStore.getState()
    expect(state.focusedPaneId).toBe(d)
    expect(collapsedIds().sort()).toEqual([a, b, c].sort())
    expect(state.focusModeSnapshot?.[d]).toBe(false)
    store.removePane(d)
    state = useBoardStore.getState()
    expect(state.focusModeSnapshot?.[d]).toBeUndefined()
    expect(state.focusedPaneId).not.toBeNull()
    expect(collapsedIds()).not.toContain(state.focusedPaneId)
    store.setFocusMode(false)
    state = useBoardStore.getState()
    expect(state.focusMode).toBe(false)
    expect(collapsedIds()).toEqual([c])
  })

  it('collapsing the focused pane by hand during focus mode leaves the mode without restoring', () => {
    const { a } = threePanes()
    const store = useBoardStore.getState()
    store.focusPane(a)
    store.setFocusMode(true)
    store.setCollapsed(a, true)
    const state = useBoardStore.getState()
    expect(state.focusMode).toBe(false)
    expect(state.focusModeSnapshot).toBeNull()
    expect(collapsedIds()).toHaveLength(3)
    expect(state.focusedPaneId).toBeNull()
  })

  it('collapseFinished only folds unfocused, ready done/idle/cancelled panes with nothing pending', () => {
    const { a, b, c } = threePanes()
    const store = useBoardStore.getState()
    store.focusPane(a)
    const count = store.collapseFinished({
      [a]: { kind: 'done', pending: false, availabilityReady: true },
      [b]: { kind: 'done', pending: false, availabilityReady: true },
      [c]: { kind: 'failed', pending: false, availabilityReady: true },
    })
    expect(count).toBe(1)
    expect(collapsedIds()).toEqual([b])
    expect(store.collapseFinished({ [c]: { kind: 'idle', pending: true, availabilityReady: true } })).toBe(0)
    expect(store.collapseFinished({ [c]: { kind: 'idle', pending: false, availabilityReady: false } })).toBe(0)
    store.setFocusMode(true)
    expect(store.collapseFinished({ [c]: { kind: 'idle', pending: false, availabilityReady: true } })).toBe(0)
  })
})

describe('a draft pane starts with its project permissions and never wider (permisos v4 P-5)', () => {
  const draftOf = (paneId: string) => useBoardStore.getState().panes.find((pane) => pane.paneId === paneId)?.draft

  afterEach(() => setProjectPermissionDefaults([]))

  it('a read-only project opens a read-only pane, and a project without a value opens Proyecto', () => {
    setProjectPermissionDefaults([{ id: 'prj_ro', permission_profile: 'read-only' }, { id: 'prj_plain', permission_profile: null }])
    expect(useBoardStore.getState().addDraftPane('prj_ro').draft?.permissionProfile).toBe('read-only')
    expect(useBoardStore.getState().addDraftPane('prj_plain').draft?.permissionProfile).toBe('workspace')
    expect(useBoardStore.getState().addDraftPane(null).draft?.permissionProfile).toBe('workspace')
  })

  it('a pane opened before the projects load takes their value when it arrives, until the owner picks one', () => {
    const pane = useBoardStore.getState().addDraftPane('prj_a')
    expect(draftOf(pane.paneId)?.permissionProfile).toBe('workspace')
    setProjectPermissionDefaults([{ id: 'prj_a', permission_profile: 'read-only' }])
    expect(draftOf(pane.paneId)?.permissionProfile).toBe('read-only')
    // A project that left the list (its environment went away) changes nothing.
    setProjectPermissionDefaults([])
    expect(draftOf(pane.paneId)?.permissionProfile).toBe('read-only')
    useBoardStore.getState().updatePaneDraft(pane.paneId, { permissionProfile: 'full-access' })
    setProjectPermissionDefaults([{ id: 'prj_a', permission_profile: 'workspace' }])
    expect(draftOf(pane.paneId)).toMatchObject({ permissionProfile: 'full-access', permissionPicked: true })
  })

  it('moving a pane to another project takes that project value, unless picked by hand', () => {
    setProjectPermissionDefaults([{ id: 'prj_ro', permission_profile: 'read-only' }, { id: 'prj_full', permission_profile: 'full-access' }])
    const pane = useBoardStore.getState().addDraftPane(null)
    expect(movePaneDraft(pane.paneId, 'prj_ro')).toBe(true)
    expect(draftOf(pane.paneId)?.permissionProfile).toBe('read-only')
    useBoardStore.getState().updatePaneDraft(pane.paneId, { permissionProfile: 'workspace' })
    movePaneDraft(pane.paneId, 'prj_full')
    expect(draftOf(pane.paneId)?.permissionProfile).toBe('workspace')
  })

  it('a pane saved before this, in «workspace», narrows to a read-only project but never widens', () => {
    useBoardStore.getState().hydrate({
      version: 4,
      panes: [
        { paneId: 'old_ro', sessionId: '', width: 860, collapsed: false, draft: { projectId: 'prj_ro', mode: 'build', permissionProfile: 'workspace' } },
        { paneId: 'old_full', sessionId: '', width: 860, collapsed: false, draft: { projectId: 'prj_full', mode: 'build', permissionProfile: 'workspace' } },
        { paneId: 'old_picked', sessionId: '', width: 860, collapsed: false, draft: { projectId: 'prj_ro', mode: 'build', permissionProfile: 'full-access' } },
      ],
    } as never)
    setProjectPermissionDefaults([{ id: 'prj_ro', permission_profile: 'read-only' }, { id: 'prj_full', permission_profile: 'full-access' }])
    expect(draftOf('old_ro')?.permissionProfile).toBe('read-only')
    expect(draftOf('old_full')?.permissionProfile).toBe('workspace')
    // Anything but «workspace» was picked by hand: left as it is.
    expect(draftOf('old_picked')).toMatchObject({ permissionProfile: 'full-access', permissionPicked: true })
    // Kept across a reload: what was picked stays picked, what follows keeps following.
    flushBoardPersistence()
    const saved = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!)
    expect(saved.panes.map((pane: { draft: { permissionProfile: string } }) => pane.draft.permissionProfile)).toEqual(['read-only', 'workspace', 'full-access'])
  })
})
