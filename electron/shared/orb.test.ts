// El contrato del orbe (idea-orbe.md §3): lo que cruza por IPC se valida en ejecución.
import { describe, expect, it } from 'vitest'

import { MAX_ORB_INLINE_BYTES, assertOrbAction, assertOrbDrag, assertOrbTranscript, assertOrbView, sameOrbView, type OrbView } from './orb'

const VIEW: OrbView = {
  presence: true,
  state: 'working',
  pill: 'Abriendo YouTube…',
  ask: 'ponme Firestarter',
  reply: null,
  busy: true,
  approval: { id: 'a1', title: '¿Hago clic en «Enviar»?', target: 'Outlook', risk: 'high' },
  question: null,
  notice: null,
  lang: 'es',
  calm: false,
  dictation: true,
}

describe('assertOrbView', () => {
  it('accepts the view the renderer publishes', () => {
    // Without a call or wake field (an older renderer), the orb offers no call and shows no dot.
    expect(assertOrbView(VIEW)).toEqual({ ...VIEW, approval: { ...VIEW.approval, chat: null, session_id: null }, pick: null, call: 'off', wake: false })
    expect(assertOrbView({ ...VIEW, call: 'live' }).call).toBe('live')
    expect(() => assertOrbView({ ...VIEW, call: 'ringing' })).toThrow(/call/)
  })

  it('rejects an unknown state, a wrong language or a missing flag', () => {
    expect(() => assertOrbView({ ...VIEW, state: 'dancing' })).toThrow(/state/)
    expect(() => assertOrbView({ ...VIEW, lang: 'fr' })).toThrow(/lang/)
    const { busy: _busy, ...withoutBusy } = VIEW
    expect(() => assertOrbView(withoutBusy)).toThrow(/busy/)
  })

  it('rejects texts past their ceiling and drops what it does not know', () => {
    expect(() => assertOrbView({ ...VIEW, reply: 'x'.repeat(2_001) })).toThrow(/too long/)
    const parsed = assertOrbView({ ...VIEW, extra: 'ignored' })
    expect('extra' in parsed).toBe(false)
  })

  it('carries a chat\'s approval and a question to answer with a tap', () => {
    const approval = { ...VIEW.approval!, chat: 'Login del panel', session_id: 'ses_1' }
    expect(assertOrbView({ ...VIEW, approval }).approval).toEqual(approval)
    const pick = { id: 'q1', session_id: 'ses_1', title: '¿Despliego?', chat: 'Deploy', options: ['Sí', 'No'] }
    expect(assertOrbView({ ...VIEW, pick }).pick).toEqual(pick)
    expect(() => assertOrbView({ ...VIEW, pick: { ...pick, options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] } })).toThrow(/options/)
    expect(() => assertOrbView({ ...VIEW, pick: { ...pick, options: [3] } })).toThrow(/options/)
  })

  it('names the bubble send that did not go, so what was written goes back to its box', () => {
    expect(assertOrbView({ ...VIEW, returned: 'send-1' }).returned).toBe('send-1')
    expect('returned' in assertOrbView(VIEW)).toBe(false)
    expect('returned' in assertOrbView({ ...VIEW, returned: null })).toBe(false)
    expect(() => assertOrbView({ ...VIEW, returned: 'x'.repeat(129) })).toThrow(/returned/)
  })

  it('knows when nothing visible changed', () => {
    expect(sameOrbView(VIEW, { ...VIEW })).toBe(true)
    expect(sameOrbView(VIEW, { ...VIEW, pill: 'Buscando…' })).toBe(false)
    expect(sameOrbView(null, VIEW)).toBe(false)
  })
})

describe('assertOrbAction', () => {
  it('accepts what the owner can do in the orb', () => {
    expect(assertOrbAction({ kind: 'stop' })).toEqual({ kind: 'stop' })
    expect(assertOrbAction({ kind: 'open' })).toEqual({ kind: 'open' })
    expect(assertOrbAction({ kind: 'open', sessionId: 'ses_1' })).toEqual({ kind: 'open', sessionId: 'ses_1' })
    expect(assertOrbAction({ kind: 'answer', id: 'q1', option: 'Sí' })).toEqual({ kind: 'answer', id: 'q1', option: 'Sí' })
    expect(assertOrbAction({ kind: 'seen' })).toEqual({ kind: 'seen' })
    expect(assertOrbAction({ kind: 'call' })).toEqual({ kind: 'call' })
    expect(assertOrbAction({ kind: 'approval', id: 'a1', decision: 'allow_once' })).toEqual({ kind: 'approval', id: 'a1', decision: 'allow_once' })
    expect(assertOrbAction({ kind: 'transcribe', id: 't1', audio: 'UklGRg==' })).toEqual({ kind: 'transcribe', id: 't1', audio: 'UklGRg==' })
    const send = assertOrbAction({ kind: 'send', text: 'hola', files: [{ name: 'a.pdf', path: 'C:/a.pdf', mime: 'application/pdf', size: 10, dataUrl: null }] })
    expect(send).toEqual({ kind: 'send', text: 'hola', files: [{ name: 'a.pdf', path: 'C:/a.pdf', mime: 'application/pdf', size: 10, dataUrl: null }] })
  })

  it('keeps the id of a send, to give it back if it does not go', () => {
    expect(assertOrbAction({ kind: 'send', id: 'send-1', text: 'hola', files: [] })).toEqual({ kind: 'send', id: 'send-1', text: 'hola', files: [] })
    expect(() => assertOrbAction({ kind: 'send', id: 7, text: 'hola', files: [] })).toThrow(/id/)
  })

  it('rejects unknown actions and decisions the bubble does not offer', () => {
    expect(() => assertOrbAction({ kind: 'shell', command: 'calc' })).toThrow(/unknown/)
    expect(() => assertOrbAction({ kind: 'answer', id: 'q1' })).toThrow(/option/)
    expect(() => assertOrbAction({ kind: 'open', sessionId: 7 })).toThrow(/sessionId/)
    expect(() => assertOrbAction({ kind: 'approval', id: 'a1', decision: 'allow_project' })).toThrow(/decision/)
    expect(() => assertOrbAction(null)).toThrow()
  })

  it('needs something to send, a file with a path or its data, and real data URLs', () => {
    expect(() => assertOrbAction({ kind: 'send', text: '   ', files: [] })).toThrow(/nothing/)
    expect(() => assertOrbAction({ kind: 'send', text: 'x', files: [{ name: 'a', path: null, mime: null, size: 1, dataUrl: null }] })).toThrow(/path or its data/)
    expect(() => assertOrbAction({ kind: 'send', text: 'x', files: [{ name: 'a', path: null, mime: null, size: 1, dataUrl: 'javascript:alert(1)' }] })).toThrow(/data URL/)
    const many = Array.from({ length: 11 }, (_, index) => ({ name: `f${index}`, path: `C:/f${index}`, mime: null, size: 1, dataUrl: null }))
    expect(() => assertOrbAction({ kind: 'send', text: 'x', files: many })).toThrow(/at most/)
  })

  it('caps an inline file at the composer limit', () => {
    const huge = `data:image/png;base64,${'A'.repeat(Math.ceil((MAX_ORB_INLINE_BYTES * 4) / 3) + 512)}`
    expect(() => assertOrbAction({ kind: 'send', text: '', files: [{ name: 'p.png', path: null, mime: 'image/png', size: 1, dataUrl: huge }] })).toThrow(/too long/)
  })
})

describe('the small messages', () => {
  it('validates drags and transcripts', () => {
    expect(assertOrbDrag('move')).toBe('move')
    expect(() => assertOrbDrag('teleport')).toThrow()
    expect(assertOrbTranscript({ id: 't1', text: 'hola', error: null })).toEqual({ id: 't1', text: 'hola', error: null })
    expect(() => assertOrbTranscript({ id: 5 })).toThrow()
  })
})
