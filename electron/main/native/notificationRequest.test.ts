// Una notificación del sistema validada en main: lo largo se recorta, nunca se rechaza.
import { describe, expect, it } from 'vitest'

import { ValidationError } from '../../shared/validation'
import { assertNotification } from './notificationRequest'

/** Medio par sustituto: un emoji partido. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

describe('assertNotification', () => {
  it('trims a long title and body at a word, with an ellipsis, instead of rejecting them', () => {
    // A reminder or a run summary carries up to 600 characters.
    const notification = assertNotification({ title: 'Título largo '.repeat(20), body: 'palabra '.repeat(80) })
    expect(notification.title.length).toBeLessThanOrEqual(120)
    expect(notification.title).toMatch(/Título largo…$/)
    expect(notification.body.length).toBeLessThanOrEqual(400)
    expect(notification.body).toMatch(/ palabra…$/)
  })

  it('never splits an emoji or a letter from its accent', () => {
    const family = '👨‍👩‍👧'
    expect(assertNotification({ title: 'x', body: `${'a'.repeat(397)}${family}${'b'.repeat(50)}` }).body).toBe(`${'a'.repeat(397)}…`)
    const accented = assertNotification({ title: 'x', body: `${'x'.repeat(398)}e\u0301${'z'.repeat(9)}` }).body
    expect(accented).toBe(`${'x'.repeat(398)}…`)
    const emojis = assertNotification({ title: '😀'.repeat(100), body: '🎉'.repeat(300) })
    expect(emojis.title).not.toMatch(LONE_SURROGATE)
    expect(emojis.body).not.toMatch(LONE_SURROGATE)
    expect(emojis.body.length).toBeLessThanOrEqual(400)
  })

  it('a short notice goes as it is', () => {
    expect(assertNotification({ title: 'Backup', body: 'Hecho', target: { sessionId: 'ses_1' } })).toEqual({
      title: 'Backup', body: 'Hecho', silent: false, target: { sessionId: 'ses_1', turnId: undefined, proposalId: undefined },
    })
  })

  it('says what its click opens and where, only with places the app has; who is still listening is not the page’s to say', () => {
    const target = { kind: 'connector', name: 'gmail', engine: 'srv', earlier: true }
    const checked = assertNotification({ title: 'x', body: 'y', target }).target
    expect(checked).toMatchObject({ kind: 'connector', name: 'gmail', engine: 'srv' })
    expect(checked).not.toHaveProperty('earlier')
    expect(assertNotification({ title: 'x', body: 'y', target: { kind: 'schedules', taskId: 'sch_1' } }).target).toMatchObject({ kind: 'schedules', taskId: 'sch_1' })
    expect(() => assertNotification({ title: 'x', body: 'y', target: { kind: 'https://example.com' } })).toThrow(ValidationError)
    expect(() => assertNotification({ title: 'x', body: 'y', target: { kind: 'schedules', taskId: 5 } })).toThrow(ValidationError)
  })

  it('a proposed reply that had to be cut loses «Enviar», so what goes out is what was read; «Responder» stays', () => {
    const request = (body: string) => ({
      title: 'Respuesta para Ana',
      body,
      target: { proposalId: 'rep_1' },
      actions: [{ id: 'send-reply', label: 'Enviar' }],
      reply: { placeholder: 'Escribe otra respuesta…' },
    })
    const long = assertNotification(request('Sí. '.repeat(150)))
    expect(long.actions).toBeUndefined()
    expect(long.reply).toEqual({ placeholder: 'Escribe otra respuesta…' })
    expect(assertNotification(request('Sí, a las 7 estoy.')).actions).toEqual([{ id: 'send-reply', label: 'Enviar' }])
  })

  it('still refuses what is not text and actions it does not know', () => {
    expect(() => assertNotification({ title: 5, body: 'x' })).toThrow(ValidationError)
    expect(() => assertNotification({ title: 'x', body: null })).toThrow(ValidationError)
    expect(() => assertNotification({ title: 'x', body: 'y', actions: [{ id: 'approve', label: 'Aprobar' }] })).toThrow(ValidationError)
    expect(() => assertNotification({ title: 'x', body: 'y', target: { sessionId: 's'.repeat(200) } })).toThrow(ValidationError)
  })
})
