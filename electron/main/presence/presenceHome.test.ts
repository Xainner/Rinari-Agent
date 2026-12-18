import { describe, expect, it } from 'vitest'

import { findPresenceHome, inboxSignalParams, presenceOf, type PresenceSource } from './presenceHome'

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

describe('inboxSignalParams', () => {
  const PC = { id: 'env_pc', name: 'PC de casa' }

  it('with her here, the page is in her own browser: no computer is named', () => {
    expect(inboxSignalParams({ engine: 'local', sessionId: 'ses_here' }, 'local', PC, 'inb_chat', 2, '(2) Chat', false)).toEqual({
      inbox_id: 'inb_chat',
      count: 2,
      title: '(2) Chat',
    })
  })

  it('with her on a server, it names this computer, as its server lists it', () => {
    expect(inboxSignalParams({ engine: 'srv-1', sessionId: 'ses_server' }, 'local', PC, 'inb_chat', 0, 'Chat', true)).toEqual({
      inbox_id: 'inb_chat',
      count: 0,
      title: 'Chat',
      baseline: true,
      environment: { id: 'env_pc', name: 'PC de casa' },
    })
  })

  it('without this computer\'s identity yet, it says nothing it does not know', () => {
    const params = inboxSignalParams({ engine: 'srv-1', sessionId: 'ses_server' }, 'local', null, 'inb_chat', 1, 'x'.repeat(400), false)
    expect(params).not.toHaveProperty('environment')
    expect((params.title as string).length).toBe(300)
  })
})
