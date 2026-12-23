import { describe, expect, it } from 'vitest'
import { translate, type I18nKey } from '../../i18n'
import type { ChildSession } from '../../services/engine'
import type { Checklist } from '../../types/protocol.generated'
import type { TimelineItem, TurnTimeline } from '../activity/types'
import type { PaneStatus } from '../engine/sessionSelectors'
import { paneDigest } from './paneDigest'

const t = (key: I18nKey, vars?: Record<string, string | number>) => translate('es', key, vars)
const answer = (text: string): TimelineItem => ({ id: 'm', type: 'model', activitySeq: 9, occurredAt: 2, modelCallId: 'm', status: 'completed', content: text, outputKind: 'final' } as TimelineItem)
const turn = (turnId: string, status: TurnTimeline['status'], items: TimelineItem[] = [], extra: Partial<TurnTimeline> = {}): TurnTimeline => ({
  turnId, sessionId: 's1', status, startedAt: Number(turnId.slice(1)) * 1_000, userMessage: '', items, ...extra,
})
const status = (kind: PaneStatus['kind'], turnId: string | null, extra: Partial<PaneStatus> = {}): PaneStatus => ({
  kind, sessionId: 's1', turnId, latestTerminalTurnId: null, latestOutcome: null, unread: false, unreadResultCount: 0,
  pendingApprovals: 0, pendingQuestions: 0, queued: 0, availability: 'ready', ...extra,
})
const list = (turnId: string | null, state: Checklist['state'], statuses: string[] = ['completed', 'in_progress', 'pending']): Checklist => ({
  session_id: 's1', turn_id: turnId, revision: 1, state, explanation: '', updated_at: '',
  counts: { total: statuses.length, completed: 0, in_progress: 0, pending: 0, blocked: 0 },
  items: statuses.map((value, index) => ({ id: `i${index}`, content: `Paso ${index + 1}`, status: value })),
} as unknown as Checklist)
const digest = (value: PaneStatus, turns: TurnTimeline[], extra: { checklist?: Checklist; children?: ChildSession[] } = {}) =>
  paneDigest({ status: value, timelines: Object.fromEntries(turns.map((item) => [item.turnId, item])), checklist: extra.checklist ?? null, children: extra.children ?? [], now: 60_000, t })

const before = turn('t1', 'completed', [answer('Migré los pagos.')], { completedAt: 1_500, usage: { input_tokens: 1, output_tokens: 900 } as TurnTimeline['usage'] })

describe('what a folded pane says is of the turn its state speaks of', () => {
  it('its own answer is its result; one of another turn is said to be of before', () => {
    expect(digest(status('done', 't1'), [before])).toMatchObject({ answer: 'Migré los pagos.', previous: null, cause: null })
    // Finished without an answer of its own.
    expect(digest(status('done', 't2'), [before, turn('t2', 'completed')])).toMatchObject({ answer: null, previous: 'Migré los pagos.' })
    expect(digest(status('cancelled', 't2'), [before, turn('t2', 'cancelled')])).toMatchObject({ answer: null, previous: 'Migré los pagos.', cause: null })
    expect(digest(status('working', 't2'), [before, turn('t2', 'running')])).toMatchObject({ live: true, answer: null, previous: 'Migré los pagos.' })
    // One paused at a question has said nothing final yet.
    expect(digest(status('needs_you', 't2'), [before, turn('t2', 'approval')])).toMatchObject({ answer: null, previous: 'Migré los pagos.' })
  })

  it('why it failed or stopped, in one sentence and without sending anybody to look below', () => {
    const failed = turn('t2', 'failed', [], { error: 'HTTP 400', errorCode: 'MODEL_ERROR', errorDetails: { provider_error_code: 'VISION_UNSUPPORTED', provider_alias: 'local', model: 'main' } })
    expect(digest(status('failed', 't2'), [before, failed]).cause).toBe('local rechazó la solicitud para main.')
    expect(digest(status('failed', 't2'), [turn('t2', 'failed', [], { error: 'boom' })]).cause).toBe('boom')
    const stopReason = { code: 'user_budget', message: 'Se llegó al límite.' }
    expect(digest(status('stopped', 't2', { stopReason }), [turn('t2', 'stopped', [], { stopReason })]).cause).toBeTruthy()
  })

  it('tokens and time are of that turn, and its clock stops when its Rinari does not answer', () => {
    expect(digest(status('done', 't1'), [before])).toMatchObject({ tokens: 900, elapsedMs: 500 })
    expect(digest(status('working', 't2'), [before, turn('t2', 'running')])).toMatchObject({ tokens: null, elapsedMs: 58_000 })
    expect(digest(status('unconfirmed', 't2', { availability: 'disconnected' }), [before, turn('t2', 'running')])).toMatchObject({ live: false, action: null, elapsedMs: null })
  })

  it('a list of steps is of the turn that runs; an earlier one only stays while it is half done', () => {
    const working = [before, turn('t2', 'running')]
    expect(digest(status('working', 't2'), working, { checklist: list('t2', 'active') }).steps).toMatchObject({ done: 1, total: 3, current: 'Paso 2' })
    expect(digest(status('working', 't2'), working, { checklist: list(null, 'active') }).steps).toMatchObject({ total: 3 })
    expect(digest(status('working', 't2'), working, { checklist: list('t1', 'completed', ['completed']) }).steps).toBeNull()
    expect(digest(status('working', 't2'), working, { checklist: list('t1', 'open') }).steps).toBeNull()

    const ended = [before, turn('t2', 'completed', [answer('Ok.')])]
    expect(digest(status('done', 't2'), ended, { checklist: list('t2', 'completed', ['completed']) }).steps).toMatchObject({ done: 1, total: 1 })
    expect(digest(status('done', 't2'), ended, { checklist: list('t1', 'interrupted') }).steps).toMatchObject({ done: 1, total: 3 })
    expect(digest(status('done', 't2'), ended, { checklist: list('t1', 'completed', ['completed']) }).steps).toBeNull()
  })

  it('a child that waits for something is not finished', () => {
    const child = (state: ChildSession['state'], extra: Partial<ChildSession> = {}) => ({ child_session_id: `c_${state}`, state, ...extra }) as ChildSession
    const ended = [before]
    expect(digest(status('done', 't1'), ended, { children: [child('completed'), child('waiting')] }).children).toEqual({ done: 1, total: 2 })
    expect(digest(status('done', 't1'), ended, { children: [child('completed'), child('failed'), child('working')] }).children).toEqual({ done: 2, total: 3 })
    // One that ended and was given more work.
    expect(digest(status('done', 't1'), ended, { children: [child('completed', { busy: true })] }).children).toEqual({ done: 0, total: 1 })
    expect(digest(status('done', 't1'), ended, { children: [child('completed'), child('cancelled')] }).children).toBeNull()
  })

  it('a command that checks something says it runs, never that it passed', () => {
    const running = (args: Record<string, unknown>) => turn('t2', 'running', [
      { id: 'tool:a', type: 'tool', activitySeq: 1, occurredAt: 1, toolCallId: 'a', tool: 'shell.exec', status: 'running', arguments: JSON.stringify(args) } as TimelineItem,
    ])
    const action = (args: Record<string, unknown>) => digest(status('working', 't2'), [running(args)]).action
    expect(action({ command: 'npm test', verifies: 'test' })).toBe('Pruebas en curso…')
    expect(action({ command: 'npm run lint', verifies: 'lint' })).toBe('Verificando…')
    // One that does not say what it is for is a command like any other, whatever it is called.
    expect(action({ command: 'npm test' })).not.toBe('Pruebas en curso…')
  })
})
