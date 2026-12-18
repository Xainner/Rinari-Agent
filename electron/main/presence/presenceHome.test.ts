import { describe, expect, it } from 'vitest'

import { findPresenceHome, presenceOf, type PresenceSource } from './presenceHome'

const on = (sessionId: string, inboxes: unknown[] = []) => ({
  presence: { enabled: true, session: { id: sessionId }, messages: { inboxes } },
})
const off = { presence: { enabled: false, session: null } }

const source = (engine: string, answer: unknown): PresenceSource => ({ engine, get: async () => answer })

describe('presenceOf', () => {
  it('keeps only her page inboxes that are on', () => {
    const home = presenceOf(
      'local',
      on('ses_here', [
        { id: 'inb_chat', kind: 'browser', enabled: true, name: 'Chat', url: 'https://chat.example.com/' },
        { id: 'inb_off', kind: 'browser', enabled: false, name: 'Off', url: 'https://off.example.com/' },
        { id: 'inb_tool', kind: 'connector', enabled: true, name: 'Mail', server: 'mail', tool: 'list' },
        { kind: 'browser', enabled: true, url: 'https://no-id.example.com/' },
      ]),
    )
    expect(home).toEqual({
      engine: 'local',
      sessionId: 'ses_here',
      inboxes: [{ id: 'inb_chat', name: 'Chat', url: 'https://chat.example.com/' }],
    })
  })

  it('off, or with no conversation, she does not live there', () => {
    expect(presenceOf('local', off)).toBeNull()
    expect(presenceOf('local', { presence: { enabled: true, session: null } })).toBeNull()
    expect(presenceOf('local', null)).toBeNull()
  })
})

describe('findPresenceHome', () => {
  it('on this computer', async () => {
    const home = await findPresenceHome([source('local', on('ses_here')), source('srv-1', off)], 'local')
    expect(home).toMatchObject({ engine: 'local', sessionId: 'ses_here' })
  })

  it('on a server', async () => {
    const home = await findPresenceHome([source('local', off), source('srv-1', on('ses_server'))], 'local')
    expect(home).toMatchObject({ engine: 'srv-1', sessionId: 'ses_server' })
  })

  it('on in two places (a moment while she moves): the server wins, as in the app', async () => {
    const home = await findPresenceHome([source('local', on('ses_here')), source('srv-1', on('ses_server'))], 'local')
    expect(home).toMatchObject({ engine: 'srv-1', sessionId: 'ses_server' })
  })

  it('an Engine that does not answer does not count', async () => {
    const silent: PresenceSource = { engine: 'srv-1', get: async () => Promise.reject(new Error('timeout')) }
    expect(await findPresenceHome([source('local', off), silent], 'local')).toBeNull()
    expect(await findPresenceHome([source('local', on('ses_here')), silent], 'local')).toMatchObject({ engine: 'local' })
  })
})
