import { describe, expect, it } from 'vitest'
import { describeAttention, indicatorTexts, pendingBySession, signalOf, summarizeAttention, type SessionPending } from './attentionIndicators'
import { emptySessionAttention, type SessionAttention } from '../../stores/boardAttention'

const session = (patch: Partial<SessionPending>): SessionPending => ({ sessionId: 's', needsYou: false, unread: [], working: false, ...patch })

describe('summarizeAttention', () => {
  it('counts chats, not results, and working does not add to the number', () => {
    expect(summarizeAttention([])).toEqual({ count: 0, category: 'none', working: 0, pending: [] })
    expect(summarizeAttention([session({ unread: ['completed', 'completed', 'completed'] })]).count).toBe(1)
    expect(summarizeAttention([
      session({ sessionId: 'a', unread: ['completed'], needsYou: true }),
      session({ sessionId: 'b', working: true }),
    ])).toEqual({ count: 1, category: 'needs_you', working: 1, pending: ['a'] })
  })

  it('an unread failure is not hidden by a later success', () => {
    expect(summarizeAttention([session({ unread: ['failed', 'completed'] })]).category).toBe('failed')
    expect(summarizeAttention([session({ sessionId: 'a', unread: ['completed'] }), session({ sessionId: 'b', unread: ['failed'] })]).category).toBe('failed')
  })

  it('a question or a permission wins; stopped results are "other"', () => {
    expect(summarizeAttention([session({ sessionId: 'a', unread: ['failed'] }), session({ sessionId: 'b', needsYou: true })]).category).toBe('needs_you')
    expect(summarizeAttention([session({ unread: ['stopped'] })]).category).toBe('other')
  })
})

describe('pendingBySession', () => {
  it('reads every unread receipt, approvals per session and active turns', () => {
    const receipts: SessionAttention = {
      ...emptySessionAttention(),
      initialized: true,
      turns: {
        t1: { turnId: 't1', state: 'unread', outcome: 'failed' },
        t2: { turnId: 't2', state: 'seen', outcome: 'completed' },
        t0: { turnId: 't0', state: 'baseline', outcome: 'completed' },
      },
    }
    const rows = pendingBySession(
      {
        timelines: { x: { sessionId: 'b', status: 'running' } } as never,
        approvals: [{ session_id: 'c', approval_id: 'ap', status: 'pending' }, { session_id: 'd', approval_id: 'ap2', status: 'resolving' }] as never,
      },
      { a: receipts },
      (id) => (id === 'b' ? 1 : 0),
    )
    const byId = Object.fromEntries(rows.map((row) => [row.sessionId, row]))
    expect(byId.a.unread).toEqual(['failed'])
    expect(byId.b).toMatchObject({ working: true, needsYou: true })
    expect(byId.c.needsYou).toBe(true)
    expect(byId.d).toBeUndefined()
  })

  it('a question is enough: of the conversations that are followed, the ones that ask something wait for you', () => {
    const rows = pendingBySession({ timelines: {}, approvals: [] }, {}, (id) => (id === 'asks' ? 1 : 0), {}, {}, ['asks', 'quiet'])
    expect(rows).toEqual([{ sessionId: 'asks', needsYou: true, unread: [], working: false }])
  })
})

describe('a result that ended out of this window\'s sight', () => {
  const runtime = { timelines: {}, approvals: [] }
  const marks = { far: { readSeq: 4, resultSeq: 9, unread: true } }
  const unreadOf = (attention: Record<string, SessionAttention>, outcomes = {}) =>
    pendingBySession(runtime, attention, () => 0, marks, outcomes).find((row) => row.sessionId === 'far')!.unread
  const receipts = (turns: SessionAttention['turns']): Record<string, SessionAttention> => ({ far: { ...emptySessionAttention(), initialized: true, turns } })

  it('is unread and nothing else until somebody knows how it ended', () => {
    const rows = pendingBySession(runtime, {}, () => 0, marks)
    expect(rows[0].unread).toEqual(['unknown'])
    expect(signalOf(rows[0])).toBe('unread')
    expect(summarizeAttention(rows)).toMatchObject({ count: 1, category: 'other' })
    // What was learnt about an older result does not speak for this one.
    expect(unreadOf({}, { far: { seq: 4, outcome: 'failed' } })).toEqual(['unknown'])
  })

  it('counts as failed when it failed, also behind a finished one nobody read', () => {
    const outcomes = { far: { seq: 9, outcome: 'failed' as const } }
    expect(unreadOf({}, outcomes)).toEqual(['failed'])
    const rows = pendingBySession(runtime, receipts({ t1: { turnId: 't1', state: 'unread', outcome: 'completed', seq: 6 } }), () => 0, marks, outcomes)
    expect(rows[0].unread).toEqual(['completed', 'failed'])
    expect(signalOf(rows[0])).toBe('failed')
    expect(summarizeAttention(rows).category).toBe('failed')
  })

  it('its receipt says how it ended, also one this window had already seen', () => {
    expect(unreadOf(receipts({ t1: { turnId: 't1', state: 'seen', outcome: 'failed', seq: 9 } }))).toEqual(['failed'])
    expect(unreadOf(receipts({ t1: { turnId: 't1', state: 'unread', outcome: 'completed', seq: 9 } }))).toEqual(['completed'])
  })
})

describe('indicatorTexts', () => {
  it('says how many and why, in the app language', () => {
    expect(indicatorTexts({ count: 1, category: 'needs_you', working: 2 }, 'es')).toEqual({
      tooltip: 'Rinari Agent · 1 chat pendiente · 2 trabajando',
      description: '1 chat pendiente. Uno necesita tu respuesta o permiso',
    })
    expect(indicatorTexts({ count: 3, category: 'done', working: 0 }, 'en').tooltip).toBe('Rinari Agent · 3 chats pending')
    expect(indicatorTexts({ count: 0, category: 'none', working: 0 }, 'es')).toEqual({ tooltip: 'Rinari Agent', description: '' })
  })
})

describe('#84 naming what is pending', () => {
  it('the tray text says which conversations, and stays under the Windows limit', () => {
    const summary = summarizeAttention([session({ sessionId: 'a', unread: ['completed'] }), session({ sessionId: 'b', needsYou: true })])
    const titles: Record<string, string> = { a: 'Logo nuevo', b: 'Migrar la base' }
    expect(indicatorTexts(summary, 'es', (id) => titles[id] ?? null).tooltip).toContain('Logo nuevo, Migrar la base')
    const long = indicatorTexts(summary, 'es', () => 'x'.repeat(200)).tooltip
    expect(long.length).toBeLessThanOrEqual(120)
  })

  it('the diagnostic line has ids and states, never content', () => {
    const line = describeAttention([
      session({ sessionId: 'ses_1', unread: ['completed', 'failed'] }),
      session({ sessionId: 'ses_2', needsYou: true }),
      session({ sessionId: 'ses_3' }),
    ])
    expect(line).toBe('[rinari] attention 2: ses_1 unread(completed,failed); ses_2 needs_you')
  })
})
