// «Usar este equipo desde fuera»: el reparto por ventana de los eventos de esta PC (D2).
import { describe, expect, it } from 'vitest'

import { HostDispatch, SessionSummaries, toSessions, toVia } from './hostDispatch'

function setup() {
  const sent: Array<Record<string, unknown>> = []
  const timers: Array<() => void> = []
  const dispatch = new HostDispatch((frame) => sent.push(frame), {
    setTimer: (callback) => {
      timers.push(callback)
      return timers.length
    },
    clearTimer: () => undefined,
  })
  return { sent, timers, dispatch }
}

const ev = (event: string, payload: Record<string, unknown> = {}) => ({ type: 'event', event, payload })

describe('HostDispatch', () => {
  it('sends nothing while no window is open', () => {
    const { sent, dispatch } = setup()
    dispatch.event(ev('turn.started', { session_id: 's1' }))
    dispatch.event(ev('catalog.changed'))
    expect(sent).toEqual([])
  })

  it('sends events that are not of a conversation to every window', () => {
    const { sent, dispatch } = setup()
    dispatch.open('w1', { window: 'desktop' }, new Set(['s1']))
    dispatch.event(ev('catalog.changed'))
    expect(sent).toEqual([{ type: 'event', frame: ev('catalog.changed') }])
  })

  it('sends each event once, with the windows that watch it, and a summary to the rest only when it changes', () => {
    const { sent, dispatch } = setup()
    dispatch.open('all', { window: 'desktop' }, null)
    dispatch.open('a', { window: 'mobile' }, new Set(['s1']))
    dispatch.open('b', { window: 'web' }, new Set(['s2']))

    dispatch.event(ev('turn.started', { session_id: 's1', turn_id: 't1' }))
    expect(sent).toEqual([
      { type: 'event', to: ['all', 'a'], frame: ev('turn.started', { session_id: 's1', turn_id: 't1' }) },
      {
        type: 'event',
        to: ['b'],
        frame: ev('session.summary', { session_id: 's1', running: true, waiting: { approvals: 0, questions: 0 }, unread: false }),
      },
    ])
    sent.length = 0

    // Lo que no cambia el resumen no le llega a «b».
    dispatch.event(ev('tool.started', { session_id: 's1', turn_id: 't1' }))
    expect(sent).toEqual([{ type: 'event', to: ['all', 'a'], frame: ev('tool.started', { session_id: 's1', turn_id: 't1' }) }])
    sent.length = 0

    dispatch.event(ev('approval.requested', { session_id: 's1', approval_id: 'ap1' }))
    dispatch.event(ev('turn.completed', { session_id: 's1', turn_id: 't1' }))
    const summaries = sent.filter((frame) => (frame.frame as { event: string }).event === 'session.summary')
    expect(summaries.map((frame) => (frame.frame as { payload: unknown }).payload)).toEqual([
      { session_id: 's1', running: true, waiting: { approvals: 1, questions: 0 }, unread: false },
      { session_id: 's1', running: false, waiting: { approvals: 0, questions: 0 }, unread: false },
    ])
    expect(summaries.every((frame) => JSON.stringify(frame.to) === '["b"]')).toBe(true)
  })

  it('tells a window the summary of what it stops watching, even if it did not change', () => {
    const { sent, dispatch } = setup()
    dispatch.open('a', { window: 'mobile' }, new Set(['s1']))
    dispatch.event(ev('turn.started', { session_id: 's1' }))
    sent.length = 0
    dispatch.update('a', new Set(['s2']))
    dispatch.event(ev('tool.started', { session_id: 's1' }))
    expect(sent).toEqual([
      { type: 'event', to: ['a'], frame: ev('session.summary', { session_id: 's1', running: true, waiting: { approvals: 0, questions: 0 }, unread: false }) },
    ])
  })

  it('groups the text being written and sends it in order before anything else', () => {
    const { sent, timers, dispatch } = setup()
    dispatch.open('a', { window: 'mobile' }, null)
    const delta = (text: string) => ev('model.content.delta', { session_id: 's1', turn_id: 't1', model_call_id: 'm1', delta: text })
    dispatch.event(delta('Ho'))
    dispatch.event(delta('la '))
    dispatch.event(delta('mundo'))
    expect(sent).toEqual([])
    expect(timers).toHaveLength(1)
    timers[0]()
    expect(sent).toEqual([{ type: 'event', to: ['a'], frame: delta('Hola mundo') }])
    sent.length = 0

    dispatch.event(delta('A'))
    dispatch.event(ev('model.content.completed', { session_id: 's1', turn_id: 't1', content: 'A' }))
    expect(sent.map((frame) => (frame.frame as { event: string }).event)).toEqual(['model.content.delta', 'model.content.completed'])
  })

  it('does not merge text of different model calls', () => {
    const { sent, dispatch } = setup()
    dispatch.open('a', { window: 'mobile' }, null)
    dispatch.event(ev('model.content.delta', { session_id: 's1', turn_id: 't1', model_call_id: 'm1', delta: 'uno' }))
    dispatch.event(ev('model.content.delta', { session_id: 's1', turn_id: 't1', model_call_id: 'm2', delta: 'dos' }))
    dispatch.flush()
    expect(sent.map((frame) => (frame.frame as { payload: { delta: string } }).payload.delta)).toEqual(['uno', 'dos'])
  })

  it('sends a delivery to the owner to the server chats window, whatever it watches', () => {
    const { sent, dispatch } = setup()
    dispatch.open('bridge', { window: 'channels' }, new Set(['s-chat']))
    dispatch.open('phone', { window: 'mobile' }, new Set(['s-other']))
    const owner = ev('channel.requested', { session_id: 's-app', binding_id: 'owner', request_id: 'r1' })
    dispatch.event(owner)
    expect(sent[0]).toEqual({ type: 'event', to: ['bridge'], frame: owner })
    // An errand to another environment too: the server routes it (E6a).
    sent.length = 0
    const errand = ev('channel.requested', { session_id: 's-app', binding_id: 'environment', request_id: 'r3' })
    dispatch.event(errand)
    expect(sent[0]).toEqual({ type: 'event', to: ['bridge'], frame: errand })
    // A chat's own call of another conversation is not the bridge's.
    sent.length = 0
    const chat = ev('channel.requested', { session_id: 's-app', binding_id: 'telegram:1', request_id: 'r2' })
    dispatch.event(chat)
    expect(sent.every((frame) => frame.frame !== chat)).toBe(true)
  })

  it('forgets every window when the connection resets', () => {
    const { dispatch } = setup()
    dispatch.open('a', { window: 'mobile' }, null)
    dispatch.reset()
    expect(dispatch.windows()).toEqual([])
  })
})

describe('parsing what the Gateway sends', () => {
  it('reads the origin and the sessions of a window', () => {
    expect(toVia({ window: 'telegram', device: 'dev_1', label: 'Portátil' })).toEqual({ window: 'telegram', device: 'dev_1', label: 'Portátil' })
    expect(toVia(null)).toEqual({ window: 'desktop' })
    expect(toSessions(null)).toBeNull()
    expect([...(toSessions(['s1', 3, '', 's2']) ?? [])]).toEqual(['s1', 's2'])
  })

  it('counts questions as waiting, by the request_id the Engine gives them, until answered', () => {
    const summaries = new SessionSummaries()
    const waiting = (frame: ReturnType<typeof ev>) => (summaries.apply(frame)?.payload as { waiting: { questions: number } }).waiting.questions
    expect(summaries.apply(ev('question.requested', { session_id: 's1', request_id: 'question_1', status: 'pending' }))?.payload).toEqual({
      session_id: 's1',
      running: false,
      waiting: { approvals: 0, questions: 1 },
      unread: false,
    })
    expect(waiting(ev('question.requested', { session_id: 's1', request_id: 'question_2', status: 'pending' }))).toBe(2)
    expect(waiting(ev('question.resolved', { session_id: 's1', request_id: 'question_1', status: 'answered' }))).toBe(1)
    expect(waiting(ev('question.expired', { session_id: 's1', request_id: 'question_2', status: 'expired' }))).toBe(0)
    // A question does not outlive its turn.
    summaries.apply(ev('question.requested', { session_id: 's1', request_id: 'question_3', status: 'pending' }))
    expect(waiting(ev('turn.cancelled', { session_id: 's1' }))).toBe(0)
    expect(summaries.apply(ev('catalog.changed'))).toBeNull()
  })

  it('sends the read marks to every window and carries unread in the next summary (E5)', () => {
    const { sent, dispatch } = setup()
    dispatch.open('a', { window: 'mobile' }, new Set(['s1']))
    const marks = ev('session.unread.changed', { items: [{ session_id: 's2', read_seq: 0, result_seq: 9, unread: true }] })
    dispatch.event(marks)
    // No session at the top: every window gets it as it is.
    expect(sent).toEqual([{ type: 'event', frame: marks }])
    sent.length = 0
    dispatch.event(ev('turn.started', { session_id: 's2', turn_id: 't2' }))
    expect(sent).toEqual([
      { type: 'event', to: ['a'], frame: ev('session.summary', { session_id: 's2', running: true, waiting: { approvals: 0, questions: 0 }, unread: true }) },
    ])
  })
})
