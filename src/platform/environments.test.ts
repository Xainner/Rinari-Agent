import { afterEach, describe, expect, it } from 'vitest'

import { engineForCall, engineOfSession, forgetEngine, livesHere, rememberEventEngine, rememberSessionEngine, resetEnvironmentsForTests, setContextEngine } from './environments'

afterEach(() => resetEnvironmentsForTests())

describe('engineForCall', () => {
  it('a file that a conversation keeps is asked for where that conversation lives', () => {
    rememberSessionEngine('ses-far', 'srv-1')
    expect(engineForCall({ uri: 'artifact://ses-far/attachments/foto.png', max_bytes: null })).toBe('srv-1')
    // Of one that nobody knows, or that is no file of a conversation: the environment in use.
    setContextEngine('srv-2')
    expect(engineForCall({ uri: 'artifact://ses-unknown/attachments/foto.png' })).toBe('srv-2')
    expect(engineForCall({ uri: 'https://example.com/ses-far/foto.png' })).toBe('srv-2')
    expect(engineForCall({ uri: 'artifact://ses-far/attachments/foto.png' }, 'srv-3')).toBe('srv-3')
  })
})

describe('livesHere', () => {
  it('una conversación de este equipo, o de ningún entorno conocido, es de aquí', () => {
    rememberSessionEngine('ses-here', 'local')
    expect(livesHere('ses-here')).toBe(true)
    expect(livesHere('ses-unknown')).toBe(true)
    expect(livesHere(null)).toBe(true)
  })

  it('una conversación de un servidor no es de aquí, la sepa por su lista o por un evento', () => {
    rememberSessionEngine('ses-listed', 'srv-1')
    rememberEventEngine({ engine: 'srv-2', payload: { session_id: 'ses-born' } })
    expect(livesHere('ses-listed')).toBe(false)
    expect(livesHere('ses-born')).toBe(false)
  })

  it('an event that lists conversations says where each one lives', () => {
    rememberSessionEngine('ses-listed', 'srv-1')
    rememberEventEngine({ engine: 'srv-2', payload: { items: [{ session_id: 'ses-far', read_seq: 0, result_seq: 4 }, { session_id: 'ses-listed' }, null, 'x'] } })
    expect(engineOfSession('ses-far')).toBe('srv-2')
    // What a list already said does not change.
    expect(engineOfSession('ses-listed')).toBe('srv-1')
  })

  it('olvidado el servidor, sus conversaciones dejan de contar como suyas', () => {
    rememberSessionEngine('ses-listed', 'srv-1')
    forgetEngine('srv-1')
    expect(livesHere('ses-listed')).toBe(true)
  })
})
