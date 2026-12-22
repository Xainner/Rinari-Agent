// @vitest-environment jsdom
// «No leído» del Engine (plan «Entornos», E5): las marcas mandan y los recibos las siguen.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sessionRead = vi.fn()
vi.mock('../../services/engine', () => ({ engineApi: { sessionRead: (...args: unknown[]) => sessionRead(...args) } }))

import { READ_BATCH_MAX, applyReadMarks, readUpTo, rememberReadMarks } from './readMarks'
import { markEverythingRead } from './attentionCommands'
import { pendingBySession } from './attentionIndicators'
import { unreadItems, useSessionReads } from '../../stores/sessionReads'
import { unreadTurnIds, useBoardAttentionStore } from '../../stores/boardAttention'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { useEnvironments } from '../../stores/environments'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'

const item = (session_id: string, read_seq: number, result_seq: number) => ({ session_id, read_seq, result_seq, unread: result_seq > read_seq })

function online(...engines: string[]) {
  useEnvironments.setState({
    environments: engines.map((engine) => ({
      engine,
      name: null,
      machineName: null,
      kind: engine === 'local' ? 'local' : 'remote',
      state: engine.startsWith('off') ? 'stopped' : 'ready',
      environmentId: null,
      capabilities: { session_read_v1: true },
    })),
  })
}

beforeEach(() => {
  window.localStorage.clear()
  useSessionReads.getState().reset()
  useBoardAttentionStore.getState().hydrate({})
  useNotificationCenter.setState({ items: [] })
  resetEnvironmentsForTests()
  sessionRead.mockReset()
  sessionRead.mockImplementation(async (items: Array<{ session_id: string; seq: number }>) => ({
    items: items.map((entry) => item(entry.session_id, entry.seq, entry.seq)),
  }))
  online('local')
})

describe('the marks', () => {
  it('only rise: a late listing does not undo a newer read', () => {
    applyReadMarks([item('s1', 0, 9)])
    expect(useSessionReads.getState().marks.s1).toEqual({ readSeq: 0, resultSeq: 9, unread: true })
    applyReadMarks([item('s1', 9, 9)])
    applyReadMarks([item('s1', 0, 9)])
    expect(useSessionReads.getState().marks.s1).toEqual({ readSeq: 9, resultSeq: 9, unread: false })
  })

  it('keeps only what an Engine with marks says', () => {
    expect(unreadItems([{ id: 's1', read_seq: 1, result_seq: 2 }, { id: 's2' }, { session_id: 's3', read_seq: -1, result_seq: 0 }, 'x'])).toEqual([
      { session_id: 's1', read_seq: 1, result_seq: 2 },
    ])
    rememberReadMarks([{ id: 'old' } as never, { id: 'new', read_seq: 3, result_seq: 5 } as never])
    expect(Object.keys(useSessionReads.getState().marks)).toEqual(['new'])
  })
})

describe('receipts follow the Engine', () => {
  it('a conversation read in another window is read here, and so are its bell notices', () => {
    const store = useBoardAttentionStore.getState()
    store.initializeSessionAttention('s1', [])
    store.observeTerminal('s1', 't1', 'completed', 'live', 1, { seq: 7 })
    store.observeTerminal('s1', 't2', 'completed', 'live', 2, { seq: 12 })
    useNotificationCenter.getState().push({ module: 'schedules', title: 'Tarea', target: { kind: 'session', sessionId: 's1' } })
    applyReadMarks([item('s1', 7, 12)])
    expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.s1)).toEqual(['t2'])
    expect(useNotificationCenter.getState().items[0].read).toBe(false)
    applyReadMarks([item('s1', 12, 12)])
    expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.s1)).toEqual([])
    expect(useNotificationCenter.getState().items[0].read).toBe(true)
  })

  it('a result the Engine still has unread comes back unread from history, without a new notice', () => {
    applyReadMarks([item('s1', 5, 9)])
    const store = useBoardAttentionStore.getState()
    store.initializeSessionAttention('s1', [
      { turnId: 't1', outcome: 'completed', seq: 5 },
      { turnId: 't2', outcome: 'completed', seq: 9 },
    ])
    const turns = useBoardAttentionStore.getState().sessions.s1.turns
    expect(turns.t1.state).toBe('seen')
    expect(turns.t2.state).toBe('unread')
    expect(turns.t2.notificationKey).toBe('engine')
  })

  it('old local receipts with no seq go when the Engine says everything is read', () => {
    const store = useBoardAttentionStore.getState()
    store.initializeSessionAttention('s1', [])
    store.observeTerminal('s1', 't1', 'completed', 'live')
    applyReadMarks([item('s1', 4, 4)])
    expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.s1)).toEqual([])
  })

  it('with marks the Engine decides what counts: read there, nothing; unread there, even with no receipt', () => {
    const store = useBoardAttentionStore.getState()
    store.initializeSessionAttention('s1', [])
    store.observeTerminal('s1', 't1', 'failed', 'live')
    const runtime = { timelines: {}, approvals: [] }
    applyReadMarks([item('s2', 0, 3)])
    const rows = pendingBySession(runtime, useBoardAttentionStore.getState().sessions, () => 0, useSessionReads.getState().marks)
    expect(rows.find((row) => row.sessionId === 's1')?.unread).toEqual(['failed'])
    expect(rows.find((row) => row.sessionId === 's2')?.unread).toEqual(['completed'])
    useSessionReads.getState().apply([item('s1', 8, 8)])
    const after = pendingBySession(runtime, { s1: useBoardAttentionStore.getState().sessions.s1 }, () => 0, useSessionReads.getState().marks)
    expect(after.find((row) => row.sessionId === 's1')?.unread).toEqual([])
  })
})

describe('reading tells the Engine', () => {
  it('reads up to the seq, in the environment of each conversation, at once on screen', async () => {
    online('local', 'srv')
    rememberSessionEngine('s1', 'local')
    rememberSessionEngine('s2', 'srv')
    applyReadMarks([item('s1', 0, 9), item('s2', 2, 6)])
    readUpTo([{ sessionId: 's1', seq: 9 }, { sessionId: 's2', seq: 6 }, { sessionId: 'nomarks', seq: 4 }])
    expect(useSessionReads.getState().marks.s1.unread).toBe(false)
    expect(sessionRead.mock.calls).toEqual([
      [[{ session_id: 's1', seq: 9 }], 'local'],
      [[{ session_id: 's2', seq: 6 }], 'srv'],
    ])
    // Already there: nothing is asked again.
    sessionRead.mockClear()
    readUpTo([{ sessionId: 's1', seq: 3 }])
    expect(sessionRead).not.toHaveBeenCalled()
  })

  it('«mark all» sends what was unread at the click, and leaves environments that are off', () => {
    online('local', 'off-pc')
    rememberSessionEngine('s1', 'local')
    rememberSessionEngine('s2', 'off-pc')
    applyReadMarks([item('s1', 0, 9), item('s2', 0, 4), item('s3', 5, 5)])
    // The results of the one that is off stay unread turn by turn too.
    const receipts = useBoardAttentionStore.getState()
    receipts.initializeSessionAttention('s2', [])
    receipts.observeTerminal('s2', 't2', 'completed', 'live', 1, { seq: 4 })
    markEverythingRead()
    expect(sessionRead.mock.calls).toEqual([[[{ session_id: 's1', seq: 9 }], 'local']])
    expect(useSessionReads.getState().marks.s2.unread).toBe(true)
    expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.s2)).toEqual(['t2'])
  })
})

describe('what the Engine does not accept', () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
  const unread = () => Object.entries(useSessionReads.getState().marks).filter(([, marks]) => marks.unread).map(([id]) => id)
  const many = (count: number) => Array.from({ length: count }, (_, index) => item(`m${index}`, 0, 3))

  it('more than one call takes goes in batches, and all of it is read', async () => {
    // The Engine refuses the whole call when it carries more than this.
    sessionRead.mockImplementation(async (items: Array<{ session_id: string; seq: number }>) => {
      if (items.length > 500) throw new Error("Param 'items' must be a list of 1..500 items.")
      return { items: items.map((entry) => item(entry.session_id, entry.seq, entry.seq)) }
    })
    applyReadMarks(many(1201))
    markEverythingRead()
    // On screen at once.
    expect(unread()).toEqual([])
    await settled()
    expect(sessionRead.mock.calls.map(([items]) => items.length)).toEqual([READ_BATCH_MAX, READ_BATCH_MAX, 201])
    expect(unread()).toEqual([])
  })

  it('a refused batch is unread again, only that one, and pressing again completes it', async () => {
    applyReadMarks(many(1100))
    const accepted = sessionRead.getMockImplementation()!
    sessionRead.mockImplementationOnce(accepted).mockRejectedValueOnce(new Error('database is locked'))
    markEverythingRead()
    await settled()
    expect(unread()).toEqual(many(1000).slice(500).map((entry) => entry.session_id))
    const count = () => pendingBySession({ timelines: {}, approvals: [] }, {}, () => 0, useSessionReads.getState().marks).filter((row) => row.unread.length > 0).length
    expect(count()).toBe(500)

    sessionRead.mockClear()
    markEverythingRead()
    await settled()
    expect(sessionRead.mock.calls.map(([items]) => items.length)).toEqual([500])
    expect(count()).toBe(0)
  })

  it('its results are unread again turn by turn, without a new notice, so reading them completes it', async () => {
    const receipts = useBoardAttentionStore.getState()
    receipts.initializeSessionAttention('s1', [])
    receipts.observeTerminal('s1', 't1', 'completed', 'live', 1, { seq: 4 })
    receipts.observeTerminal('s1', 't2', 'failed', 'live', 2, { seq: 9 })
    applyReadMarks([item('s1', 4, 9)])
    sessionRead.mockRejectedValueOnce(new Error('timeout'))
    markEverythingRead()
    expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.s1)).toEqual([])
    await settled()
    const turns = useBoardAttentionStore.getState().sessions.s1.turns
    expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.s1)).toEqual(['t2'])
    expect(turns.t2.notificationKey).toBeTruthy()
    readUpTo([{ sessionId: 's1', seq: 9 }])
    await settled()
    expect(unread()).toEqual([])
    expect(unreadTurnIds(useBoardAttentionStore.getState().sessions.s1)).toEqual([])
  })

  it('a newer read, or the Engine saying it is read, wins over an older refusal', async () => {
    applyReadMarks([item('s1', 0, 9), item('s2', 0, 9)])
    let refuse = (_error: Error) => {}
    sessionRead.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject }))
    readUpTo([{ sessionId: 's1', seq: 5 }, { sessionId: 's2', seq: 9 }])
    readUpTo([{ sessionId: 's1', seq: 9 }])
    applyReadMarks([item('s2', 9, 9)])
    refuse(new Error('timeout'))
    await settled()
    expect(unread()).toEqual([])
  })

  it('a result read while its environment was away is told again when that environment lists it', async () => {
    applyReadMarks([item('far', 0, 7)])
    sessionRead.mockRejectedValueOnce(new Error('not connected'))
    readUpTo([{ sessionId: 'far', seq: 7 }])
    await settled()
    expect(unread()).toEqual(['far'])
    sessionRead.mockClear()
    rememberReadMarks([{ id: 'far', read_seq: 0, result_seq: 7 } as never])
    expect(sessionRead.mock.calls).toEqual([[[{ session_id: 'far', seq: 7 }], 'local']])
    await settled()
    expect(unread()).toEqual([])
    // Told once: the next listing asks for nothing.
    sessionRead.mockClear()
    rememberReadMarks([{ id: 'far', read_seq: 7, result_seq: 7 } as never])
    expect(sessionRead).not.toHaveBeenCalled()
  })
})
