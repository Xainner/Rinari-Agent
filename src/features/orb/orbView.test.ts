// El orbe dice en qué anda Presencia sin exagerar (idea-orbe.md §3, AGENTS «La interfaz no exagera»).
import { describe, expect, it } from 'vitest'

import { translate } from '../../i18n'
import type { ChatMessage, PendingApproval } from '../../types'
import type { TurnTimeline } from '../activity/types'
import { buildOrbView, lastExchange, latestTimeline, type OrbViewInput } from './orbView'

const P = 'presence-1'
const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)

function timeline(partial: Partial<TurnTimeline> = {}): TurnTimeline {
  return { turnId: 'turn-1', sessionId: P, status: 'running', startedAt: 10, userMessage: 'hola', items: [], ...partial }
}

function message(role: 'user' | 'assistant', content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id: `${role}-${content}`, role, content, createdAt: 1, ...extra }
}

function input(partial: Partial<OrbViewInput> = {}): OrbViewInput {
  return {
    presence: { enabled: true, sessionId: P },
    timelines: {},
    threads: {},
    busySessions: new Set(),
    approvals: [],
    unread: null,
    lang: 'es',
    calm: false,
    dictation: false,
    t,
    ...partial,
  }
}

describe('buildOrbView', () => {
  it('has no orb without Presencia', () => {
    const view = buildOrbView(input({ presence: { enabled: false, sessionId: null } }))
    expect(view).toMatchObject({ presence: false, state: 'idle', pill: null, busy: false })
  })

  it('rests when nothing is going on', () => {
    expect(buildOrbView(input())).toMatchObject({ presence: true, state: 'idle', pill: null })
  })

  it('thinks before the first action and works, saying what, during one', () => {
    const busy = new Set([P])
    expect(buildOrbView(input({ busySessions: busy, timelines: { a: timeline() } })).state).toBe('thinking')
    const running = timeline({
      items: [{ id: 'i1', type: 'tool', activitySeq: 1, occurredAt: 1, toolCallId: 'c1', tool: 'desktop.open', status: 'running', arguments: JSON.stringify({ target: 'https://www.youtube.com' }) }],
    })
    const view = buildOrbView(input({ busySessions: busy, timelines: { a: running } }))
    expect(view.state).toBe('working')
    expect(view.busy).toBe(true)
    expect(view.pill).toBeTruthy()
  })

  it('waits for the owner when Presencia asks for an approval, with the rule in words', () => {
    const approval: PendingApproval = { approval_id: 'ap1', session_id: P, turn_id: 'turn-1', capability: 'network.outbound', target: 'smtp.outlook.com', risk: 'high', description: 'send mail' }
    const view = buildOrbView(input({ busySessions: new Set([P]), approvals: [approval], timelines: { a: timeline() } }))
    expect(view.state).toBe('approval')
    expect(view.approval).toEqual({ id: 'ap1', title: 'send mail', target: 'smtp.outlook.com', risk: 'high', chat: null, session_id: null })
  })

  it('offers a chat\'s approval when Presencia waits for nothing, saying which chat', () => {
    const approval: PendingApproval = { approval_id: 'ap2', session_id: 'chat-1', turn_id: 't', capability: 'network.outbound', target: 'api.github.com', risk: 'medium', description: 'push the branch' }
    const titleOf = (id: string) => (id === 'chat-1' ? 'Login del panel' : id)
    const view = buildOrbView(input({ approvals: [approval], titleOf }))
    expect(view.state).toBe('approval')
    expect(view.approval).toMatchObject({ id: 'ap2', title: 'push the branch', chat: 'Login del panel', session_id: 'chat-1' })
    // One being resolved is not offered again; Presencia's own goes first.
    expect(buildOrbView(input({ approvals: [{ ...approval, status: 'resolving' }], titleOf })).approval).toBeNull()
    const own: PendingApproval = { ...approval, approval_id: 'ap1', session_id: P }
    expect(buildOrbView(input({ approvals: [approval, own], titleOf })).approval?.id).toBe('ap1')
  })

  it('lets a chat\'s question be answered with one tap when it has a single choice', () => {
    const request = { request_id: 'q1', session_id: 'chat-1', turn_id: 't', status: 'pending' as const, questions: [{ id: 'which', title: '¿Despliego?', options: [{ label: 'Sí' }, { label: 'No' }, { label: 'Otra' }] }] }
    const titleOf = () => 'Deploy'
    const view = buildOrbView(input({ questions: [request], titleOf }))
    expect(view.state).toBe('approval')
    expect(view.pill).toBe(t('orb.pill.questionIn', { chat: 'Deploy' }))
    expect(view.pick).toEqual({ id: 'q1', session_id: 'chat-1', title: '¿Despliego?', chat: 'Deploy', options: ['Sí', 'No'] })
    // Several questions, several answers or free text: «Responder» opens the chat.
    const many = { ...request, questions: [...request.questions, { id: 'b', title: '¿Cuándo?' }] }
    expect(buildOrbView(input({ questions: [many], titleOf })).pick?.options).toEqual([])
    const multi = { ...request, questions: [{ ...request.questions[0], multi_select: true }] }
    expect(buildOrbView(input({ questions: [multi], titleOf })).pick?.options).toEqual([])
    // An offer («¿nueva sesión o aquí?») stays in its chat.
    expect(buildOrbView(input({ questions: [{ ...request, offer: { kind: 'session' } }] })).pick).toBeNull()
  })

  it('names a pending question and sends the owner to the app to answer it', () => {
    const asking = timeline({
      items: [{ id: 'q', type: 'question', activitySeq: 1, occurredAt: 1, request: { request_id: 'r', session_id: P, turn_id: 'turn-1', status: 'pending', questions: [{ id: 'x', title: '¿Cuál de las dos?', options: [{ label: 'La primera' }, { label: 'La segunda' }] }] } }],
    })
    const view = buildOrbView(input({ busySessions: new Set([P]), timelines: { a: asking } }))
    expect(view.state).toBe('approval')
    expect(view.question).toBe('¿Cuál de las dos?')
    expect(view.pill).toBe(t('orb.pill.question'))
    // Hers, too, is answered from the bubble.
    expect(view.pick).toEqual({ id: 'r', session_id: P, title: '¿Cuál de las dos?', chat: null, options: ['La primera', 'La segunda'] })
  })

  it('has something to tell only with an unread result, and an error only with an unread failure', () => {
    const threads = { [P]: [message('user', 'arregla el login'), message('assistant', 'Listo: cambié una condición.\nLas pruebas pasan.')] }
    expect(buildOrbView(input({ threads })).state).toBe('idle')
    const told = buildOrbView(input({ threads, unread: 'completed' }))
    expect(told).toMatchObject({ state: 'message', pill: 'Listo: cambié una condición.' })
    const failed = buildOrbView(input({ threads, unread: 'failed', timelines: { a: timeline({ status: 'failed', error: 'El proveedor no respondió\ndetalle' }) } }))
    expect(failed).toMatchObject({ state: 'error', pill: 'El proveedor no respondió' })
    // Ya visto, la burbuja sigue diciendo que falló (sin respuesta que mostrar).
    const seen = buildOrbView(input({ threads: { [P]: [message('user', 'arregla el login')] }, timelines: { a: timeline({ status: 'failed', error: 'El proveedor no respondió' }) } }))
    expect(seen).toMatchObject({ state: 'idle', notice: 'No pudo terminar: El proveedor no respondió' })
    expect(buildOrbView(input({ unread: 'cancelled' })).state).toBe('idle')
  })

  it('carries the language, calm motion, dictation and a passing notice', () => {
    const view = buildOrbView(input({ lang: 'en', calm: true, dictation: true, notice: 'No se pudo enviar.' }))
    expect(view).toMatchObject({ lang: 'en', calm: true, dictation: true, notice: 'No se pudo enviar.' })
  })

  it('keeps the pill short', () => {
    const threads = { [P]: [message('user', 'x'), message('assistant', 'y'.repeat(300))] }
    expect(buildOrbView(input({ threads, unread: 'completed' })).pill!.length).toBeLessThanOrEqual(90)
  })
})

describe('the last exchange', () => {
  it('pairs the last thing the owner said with the reply that followed it', () => {
    const thread = [message('user', 'uno'), message('assistant', 'respuesta uno'), message('user', 'dos')]
    expect(lastExchange(thread)).toEqual({ ask: 'dos', reply: null })
    expect(lastExchange([...thread, message('assistant', 'respuesta dos')])).toEqual({ ask: 'dos', reply: 'respuesta dos' })
    expect(lastExchange([...thread, message('assistant', '…', { pending: true })]).reply).toBeNull()
    expect(lastExchange(undefined)).toEqual({ ask: null, reply: null })
  })

  it('finds the newest turn of the session', () => {
    const old = timeline({ turnId: 'old', startedAt: 1 })
    const recent = timeline({ turnId: 'new', startedAt: 5 })
    const other = timeline({ turnId: 'x', sessionId: 'otra', startedAt: 9 })
    expect(latestTimeline({ old, recent, other }, P)?.turnId).toBe('new')
  })
})

describe('the reply said from the bubble', () => {
  it('shows the live final answer before the history is reloaded, and not the previous one while she works', () => {
    const threads = { [P]: [message('user', 'hola'), message('assistant', 'Respuesta vieja'), message('user', '¿Cómo va todo?')] }
    const running = timeline({ userMessage: '¿Cómo va todo?', items: [] })
    expect(buildOrbView(input({ threads, timelines: { [running.turnId]: running }, busySessions: new Set([P]) }))).toMatchObject({ ask: '¿Cómo va todo?', reply: null })
    const done = timeline({
      userMessage: '¿Cómo va todo?',
      status: 'completed',
      items: [{ id: 'm', type: 'model', activitySeq: 3, occurredAt: 3, modelCallId: 'model_1', status: 'completed', content: 'AQUÍ ESTOY. Todo en orden.', outputKind: 'final' }],
    })
    expect(buildOrbView(input({ threads, timelines: { [done.turnId]: done }, unread: 'completed' }))).toMatchObject({
      ask: '¿Cómo va todo?',
      reply: 'AQUÍ ESTOY. Todo en orden.',
      state: 'message',
      pill: 'AQUÍ ESTOY. Todo en orden.',
    })
  })
})

describe('the orb and the hands (fase 3)', () => {
  it('shows the hands while she acts in the owner’s apps, and the pause when he touched the mouse', () => {
    const acting = timeline({
      items: [{ id: 'i1', type: 'tool', activitySeq: 1, occurredAt: 1, toolCallId: 'c1', tool: 'desktop.click', status: 'running', arguments: '{"ref":5}' }],
    })
    const view = buildOrbView(input({ timelines: { [acting.turnId]: acting }, busySessions: new Set([P]) }))
    expect(view).toMatchObject({ state: 'hands', pill: 'Haciendo clic…', busy: true })
    const paused = timeline({
      items: [{ id: 'i1', type: 'tool', activitySeq: 1, occurredAt: 1, toolCallId: 'c1', tool: 'desktop.click', status: 'failed', arguments: '{}', presentation: { kind: 'tool', data: { reason: 'paused' } } }],
    })
    const stopped = buildOrbView(input({ timelines: { [paused.turnId]: paused }, busySessions: new Set([P]) }))
    expect(stopped).toMatchObject({ state: 'paused', pill: 'Se detuvo: tocaste el mouse o el teclado' })
  })
})
