import { describe, expect, it } from 'vitest'
import { buildChatStream } from './buildChatStream'
import { createInitialTimelineState, engineEventAction, turnTimelineReducer } from './turnTimelineReducer'

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!

describe('narrative activity timeline', () => {
  it('updates one compaction identity and preserves failure', () => {
    const ids = { turn_id: 'compact', session_id: 'session', compaction_id: 'operation' }
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('governor.compact', { ...ids, status: 'started', activity_seq: 1 }))
    state = turnTimelineReducer(state, event('governor.compact', { ...ids, status: 'failed', activity_seq: 2 }))
    expect(state.timelines.compact.items).toHaveLength(1)
    expect(state.timelines.compact.items[0]).toMatchObject({ type: 'context', status: 'failed' })
  })
  it('does not resurrect a completed turn when its agent reports a late failure', () => {
    let state = createInitialTimelineState()
    const ids = { turn_id: 't1', session_id: 's1' }
    state = turnTimelineReducer(state, event('turn.started', ids))
    state = turnTimelineReducer(state, event('agent.started', { ...ids, agent_id: 'a1' }))
    state = turnTimelineReducer(state, event('turn.completed', ids))
    state = turnTimelineReducer(state, event('agent.failed', { ...ids, agent_id: 'a1' }))
    expect(state.timelines.t1.status).toBe('completed')
    expect(state.busySessions.has('s1')).toBe(false)
    state = turnTimelineReducer(state, event('turn.started', { turn_id: 't2', session_id: 's1' }))
    state = turnTimelineReducer(state, event('agent.failed', { ...ids, agent_id: 'a1' }))
    expect(state.busySessions.has('s1')).toBe(true)
  })
  it.each(['agency_errand', 'agency_office', 'agency_delivery'])('keeps the live turn origin %s, so the bubble is not the owner\'s', (kind) => {
    const origin = { kind, team_id: 'team_1', from_label: 'Ana' }
    const state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', { turn_id: 't1', session_id: 's1', message: 'Recado', origin }))
    expect(state.timelines.t1.origin).toEqual(origin)
  })
  it('retains the mode of the turn independently of later session changes', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', { turn_id: 'plan', session_id: 's1', mode: 'plan' }))
    state = turnTimelineReducer(state, event('turn.completed', { turn_id: 'plan', session_id: 's1' }))
    state = turnTimelineReducer(state, event('turn.started', { turn_id: 'build', session_id: 's1', mode: 'build' }))
    expect(state.timelines.plan.mode).toBe('plan')
    expect(state.timelines.build.mode).toBe('build')
  })
  it('merges model deltas and completion into one logical call', () => {
    let state = createInitialTimelineState()
    state = turnTimelineReducer(state, event('turn.started', { turn_id: 't1', session_id: 's1' }))
    state = turnTimelineReducer(state, event('model.started', { turn_id: 't1', session_id: 's1', model_call_id: 'm1', activity_seq: 1 }))
    state = turnTimelineReducer(state, event('model.content.delta', { turn_id: 't1', session_id: 's1', model_call_id: 'm1', activity_seq: 1, delta: 'Ho' }))
    state = turnTimelineReducer(state, event('model.content.completed', { turn_id: 't1', session_id: 's1', model_call_id: 'm1', activity_seq: 1, content: 'Hola', output_kind: 'final' }))
    expect(state.timelines.t1.items).toHaveLength(1)
    expect(state.timelines.t1.items[0]).toMatchObject({ type: 'model', content: 'Hola', outputKind: 'final' })
  })

  it('a retried model call drops the failed attempt text and says it is retrying', () => {
    const ids = { turn_id: 't1', session_id: 's1', model_call_id: 'm1', activity_seq: 1 }
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', { turn_id: 't1', session_id: 's1' }))
    state = turnTimelineReducer(state, event('model.started', ids))
    state = turnTimelineReducer(state, event('model.content.delta', { ...ids, delta: 'Voy a re' }))
    state = turnTimelineReducer(state, event('model.retrying', { ...ids, attempt: 2, max_attempts: 3, reason: 'STREAM_INTERRUPTED' }))
    expect(state.timelines.t1.items).toHaveLength(1)
    expect(state.timelines.t1.items[0]).toMatchObject({ type: 'model', status: 'thinking', content: '', retry: { attempt: 2, maxAttempts: 3, reason: 'STREAM_INTERRUPTED' } })
    state = turnTimelineReducer(state, event('model.content.delta', { ...ids, delta: 'Voy a revisar' }))
    expect(state.timelines.t1.items[0]).toMatchObject({ content: 'Voy a revisar' })
    state = turnTimelineReducer(state, event('model.content.completed', { ...ids, content: 'Voy a revisar', output_kind: 'final' }))
    expect(state.timelines.t1.items[0]).toMatchObject({ content: 'Voy a revisar', retry: undefined })
  })

  it('a stop at a safety limit keeps which limit and that it can continue', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', { turn_id: 't1', session_id: 's1' }))
    state = turnTimelineReducer(state, event('turn.stopped', {
      turn_id: 't1', session_id: 's1', reason: 'emergency_limit', recoverable: true,
      details: { content: 'Stopped: turn budget exhausted (model-calls).', stop: { budget: 'model-calls', limit: 500 } },
    }))
    expect(state.timelines.t1.stopReason).toMatchObject({ code: 'emergency_limit', budget: 'model-calls', limit: 500, recoverable: true })
  })

  it('a model that cannot see images leaves a notice instead of a silent drop', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', { turn_id: 't1', session_id: 's1' }))
    state = turnTimelineReducer(state, event('vision.failed', {
      turn_id: 't1', session_id: 's1', vision_id: 'v1', activity_seq: 1, route: 'conversation', fallback: 'without_images',
      error: "This model can't see images; continued without them.",
    }))
    expect(state.timelines.t1.items[0]).toMatchObject({ type: 'vision', fallback: 'without_images', status: 'failed' })
  })

  it('says so when the model ignored the chosen reasoning level', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', { turn_id: 't1', session_id: 's1' }))
    state = turnTimelineReducer(state, event('provider.reasoning.dropped', { turn_id: 't1', session_id: 's1', activity_seq: 1, model: 'm', effort: 'high', reason: 'no' }))
    expect(state.timelines.t1.items[0]).toMatchObject({ type: 'system', kind: 'reasoning_dropped', label: 'high' })
  })

  it('keeps separate tool calls ordered and settles the turn', () => {
    let state = createInitialTimelineState()
    state = turnTimelineReducer(state, event('turn.started', { turn_id: 't1', session_id: 's1' }))
    state = turnTimelineReducer(state, event('tool.started', { turn_id: 't1', session_id: 's1', tool_call_id: 'b', tool: 'shell.exec', activity_seq: 3 }))
    state = turnTimelineReducer(state, event('tool.completed', { turn_id: 't1', session_id: 's1', tool_call_id: 'a', tool: 'file.read', activity_seq: 2 }))
    state = turnTimelineReducer(state, event('turn.completed', { turn_id: 't1', session_id: 's1' }))
    expect(state.timelines.t1.items.map((item) => item.id)).toEqual(['tool:a', 'tool:b'])
    expect(state.timelines.t1.status).toBe('completed')
    expect(state.busySessions.has('s1')).toBe(false)
  })

  it('updates approval in place and disables it after resolution', () => {
    let state = createInitialTimelineState()
    state = turnTimelineReducer(state, event('approval.requested', { turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 1, capability: 'shell.exec' }))
    state = turnTimelineReducer(state, event('approval.resolved', { turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 1, decision: 'allow_once' }))
    expect(state.timelines.t1.items).toHaveLength(1)
    expect(state.timelines.t1.items[0]).toMatchObject({ type: 'approval', status: 'allowed' })
    expect(state.approvals).toHaveLength(0)
  })

  it('preserves non-reusable approval choices from the engine', () => {
    const state = turnTimelineReducer(createInitialTimelineState(), event('approval.requested', {
      turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 1,
      capability: 'fs.write', choices: ['deny', 'allow_once'],
      rule_id: 'sensitive_file_write', reusable: false,
    }))
    expect(state.timelines.t1.items[0]).toMatchObject({
      type: 'approval', choices: ['deny', 'allow_once'],
      ruleId: 'sensitive_file_write', reusable: false,
    })
  })

  it('a request keeps its whole card, from its event and from the list of a window that connects later', () => {
    const card = {
      turn_id: 't1', session_id: 's1', approval_id: 'p1', capability: 'shell.exec', target: 'git push', risk: 'high', description: 'shell.exec: git push',
      choices: ['deny', 'allow_once', 'allow_session', 'allow_project'], rule_id: 'git_remote_mutation', reusable: true, grant_scope: 'project', grant_target: 'C:/repo', binding_mode: 'exact',
    }
    const asked = { type: 'approval', approvalId: 'p1', status: 'pending', target: 'git push', risk: 'high', choices: card.choices, ruleId: 'git_remote_mutation', reusable: true, grantScope: 'project', grantTarget: 'C:/repo', exact: true }
    const live = turnTimelineReducer(createInitialTimelineState(), event('approval.requested', { ...card, activity_seq: 1 }))
    expect(live.approvals[0].card).toMatchObject(asked)
    expect(live.timelines.t1.items[0]).toMatchObject(asked)
    const later = turnTimelineReducer(createInitialTimelineState(), { type: 'approvals/restored', approvals: [card] })
    expect(later.approvals[0]).toMatchObject({ approval_id: 'p1', session_id: 's1', turn_id: 't1', status: 'pending', card: asked })
  })

  it('a request answered where this window did not hear it stops waiting when its history says so', () => {
    const asked = (approval_id: string, activity_seq: number) => event('approval.requested', { turn_id: 't1', session_id: 's1', approval_id, activity_seq, capability: 'shell.exec' })
    const row = (items: unknown[], status = 'running') => ({ turn_id: 't1', session_id: 's1', turn_index: 0, status, items }) as never
    const requested = { event: 'approval.requested', approval_id: 'p1', activity_seq: 1, capability: 'shell.exec' }
    const answered = { event: 'approval.resolved', approval_id: 'p1', activity_seq: 1, decision: 'deny' }
    let state = turnTimelineReducer(createInitialTimelineState(), asked('p1', 1))
    state = turnTimelineReducer(state, asked('p2', 2))
    const statusOf = (from: typeof state) => from.timelines.t1.items.map((item) => (item as { status?: string }).status)

    // The history is behind: it does not close what is waiting.
    const behind = turnTimelineReducer(state, { type: 'timeline/loaded', sessionId: 's1', turns: [row([requested])] })
    expect(statusOf(behind)).toEqual(['pending', 'pending'])
    expect(behind.approvals).toBe(state.approvals)

    const one = turnTimelineReducer(state, { type: 'timeline/loaded', sessionId: 's1', turns: [row([requested, answered])] })
    expect(statusOf(one)).toEqual(['denied', 'pending'])
    expect(one.approvals.map((item) => item.approval_id)).toEqual(['p2'])
    expect(one.timelines.t1.status).toBe('approval')
    // With the last one gone, the turn goes on.
    const none = turnTimelineReducer(one, { type: 'approvals/gone', approvalIds: ['p2'] })
    expect(none.approvals).toEqual([])
    expect(none.timelines.t1.status).toBe('running')
    expect(turnTimelineReducer(none, { type: 'approvals/gone', approvalIds: ['p2'] })).toBe(none)
  })

  it('an answer on its way shows in the list and inside a subagent, and only touches its turn', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('approval.requested', { turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 1, capability: 'shell.exec' }))
    state = turnTimelineReducer(state, event('approval.requested', { turn_id: 't2', session_id: 's2', approval_id: 'p2', activity_seq: 1, capability: 'shell.exec' }))
    const [asked] = state.timelines.t1.items
    state = { ...state, timelines: { ...state.timelines, t1: { ...state.timelines.t1, items: [{ id: 'agent:a', type: 'agent', activitySeq: 1, occurredAt: 1, items: [asked] } as unknown as typeof asked] } } }
    const inside = (from: typeof state) => (from.timelines.t1.items[0] as unknown as { items: Array<{ status: string }> }).items[0].status

    const sending = turnTimelineReducer(state, { type: 'approval/resolving', approvalId: 'p1' })
    expect(inside(sending)).toBe('resolving')
    expect(sending.approvals.map((item) => item.status)).toEqual(['resolving', 'pending'])
    expect(sending.timelines.t2).toBe(state.timelines.t2)
    // It did not get through: it can be answered again.
    const refused = turnTimelineReducer(sending, { type: 'approval/pending', approvalId: 'p1' })
    expect(inside(refused)).toBe('pending')
    expect(refused.approvals.map((item) => item.status)).toEqual(['pending', 'pending'])
  })

  it('a request settled in another window does not open again when the answer from here fails', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('approval.requested', { turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 1, capability: 'shell.exec' }))
    state = turnTimelineReducer(state, { type: 'approval/resolving', approvalId: 'p1' })
    state = turnTimelineReducer(state, event('approval.resolved', { turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 2, decision: 'deny' }))
    state = turnTimelineReducer(state, { type: 'approval/pending', approvalId: 'p1' })
    expect(state.timelines.t1.items[0]).toMatchObject({ status: 'denied' })
    expect(state.approvals).toEqual([])
  })

  it('keeps a connector tool approval scoped to the tool (mcp_tool_permissions_v1)', () => {
    const state = turnTimelineReducer(createInitialTimelineState(), event('approval.requested', {
      turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 1,
      capability: 'mcp.tool', choices: ['deny', 'allow_once', 'allow_session', 'allow_project'], grant_scope: 'mcp_tool',
    }))
    expect(state.timelines.t1.items[0]).toMatchObject({ type: 'approval', grantScope: 'mcp_tool' })
  })

  it('keeps what a card covers and why it closed on its own (grant_binding_v1, permission_live_v1)', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('approval.requested', {
      turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 1,
      capability: 'desktop.commit', target: 'send|press enter — Slack', grant_target: 'send|slack', rule_id: 'desktop_commit',
    }))
    expect(state.timelines.t1.items[0]).toMatchObject({ type: 'approval', status: 'pending', grantTarget: 'send|slack' })
    expect(state.approvals).toHaveLength(1)
    state = turnTimelineReducer(state, event('approval.resolved', {
      turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 2, decision: 'deny', reason: 'permission_changed',
    }))
    expect(state.timelines.t1.items).toHaveLength(1)
    expect(state.timelines.t1.items[0]).toMatchObject({ status: 'denied', reason: 'permission_changed', grantTarget: 'send|slack' })
    expect(state.timelines.t1.status).toBe('running')
    expect(state.approvals).toHaveLength(0)
  })

  it('keeps that a card is for exactly what it shows, also once it is answered', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('approval.requested', {
      turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 1,
      capability: 'shell.exec', target: 'rm -rf build', rule_id: 'delete_recursive', binding_mode: 'exact',
    }))
    expect(state.timelines.t1.items[0]).toMatchObject({ type: 'approval', exact: true })
    state = turnTimelineReducer(state, event('approval.resolved', { turn_id: 't1', session_id: 's1', approval_id: 'p1', activity_seq: 2, decision: 'allow_session' }))
    expect(state.timelines.t1.items[0]).toMatchObject({ status: 'allowed', exact: true })
  })

  it('deduplicates changeset lifecycle and retains its persisted files', () => {
    let state = createInitialTimelineState()
    state = turnTimelineReducer(state, event('turn.changes.completed', {
      turn_id: 't1', session_id: 's1', id: 'chg1', activity_seq: 4,
      additions: 2, deletions: 1, undoable: true, attribution_complete: true,
      warnings: [], files: [{ path: 'a.ts', absolute_path: '/repo/a.ts', kind: 'modified', ownership: 'agent', confidence: 'exact', binary: false, sensitive: false, diff: '+x', diff_truncated: false, undoable: true }],
    }))
    state = turnTimelineReducer(state, event('turn.changes.undo.completed', {
      turn_id: 't1', session_id: 's1', changeset_id: 'chg1', activity_seq: 8,
      status: 'undone', applied: ['a.ts'], skipped: [], conflicts: [],
    }))
    expect(state.timelines.t1.items).toHaveLength(1)
    expect(state.timelines.t1.items[0]).toMatchObject({
      type: 'changeset', changesetId: 'chg1', status: 'undone',
      additions: 2, files: [{ path: 'a.ts' }],
    })
  })

  it('deduplicates history messages covered by a timeline', () => {
    const timeline = { turnId: 't1', sessionId: 's1', status: 'completed' as const, startedAt: NOW, completedAt: NOW + 1, userMessage: 'Hola', items: [] }
    const rows = buildChatStream([
      { id: 'u', role: 'user', content: 'Hola', createdAt: NOW, turnId: 't1' },
      { id: 'a', role: 'assistant', content: 'Hola', createdAt: NOW + 1, turnId: 't1' },
    ], { t1: timeline }, 's1')
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('timeline')
  })

  it('reconciles a snapshot into the live model row without repeating content', () => {
    let state = createInitialTimelineState()
    state = turnTimelineReducer(state, event('model.content.delta', { turn_id: 't1', session_id: 's1', model_call_id: 'm1', activity_seq: 1, delta: 'Hola' }))
    state = turnTimelineReducer(state, {
      type: 'snapshot/restored',
      now: NOW + 1,
      snapshot: { active_turns: [{ turn_id: 't1', session_id: 's1', started_at: NOW, items: [{ event: 'model.content.delta', turn_id: 't1', session_id: 's1', model_call_id: 'm1', activity_seq: 1, content: 'Hola', delta: 'Hola' }] }] },
    })
    expect(state.timelines.t1.items).toHaveLength(1)
    expect(state.timelines.t1.items[0]).toMatchObject({ content: 'Hola' })
  })

  it('lets persisted terminal history settle a live timeline', () => {
    let state = createInitialTimelineState()
    state = turnTimelineReducer(state, event('turn.started', { turn_id: 't1', session_id: 's1' }))
    state = turnTimelineReducer(state, { type: 'timeline/loaded', sessionId: 's1', turns: [{ turn_id: 't1', session_id: 's1', turn_index: 0, status: 'completed', started_at: new Date(NOW).toISOString(), completed_at: new Date(NOW + 2).toISOString(), user_message: 'Hola', items: [], final_response: 'Hola' }] })
    expect(state.timelines.t1.status).toBe('completed')
    expect(state.timelines.t1.items).toHaveLength(1)
  })
})


it('keeps child commands and answers inside one agent card through live updates and reload', () => {
  const base = { turn_id: 't', session_id: 's', agent_id: 'a', agent: 'explore', occurred_at: new Date(NOW).toISOString() }
  const rows = [
    { ...base, event: 'agent.started', activity_seq: 1, objective: 'Inspect SSH' },
    { ...base, event: 'agent.activity', child_event: 'tool.started', activity_seq: 2, tool_call_id: 'tc', tool: 'shell.exec' },
    { ...base, event: 'agent.activity', child_event: 'tool.completed', activity_seq: 2, tool_call_id: 'tc', tool: 'shell.exec', presentation: { kind: 'command', status: 'success', stdout: 'Máquina lista\n', stderr: '' } },
    { ...base, event: 'agent.activity', child_event: 'model.content.completed', activity_seq: 3, model_call_id: 'm', content: 'Child answer', output_kind: 'final' },
    { ...base, event: 'agent.completed', activity_seq: 4, summary: 'Child answer' },
  ]
  let state = createInitialTimelineState()
  for (const row of rows) state = turnTimelineReducer(state, event(row.event, row))
  expect(state.timelines.t.items).toHaveLength(1)
  expect(state.timelines.t.items[0]).toMatchObject({ type: 'agent', status: 'completed', items: [
    { type: 'tool', status: 'completed', presentation: { stdout: 'Máquina lista\n' } },
    { type: 'model', content: 'Child answer' },
  ] })
  const restored = turnTimelineReducer(createInitialTimelineState(), { type: 'timeline/loaded', sessionId: 's', turns: [{
    turn_id: 't', session_id: 's', turn_index: 1, status: 'completed', started_at: '2026-09-11', completed_at: '2026-09-11', user_message: 'Inspect', items: rows, final_response: 'Parent answer',
  }] })
  expect(restored.timelines.t.items.filter(item => item.type === 'agent')).toEqual(state.timelines.t.items)
  expect(restored.timelines.t.items.filter(item => item.type === 'model')).toMatchObject([{ content: 'Parent answer' }])
})


it('merges visual analysis without inventing tool calls and restores history', () => {
  const payload = { session_id: 's1', turn_id: 'v1', vision_id: 'image-query', activity_seq: 1,
    route: 'dedicated', model_id: 'visual', question: '¿Qué ves?',
    images: [{ uri: 'artifact://s1/media/a.png', name: 'a.png', path: 'a.png', width: 30, height: 20 }] }
  let state = turnTimelineReducer(createInitialTimelineState(), event('vision.started', payload))
  state = turnTimelineReducer(state, event('vision.completed', { ...payload, analysis: 'Una imagen', cached: false }))
  state = turnTimelineReducer(state, event('vision.completed', { ...payload, analysis: 'Una imagen', cached: false }))
  expect(state.timelines.v1.items).toHaveLength(1)
  expect(state.timelines.v1.items[0]).toMatchObject({ type: 'vision', status: 'completed', analysis: 'Una imagen' })
  expect(state.timelines.v1.items.filter(item => item.type === 'tool')).toHaveLength(0)
  const restored = turnTimelineReducer(createInitialTimelineState(), { type: 'timeline/loaded', sessionId: 's1', turns: [{
    turn_id: 'v1', session_id: 's1', status: 'completed', started_at: '2026-09-12T00:00:00Z',
    items: [{ ...payload, event: 'vision.completed', analysis: 'Una imagen' }],
  } as never] })
  expect(restored.timelines.v1.items[0]).toMatchObject({ type: 'vision', analysis: 'Una imagen' })
})

describe('peer provenance', () => {
  const origin = { kind: 'peer' as const, source_session_id: 'ses_a', source_label: 'Proyecto A', hop: 1, message_id: 'msg_1' }
  it('keeps the origin of a peer-started turn and exposes it to the chat stream', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', { turn_id: 't1', session_id: 'ses_b', message: '¿qué cambió?', origin }))
    expect(state.timelines.t1.origin).toMatchObject({ kind: 'peer', source_session_id: 'ses_a' })
    state = turnTimelineReducer(state, event('turn.completed', { turn_id: 't1', session_id: 'ses_b' }))
    expect(state.timelines.t1.origin?.kind).toBe('peer')
    const rows = buildChatStream([], state.timelines, 'ses_b')
    expect(rows).toHaveLength(1)
    expect(rows[0].kind === 'timeline' && rows[0].timeline.origin?.source_label).toBe('Proyecto A')
  })
  it('restores the origin from a persisted timeline turn and ignores malformed values', () => {
    const state = turnTimelineReducer(createInitialTimelineState(), {
      type: 'timeline/loaded',
      sessionId: 'ses_b',
      turns: [
        { turn_id: 't1', session_id: 'ses_b', turn_index: 1, status: 'completed', started_at: '2026-09-15T10:00:00Z', completed_at: '2026-09-15T10:00:05Z', user_message: 'hola', items: [], final_response: 'ok', origin },
        { turn_id: 't2', session_id: 'ses_b', turn_index: 2, status: 'completed', started_at: '2026-09-15T10:01:00Z', completed_at: null, user_message: 'propio', items: [], final_response: '', origin: { kind: 'bogus' } as never },
      ],
    })
    expect(state.timelines.t1.origin?.kind).toBe('peer')
    expect(state.timelines.t2.origin).toBeUndefined()
  })
})

it('a stored page says its ids once per turn; each row gets them back (#91)', () => {
  const state = turnTimelineReducer(createInitialTimelineState(), { type: 'timeline/loaded', sessionId: 's9', turns: [{
    turn_id: 't9', session_id: 's9', turn_index: 0, status: 'completed', started_at: '2026-10-17T10:00:00Z', completed_at: '2026-10-17T10:01:00Z',
    user_message: 'Hola', final_response: '',
    items: [{ event: 'governor.compact', activity_seq: 1, compaction_id: 'k1', status: 'completed', occurred_at: '2026-10-17T10:00:30Z' }],
  }] })
  const row = state.timelines.t9.items.find((item) => item.type === 'context') as { sessionId?: string } | undefined
  expect(row?.sessionId).toBe('s9')
})


describe('long tool calls being written (F26, plan 0.4.0 v2)', () => {
  it('says what the model is writing and how much, then goes back to normal', async () => {
    const { liveActionLabel } = await import('./ActivityHeader')
    const t = (key: string, vars?: Record<string, string | number>) => `${key}:${JSON.stringify(vars ?? {})}`
    const ids = { turn_id: 't1', session_id: 's1' }
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('model.started', { ...ids, model_call_id: 'm1', activity_seq: 1 }))
    state = turnTimelineReducer(state, event('model.tool_input', { ...ids, model_call_id: 'm1', activity_seq: 1, tool: 'fs.write', chars: 12_400, path: String.raw`C:\proj\calc\parser.py` }))
    expect(liveActionLabel(state.timelines.t1, t as never)).toBe('activity.live.writingInput:{"target":"calc/parser.py","size":"12 KB"}')
    state = turnTimelineReducer(state, event('model.tool_input', { ...ids, model_call_id: 'm1', activity_seq: 1, tool: 'shell.exec', chars: 3000 }))
    expect(liveActionLabel(state.timelines.t1, t as never)).toBe('activity.live.writingInput:{"target":"shell.exec","size":"3 KB"}')
  })
})

describe('the seq a result is read up to (E5)', () => {
  it('comes from the live end event and from the history', () => {
    const ids = { turn_id: 't1', session_id: 's1' }
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('turn.completed', { ...ids, content: 'listo', seq: 14 }))
    expect(state.timelines.t1.terminalSeq).toBe(14)
    const row = { turn_id: 't2', session_id: 's1', turn_index: 1, status: 'completed', started_at: new Date(NOW).toISOString(), completed_at: new Date(NOW + 1).toISOString(), user_message: 'x', items: [], final_response: 'y', terminal_seq: 21 }
    state = turnTimelineReducer(state, { type: 'timeline/loaded', sessionId: 's1', turns: [row, { ...row, turn_id: 't1', terminal_seq: 14 }] })
    expect(state.timelines.t2.terminalSeq).toBe(21)
    expect(state.timelines.t1.terminalSeq).toBe(14)
  })
})

describe('a model thinking for a long time (audit 2026-11 C4)', () => {
  it('shows its last line, or how much it has thought, until it answers', async () => {
    const { liveActionLabel } = await import('./ActivityHeader')
    const t = (key: string, vars?: Record<string, string | number>) => `${key}:${JSON.stringify(vars ?? {})}`
    const ids = { turn_id: 't1', session_id: 's1' }
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('model.started', { ...ids, model_call_id: 'm1', activity_seq: 1 }))
    state = turnTimelineReducer(state, event('model.reasoning', { ...ids, model_call_id: 'm1', activity_seq: 1, chars: 3100 }))
    expect(liveActionLabel(state.timelines.t1, t as never)).toBe('activity.live.reasoning:{"size":"3 KB"}')
    state = turnTimelineReducer(state, event('model.reasoning', { ...ids, model_call_id: 'm1', activity_seq: 1, chars: 3400, tail: 'The parser fails on empty input.' }))
    expect(liveActionLabel(state.timelines.t1, t as never)).toBe('activity.live.reasoningTail:{"tail":"The parser fails on empty input."}')
    const long = 'x'.repeat(200)
    state = turnTimelineReducer(state, event('model.reasoning', { ...ids, model_call_id: 'm1', activity_seq: 1, chars: 3600, tail: long }))
    expect(liveActionLabel(state.timelines.t1, t as never)).toBe(`activity.live.reasoningTail:{"tail":"…${'x'.repeat(89)}"}`)
    state = turnTimelineReducer(state, event('model.content.delta', { ...ids, model_call_id: 'm1', activity_seq: 1, delta: 'Done.' }))
    expect(liveActionLabel(state.timelines.t1, t as never)).toBe('activity.live.responding:{}')
  })
})
