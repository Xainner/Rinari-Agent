import { describe, expect, it } from 'vitest'
import { engineEventAction } from '../activity/turnTimelineReducer'
import { createRuntimeStore } from './runtimeStore'
import {
  EMPTY_APPROVALS,
  EMPTY_MESSAGES,
  selectBusy,
  selectHasContent,
  selectLatestTurn,
  selectLiveSessions,
  selectSessionApprovals,
  selectSessionModel,
  selectSessionTimelines,
  selectThread,
  derivePaneStatus,
  samePaneStatus,
  selectTurnFinalText,
  turnsBySession,
  type PaneFacts,
} from './sessionSelectors'
import type { ModelSummary, SessionSummary } from '../../services/engine'
import type { SessionAttention } from '../../stores/boardAttention'
import type { PendingApproval } from '../../types'

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) =>
  engineEventAction({ type: 'event', event: name, payload }, NOW)!

function storeWithTwoSessions() {
  const store = createRuntimeStore()
  const { dispatch } = store.getState()
  dispatch(event('turn.started', { turn_id: 'a1', session_id: 'A' }))
  dispatch(event('turn.started', { turn_id: 'b1', session_id: 'B' }))
  dispatch(event('model.started', { turn_id: 'b1', session_id: 'B', model_call_id: 'm1', activity_seq: 1 }))
  return store
}

describe('runtime store', () => {
  it('applies the shared reducer and resets by generation', () => {
    const store = storeWithTwoSessions()
    expect(store.getState().busySessions.has('A')).toBe(true)
    expect(store.getState().generation).toBe(0)
    store.getState().reset()
    expect(store.getState().timelines).toEqual({})
    expect(store.getState().generation).toBe(1)
  })

  it('a frame with a word of each conversation says the same as one by one, and leaves what was shown as it was', () => {
    const word = (turn_id: string, session_id: string, delta: string) => event('model.content.delta', { turn_id, session_id, model_call_id: `m-${turn_id}`, delta, activity_seq: 2 })
    const words = [word('a1', 'A', 'uno '), word('b1', 'B', 'dos '), word('a1', 'A', 'tres'), event('turn.completed', { turn_id: 'b1', session_id: 'B' }), word('a1', 'A', '!')]
    const together = storeWithTwoSessions()
    const shown = together.getState().timelines
    const before = { ...shown }
    let published = 0
    together.subscribe(() => { published += 1 })
    together.getState().dispatchMany(words)
    expect(published).toBe(1)
    expect(together.getState().timelines).not.toBe(shown)
    expect(shown).toEqual(before)
    expect(Object.keys(shown).every((id) => shown[id] === before[id])).toBe(true)

    const apart = storeWithTwoSessions()
    for (const action of words) apart.getState().dispatch(action)
    expect(together.getState().timelines).toEqual(apart.getState().timelines)
    expect(together.getState().busySessions).toEqual(apart.getState().busySessions)
    // The next frame starts from what this one showed, without touching it.
    const second = together.getState().timelines
    const a1 = second.a1
    together.getState().dispatchMany([word('a1', 'A', ' más'), word('a1', 'A', '.')])
    expect(second.a1).toBe(a1)
    expect(together.getState().timelines.a1).not.toBe(a1)
  })

  it('keeps the busy set reference across content deltas of a session', () => {
    const store = storeWithTwoSessions()
    const before = store.getState().busySessions
    store.getState().dispatch(event('model.content.delta', {
      turn_id: 'b1', session_id: 'B', model_call_id: 'm1', delta: 'tok', activity_seq: 2, stream_seq: 1,
    }))
    expect(store.getState().busySessions).toBe(before)
  })
})

describe('session selectors', () => {
  it('returns the same timeline map for a session when only another session changed', () => {
    const store = storeWithTwoSessions()
    const first = selectSessionTimelines(store.getState(), 'A')
    expect(Object.keys(first)).toEqual(['a1'])
    store.getState().dispatch(event('model.content.delta', {
      turn_id: 'b1', session_id: 'B', model_call_id: 'm1', delta: 'tok', activity_seq: 2, stream_seq: 1,
    }))
    const second = selectSessionTimelines(store.getState(), 'A')
    expect(second).toBe(first)
    const changedB = selectSessionTimelines(store.getState(), 'B')
    expect(Object.keys(changedB)).toEqual(['b1'])
  })

  it('returns a new map when the session itself changed', () => {
    const store = storeWithTwoSessions()
    const first = selectSessionTimelines(store.getState(), 'A')
    store.getState().dispatch(event('turn.completed', { turn_id: 'a1', session_id: 'A' }))
    const second = selectSessionTimelines(store.getState(), 'A')
    expect(second).not.toBe(first)
    expect(second.a1.status).toBe('completed')
  })

  it('groups the turns once per change, and only the conversation that changed gets a new group', () => {
    const store = storeWithTwoSessions()
    const { dispatch, resetSessions } = store.getState()
    const groups = () => turnsBySession(store.getState().timelines)
    const plain = () => {
      const all: Record<string, string[]> = {}
      for (const turn of Object.values(store.getState().timelines)) (all[turn.sessionId] ??= []).push(turn.turnId)
      return all
    }
    const listed = () => Object.fromEntries([...groups()].map(([id, turns]) => [id, Object.keys(turns)]))
    const first = groups()
    expect(groups()).toBe(first)

    dispatch(event('turn.started', { turn_id: 'a2', session_id: 'A' }))
    dispatch(event('turn.started', { turn_id: 'c1', session_id: 'C' }))
    expect(listed()).toEqual(plain())
    expect(listed().A).toEqual(['a1', 'a2'])
    expect(groups().get('B')).toBe(first.get('B'))
    const before = groups()

    // A server that comes back: only its conversations are forgotten.
    resetSessions((id) => id === 'A')
    expect(listed()).toEqual(plain())
    expect(groups().has('A')).toBe(false)
    expect(selectSessionTimelines(store.getState(), 'A')).toEqual({})
    expect(groups().get('B')).toBe(before.get('B'))
    expect(groups().get('C')).toBe(before.get('C'))

    // The same id in another runtime is another turn: nothing of this one is left in it.
    const other = createRuntimeStore()
    other.getState().dispatch(event('turn.started', { turn_id: 'b1', session_id: 'Z' }))
    expect([...turnsBySession(other.getState().timelines)].map(([id, turns]) => [id, Object.keys(turns)])).toEqual([['Z', ['b1']]])
    expect(listed()).toEqual(plain())
  })

  it('says which conversations have a turn going on, always in the same order', () => {
    const store = createRuntimeStore()
    const { dispatch } = store.getState()
    for (const id of ['C', 'A', 'B']) dispatch(event('turn.started', { turn_id: `t-${id}`, session_id: id }))
    expect(selectLiveSessions(store.getState())).toEqual(['A', 'B', 'C'])
    dispatch(event('turn.completed', { turn_id: 't-A', session_id: 'A' }))
    dispatch(event('approval.requested', { turn_id: 't-C', session_id: 'C', approval_id: 'ap1', capability: 'shell.exec' }))
    expect(selectLiveSessions(store.getState())).toEqual(['B', 'C'])
  })

  it('uses stable empty values and busy/content booleans', () => {
    const store = storeWithTwoSessions()
    expect(selectThread(store.getState(), 'missing')).toBe(EMPTY_MESSAGES)
    expect(selectSessionApprovals(store.getState(), 'A')).toBe(EMPTY_APPROVALS)
    expect(selectBusy(store.getState(), 'A')).toBe(true)
    expect(selectBusy(store.getState(), '')).toBe(false)
    expect(selectHasContent(store.getState(), 'A')).toBe(true)
    expect(selectHasContent(store.getState(), 'C')).toBe(false)
  })

  it('filters approvals per session and keeps the reference between unrelated events', () => {
    const store = storeWithTwoSessions()
    store.getState().dispatch(event('approval.requested', {
      turn_id: 'a1', session_id: 'A', approval_id: 'ap1', capability: 'shell.exec', risk: 'high', description: 'run',
    }))
    const first = selectSessionApprovals(store.getState(), 'A')
    expect(first.map((item) => item.approval_id)).toEqual(['ap1'])
    expect(selectSessionApprovals(store.getState(), 'B')).toBe(EMPTY_APPROVALS)
    store.getState().dispatch(event('model.content.delta', {
      turn_id: 'b1', session_id: 'B', model_call_id: 'm1', delta: 'x', activity_seq: 2, stream_seq: 1,
    }))
    expect(selectSessionApprovals(store.getState(), 'A')).toBe(first)
  })

  it('picks the latest turn by turnIndex, then time, then stable id', () => {
    const base = { sessionId: 'A', status: 'completed' as const, startedAt: 10, userMessage: '', items: [] }
    expect(selectLatestTurn({ timelines: {
      t1: { ...base, turnId: 't1', turnIndex: 1 },
      t2: { ...base, turnId: 't2', turnIndex: 2, startedAt: 5 },
    } }, 'A')?.turnId).toBe('t2')
    expect(selectLatestTurn({ timelines: {
      t1: { ...base, turnId: 't1', startedAt: 10 },
      t2: { ...base, turnId: 't2', startedAt: 20 },
    } }, 'A')?.turnId).toBe('t2')
    expect(selectLatestTurn({ timelines: {
      tb: { ...base, turnId: 'tb' },
      ta: { ...base, turnId: 'ta' },
    } }, 'A')?.turnId).toBe('tb')
    expect(selectLatestTurn({ timelines: {} }, 'A')).toBeNull()
  })

  it('resolves the session model only from the record, never the global default', () => {
    const models = [
      { id: 'm-global', alias: 'G', active: true },
      { id: 'm-session', alias: 'S', active: false },
    ] as ModelSummary[]
    expect(selectSessionModel(models, { model_id: 'm-session' } as SessionSummary)?.alias).toBe('S')
    expect(selectSessionModel(models, { model_id: 'gone' } as SessionSummary)).toBeNull()
    expect(selectSessionModel(models, null)).toBeNull()
  })
})

describe('pane status (§8.5)', () => {
  const facts: PaneFacts = {
    sessionId: 'A', row: undefined, timelines: {}, approvals: [], questions: [], receipts: undefined, marks: undefined,
    queued: 0, connection: 'online', prepared: { state: 'ready' }, historyPhase: 'loaded',
  }
  const status = (partial: Partial<PaneFacts>) => derivePaneStatus({ ...facts, ...partial })
  const receipts = (turns: SessionAttention['turns']): SessionAttention => ({ initialized: true, turns, lastSeenTurnId: null, trackedActiveTurnIds: [] })
  const approval = (state: 'pending' | 'resolving') => ({ approval_id: 'ap1', session_id: 'A', status: state }) as unknown as PendingApproval

  function stateAfter(events: Array<[string, Record<string, unknown>]>) {
    const store = createRuntimeStore()
    for (const [name, payload] of events) store.getState().dispatch(event(name, payload))
    return store.getState()
  }
  const working = () => stateAfter([['turn.started', { turn_id: 't1', session_id: 'A' }]]).timelines
  const finished = () => stateAfter([
    ['turn.started', { turn_id: 't1', session_id: 'A' }],
    ['turn.completed', { turn_id: 't1', session_id: 'A' }],
  ]).timelines

  it('follows the precedence: disconnected > cancelling > needs_you > working > not prepared > terminal > idle', () => {
    expect(status({}).kind).toBe('idle')
    expect(status({ timelines: working() })).toMatchObject({ kind: 'working', turnId: 't1' })
    expect(status({ timelines: working(), approvals: [approval('pending')] }).kind).toBe('needs_you')
    expect(status({ timelines: working(), questions: [{}] }).kind).toBe('needs_you')
    const cancelling = working()
    cancelling.t1 = { ...cancelling.t1, status: 'cancelling' }
    expect(status({ timelines: cancelling, approvals: [approval('pending')] }).kind).toBe('cancelling')
    // A conversation that could not be opened: what is known to run still is said first.
    expect(status({ timelines: working(), prepared: { state: 'missing', message: '' } })).toMatchObject({ kind: 'working', availability: 'error' })
    expect(status({ timelines: finished(), prepared: { state: 'archived', message: '' } })).toMatchObject({ kind: 'unavailable', availability: 'error' })
  })

  it('without its Rinari nothing is said to work, to wait for an answer or to have failed', () => {
    const lost = { connection: 'offline' as const, timelines: working(), approvals: [approval('pending')] }
    expect(status(lost)).toMatchObject({ kind: 'unconfirmed', turnId: 't1', availability: 'disconnected', pendingApprovals: 1 })
    expect(status({ connection: 'offline', timelines: finished() })).toMatchObject({ kind: 'offline', latestOutcome: 'completed' })
    // This computer's Rinari starting is not a lost connection, but a live turn is not confirmed either.
    expect(status({ connection: 'starting' })).toMatchObject({ kind: 'loading', availability: 'disconnected' })
    expect(status({ connection: 'starting', timelines: working() }).kind).toBe('unconfirmed')
  })

  it('what has not been read is loading, never «no activity»; what is known is said meanwhile', () => {
    expect(status({ historyPhase: undefined })).toMatchObject({ kind: 'loading', availability: 'loading' })
    expect(status({ historyPhase: 'unloaded' }).kind).toBe('loading')
    expect(status({ prepared: undefined }).kind).toBe('loading')
    expect(status({ historyPhase: 'error' })).toMatchObject({ kind: 'unavailable', availability: 'error' })
    expect(status({ historyPhase: 'loading', timelines: finished() })).toMatchObject({ kind: 'done', availability: 'loading' })
    expect(status({ historyPhase: 'loading', timelines: working() }).kind).toBe('working')
  })

  it('a request being answered no longer waits for you, and one this window does not know still does', () => {
    expect(status({ timelines: working(), approvals: [approval('resolving')] })).toMatchObject({ kind: 'working', pendingApprovals: 0 })
    const waiting = working()
    waiting.t1 = { ...waiting.t1, status: 'approval' }
    expect(status({ timelines: waiting })).toMatchObject({ kind: 'needs_you', pendingApprovals: 0 })
    expect(status({ timelines: waiting, approvals: [approval('resolving')] }).kind).toBe('working')
  })

  it('a question nobody has answered about is not «none»: its row may know of one', () => {
    expect(status({ questions: null })).toMatchObject({ kind: 'idle', pendingQuestions: null })
    const row = { id: 'A', waiting: { approvals: 0, questions: 1 } } as unknown as SessionSummary
    expect(status({ questions: null, row })).toMatchObject({ kind: 'needs_you', pendingQuestions: 1 })
    // Once asked, what it answered counts.
    expect(status({ questions: [], row })).toMatchObject({ kind: 'idle', pendingQuestions: 0 })
  })

  it('maps terminals to done/failed/stopped/cancelled and keeps unread as an independent dimension', () => {
    const done = stateAfter([
      ['turn.started', { turn_id: 't1', session_id: 'A' }],
      ['model.content.completed', { turn_id: 't1', session_id: 'A', model_call_id: 'm', output_kind: 'final', content: 'listo', activity_seq: 1 }],
      ['turn.completed', { turn_id: 't1', session_id: 'A' }],
    ])
    expect(status({ timelines: done.timelines, receipts: receipts({ t1: { turnId: 't1', state: 'unread', outcome: 'completed' } }) }))
      .toMatchObject({ kind: 'done', turnId: 't1', latestTerminalTurnId: 't1', latestOutcome: 'completed', unread: true, unreadResultCount: 1 })
    expect(selectTurnFinalText(selectLatestTurn(done, 'A'))).toBe('listo')
    const failed = stateAfter([
      ['turn.started', { turn_id: 't1', session_id: 'A' }],
      ['turn.failed', { turn_id: 't1', session_id: 'A', error: { message: 'boom' } }],
    ])
    expect(status({ timelines: failed.timelines })).toMatchObject({ kind: 'failed', error: 'boom' })
    const stopped = stateAfter([
      ['turn.started', { turn_id: 't1', session_id: 'A' }],
      ['turn.stopped', { turn_id: 't1', session_id: 'A', reason: 'budget', details: { content: 'Budget reached' } }],
    ])
    expect(status({ timelines: stopped.timelines })).toMatchObject({ kind: 'stopped', stopReason: { code: 'budget' } })
    const cancelled = stateAfter([
      ['turn.started', { turn_id: 't1', session_id: 'A' }],
      ['turn.cancelled', { turn_id: 't1', session_id: 'A' }],
    ])
    expect(status({ timelines: cancelled.timelines }).kind).toBe('cancelled')
  })

  it('a new active turn wins over an older terminal, and the terminal stays reachable', () => {
    const state = stateAfter([
      ['turn.started', { turn_id: 't1', session_id: 'A' }],
      ['turn.completed', { turn_id: 't1', session_id: 'A' }],
      ['turn.started', { turn_id: 't2', session_id: 'A' }],
    ])
    expect(status({ timelines: state.timelines, receipts: receipts({ t1: { turnId: 't1', state: 'unread', outcome: 'completed' } }) }))
      .toMatchObject({ kind: 'working', turnId: 't2', latestTerminalTurnId: 't1', unread: true })
  })

  it('what its Rinari says is unread wins over what this window saw', () => {
    const seenHere = receipts({ t1: { turnId: 't1', state: 'unread', outcome: 'completed', seq: 5 } })
    // Read in another window or on the phone.
    expect(status({ receipts: seenHere, marks: { readSeq: 5, resultSeq: 5, unread: false } })).toMatchObject({ unread: false, unreadResultCount: 0 })
    // Ended out of sight of this window: unread, and how many is not known.
    expect(status({ marks: { readSeq: 1, resultSeq: 9, unread: true } })).toMatchObject({ unread: true, unreadResultCount: null })
    expect(status({ receipts: seenHere, marks: { readSeq: 1, resultSeq: 9, unread: true } })).toMatchObject({ unread: true, unreadResultCount: null })
    expect(status({ receipts: seenHere, marks: { readSeq: 1, resultSeq: 5, unread: true } })).toMatchObject({ unread: true, unreadResultCount: 1 })
  })

  it('compares statuses by value so badges keep their reference across deltas', () => {
    const timelines = working()
    const a = status({ timelines })
    const b = status({ timelines })
    expect(a).not.toBe(b)
    expect(samePaneStatus(a, b)).toBe(true)
    expect(samePaneStatus(a, { ...b, unreadResultCount: 2, unread: true })).toBe(false)
    expect(samePaneStatus(a, { ...b, queued: 2 })).toBe(false)
  })
})
