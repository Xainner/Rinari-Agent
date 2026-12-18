// «Conectar a mi servidor»: lo que main acepta del renderer.
import { describe, expect, it } from 'vitest'

import { ValidationError } from '../../shared/validation'
import { assertEngineId, assertPairRequest, assertSecretCopy, assertSignInRelay } from './register'

describe('assertEngineId', () => {
  it('accepts this computer and paired server ids', () => {
    expect(assertEngineId('local')).toBe('local')
    expect(assertEngineId('3f2b8c1e-9d4a-4b6f-8e2d-1a2b3c4d5e6f')).toBe('3f2b8c1e-9d4a-4b6f-8e2d-1a2b3c4d5e6f')
  })

  it('rejects anything else', () => {
    for (const value of [undefined, null, 1, '', 'LOCAL', '../engines.json', 'x'.repeat(36), { id: 'local' }]) {
      expect(() => assertEngineId(value), String(value)).toThrow(ValidationError)
    }
  })
})

describe('assertPairRequest', () => {
  it('keeps only the known text fields', () => {
    expect(assertPairRequest({ link: 'rinari://pair?url=x&code=y' })).toEqual({ link: 'rinari://pair?url=x&code=y' })
    expect(assertPairRequest({ server: 'https://a', code: 'ABCD', name: 'Saturno', link: null })).toEqual({
      server: 'https://a',
      code: 'ABCD',
      name: 'Saturno',
    })
  })

  it('rejects unknown fields, other types and huge values', () => {
    expect(() => assertPairRequest(null)).toThrow(ValidationError)
    expect(() => assertPairRequest(['link'])).toThrow(ValidationError)
    expect(() => assertPairRequest({ token: 'x' })).toThrow(/unknown pair field/)
    expect(() => assertPairRequest({ code: 1234 })).toThrow(ValidationError)
    expect(() => assertPairRequest({ link: 'x'.repeat(2049) })).toThrow(ValidationError)
  })
})

const SRV = '3f2b8c1e-9d4a-4b6f-8e2d-1a2b3c4d5e6f'

describe('assertSecretCopy', () => {
  it('keeps from, to, kind and key: the public key is never the window\'s (D30)', () => {
    const request = assertSecretCopy({ from: 'local', to: SRV, kind: 'provider', key: 'acct:openai', public_key: 'x25519:forged', to_key: 'x' })
    expect(request).toEqual({ from: 'local', to: SRV, kind: 'provider', key: 'acct:openai' })
  })

  it('rejects the same environment, other kinds and odd keys', () => {
    expect(() => assertSecretCopy({ from: SRV, to: SRV, kind: 'provider', key: 'k' })).toThrow(ValidationError)
    expect(() => assertSecretCopy({ from: 'local', to: SRV, kind: 'session', key: 'k' })).toThrow(ValidationError)
    expect(() => assertSecretCopy({ from: 'local', to: SRV, kind: 'provider', key: '' })).toThrow(ValidationError)
    expect(() => assertSecretCopy({ from: 'local', to: SRV, kind: 'provider', key: 'a\u0000b' })).toThrow(ValidationError)
    expect(() => assertSecretCopy({ from: 'local', to: 'elsewhere', kind: 'provider', key: 'k' })).toThrow(ValidationError)
  })
})

describe('assertSignInRelay', () => {
  it('takes another environment and a connector name', () => {
    expect(assertSignInRelay({ engine: SRV, name: 'Google Drive' })).toEqual({ engine: SRV, name: 'Google Drive' })
    expect(assertSignInRelay({ engine: SRV, name: 'chatgpt', kind: 'provider' })).toEqual({ engine: SRV, name: 'chatgpt', kind: 'provider' })
    expect(assertSignInRelay({ engine: SRV, name: 'notion', kind: 'mcp' })).toEqual({ engine: SRV, name: 'notion' })
    expect(() => assertSignInRelay({ engine: SRV, name: 'x', kind: 'secret' })).toThrow()
    expect(() => assertSignInRelay({ engine: 'local', name: 'notion' })).toThrow(ValidationError)
    expect(() => assertSignInRelay({ engine: SRV, name: '  ' })).toThrow(ValidationError)
  })
})
