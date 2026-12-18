import { describe, expect, it } from 'vitest'

import { DirectConversations } from './directUse'

/** La conversación de uso directo que el Engine de esta PC abre para Presencia en un servidor. */
const DIRECT = {
  id: 'ses_direct',
  lineage_kind: 'errand',
  brief: { environment_id: 'env_server', environment_name: 'Servidor', session_id: 'ses_on_server', direct: true },
}

describe('DirectConversations', () => {
  it('learns it from the conversation the Engine announces or lists', () => {
    const fromEvent = new DirectConversations()
    fromEvent.learnEvent({ event: 'session.created', payload: { session: DIRECT } })
    expect(fromEvent.sourceOf('ses_direct')).toBe('ses_on_server')
    expect(fromEvent.directOf('ses_on_server')).toBe('ses_direct')

    const fromList = new DirectConversations()
    fromList.learnResult({ sessions: [{ id: 'ses_chat', lineage_kind: null, brief: null }, DIRECT] })
    expect(fromList.sourceOf('ses_direct')).toBe('ses_on_server')
    expect(fromList.sourceOf('ses_chat')).toBeNull()
  })

  it('learns it from the start of a use, which comes before any browser request of that turn', () => {
    const known = new DirectConversations()
    known.learnEvent({
      event: 'turn.started',
      payload: {
        session_id: 'ses_direct',
        turn_id: 'turn_1',
        origin: { kind: 'environment', direct: { run_id: 'direct_1', tool: 'browser.tabs', arguments: {} }, session_id: 'ses_on_server' },
      },
    })
    expect(known.sourceOf('ses_direct')).toBe('ses_on_server')
  })

  it('an errand, or any other conversation, is not a direct use', () => {
    const known = new DirectConversations()
    known.learnSession({ ...DIRECT, id: 'ses_errand', brief: { ...DIRECT.brief, direct: undefined } })
    known.learnEvent({
      event: 'turn.started',
      payload: { session_id: 'ses_errand', origin: { kind: 'environment', session_id: 'ses_on_server' } },
    })
    known.learnEvent({ event: 'turn.started', payload: { session_id: 'ses_chat', origin: { kind: 'user' } } })
    expect(known.sourceOf('ses_errand')).toBeNull()
    expect(known.sourceOf('ses_chat')).toBeNull()
    expect(known.directOf('ses_on_server')).toBeNull()
    expect(known.sourceOf(null)).toBeNull()
  })
})
