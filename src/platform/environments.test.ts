import { afterEach, describe, expect, it } from 'vitest'

import { forgetEngine, livesHere, rememberEventEngine, rememberSessionEngine, resetEnvironmentsForTests } from './environments'

afterEach(() => resetEnvironmentsForTests())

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

  it('olvidado el servidor, sus conversaciones dejan de contar como suyas', () => {
    rememberSessionEngine('ses-listed', 'srv-1')
    forgetEngine('srv-1')
    expect(livesHere('ses-listed')).toBe(true)
  })
})
