// @vitest-environment jsdom
// Lote «que no se corte» (auditoría del Engine 2026-11): reintentos con cuenta
// atrás, aprobaciones que dicen cuándo caducan, Continuar tras un fallo y el
// reintento que conserva los archivos.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installMockPlatform } from '../../test/mockPlatform'
import { I18nProvider, translate } from '../../i18n'
import { useComposerStore } from '../../stores/composer'
import { prepareRetryDraft } from '../board/prepareRetryDraft'
import { liveActionLabel } from './ActivityHeader'
import { continuable } from './TurnMeta'
import TurnTimelineView from './TurnTimelineView'
import { createInitialTimelineState, engineEventAction, turnTimelineReducer } from './turnTimelineReducer'
import type { TurnTimeline } from './types'

installMockPlatform()
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useComposerStore.getState().clearFor('s1')
})

const NOW = 1_700_000_000_000
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!
const ids = { turn_id: 't1', session_id: 's1' }
const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)

describe('a model retry counts down to its next attempt (A3)', () => {
  it('keeps when the retry goes out and says it until then', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('model.started', { ...ids, model_call_id: 'm1' }))
    state = turnTimelineReducer(state, event('model.retrying', { ...ids, model_call_id: 'm1', attempt: 3, max_attempts: 7, delay_s: 8, reason: 'RATE_LIMIT' }))
    const timeline = state.timelines.t1
    expect(timeline.items[0]).toMatchObject({ retry: { attempt: 3, maxAttempts: 7, retryAt: NOW + 8_000 } })
    expect(liveActionLabel(timeline, t, NOW + 2_100)).toBe('El proveedor falló; reintento en 6 s · intento 3 de 7')
    // Once the wait is over (or without a clock) it says it is retrying.
    expect(liveActionLabel(timeline, t, NOW + 9_000)).toBe('El proveedor falló; reintentando · intento 3 de 7')
    expect(liveActionLabel(timeline, t)).toBe('El proveedor falló; reintentando · intento 3 de 7')
  })
})

describe('an approval says when it expires (A7)', () => {
  const expires = new Date(NOW + 30 * 60_000).toISOString()

  it('the card and the pending list keep the expiry', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('approval.requested', { ...ids, approval_id: 'ap1', capability: 'shell.exec', risk: 'high', description: 'npm publish', expires_at: expires }))
    const card = state.timelines.t1.items.find((item) => item.type === 'approval')
    expect(card).toMatchObject({ approvalId: 'ap1', expiresAt: NOW + 30 * 60_000 })
    expect(state.approvals[0]).toMatchObject({ approval_id: 'ap1', expires_at: NOW + 30 * 60_000 })
  })

  it('counts down on the card and warns in the last minutes', () => {
    vi.useFakeTimers({ now: NOW })
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('approval.requested', { ...ids, approval_id: 'ap1', capability: 'shell.exec', risk: 'high', description: 'npm publish', expires_at: expires }))
    const view = render(<I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t1} now={NOW} onResolveApproval={vi.fn()} /></I18nProvider>)
    const badge = screen.getByTestId('approval-badge')
    expect(badge.textContent).toBe('En espera · caduca en 30 min')
    expect(badge.getAttribute('data-warn')).toBeNull()
    view.unmount()
    vi.setSystemTime(NOW + 26 * 60_000)
    render(<I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t1} now={NOW} onResolveApproval={vi.fn()} /></I18nProvider>)
    const late = screen.getByTestId('approval-badge')
    expect(late.textContent).toBe('En espera · caduca en 4 min')
    expect(late.getAttribute('data-warn')).toBe('true')
  })
})

describe('Continuar after a failure (A2)', () => {
  const base = (patch: Partial<TurnTimeline>): TurnTimeline => ({ turnId: 't1', sessionId: 's1', status: 'failed', startedAt: NOW, userMessage: 'hazlo', items: [], ...patch })

  it('a failure that kept the history, or a turn the Engine lost when it fell, can go on', () => {
    expect(continuable('failed', base({ errorDetails: { history_preserved: true } }))).toBe(true)
    expect(continuable('failed', base({ errorDetails: { reason: 'engine_restarted', recoverable: true, reconciled: true } }))).toBe(true)
    expect(continuable('failed', base({ errorDetails: { history_preserved: false } }))).toBe(false)
    expect(continuable('failed', base({}))).toBe(false)
    expect(continuable('completed', base({ status: 'completed', errorDetails: { history_preserved: true } }))).toBe(false)
  })
})

describe('Preparar reintento keeps the files (D3)', () => {
  it('brings the message back with its files, ready to send', () => {
    const timeline: TurnTimeline = { turnId: 't1', sessionId: 's1', status: 'failed', startedAt: NOW, userMessage: 'revisa esto', items: [] }
    const result = prepareRetryDraft('s1', timeline, [{
      id: 'h1', role: 'user', content: 'revisa esto', createdAt: NOW, turnId: 't1',
      attachments: [{ id: 'att_1', path: 'artifact://a', uri: 'artifact://a', name: 'a.pdf', source: 'workspace', kind: 'pdf', status: 'ready' }],
    }])
    expect(result).toEqual({ outcome: 'prepared' })
    const draft = useComposerStore.getState().getDraft('s1')
    expect(draft.text).toBe('revisa esto')
    expect(draft.attachments).toEqual([expect.objectContaining({ id: 'att_1', uri: 'artifact://a', status: 'ready' })])
  })
})

describe('a failed compaction the turn survived (A5)', () => {
  it('reads as a notice, without the buttons of a stopped turn', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('governor.compact', { ...ids, compaction_id: 'c1', status: 'failed', error: 'summarizer busy', reason: 'automatic', continued: true }))
    render(<I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t1} now={NOW} onResolveApproval={vi.fn()} /></I18nProvider>)
    const row = screen.getByTestId('compaction-row')
    expect(row.textContent).toContain('No se pudo compactar; sigue con todo el historial')
    expect(row.getAttribute('data-tone')).toBe('warn')
    expect(screen.queryByRole('button', { name: 'Compactar y continuar' })).toBeNull()
  })

  it('a compaction that stopped the turn still offers to compact and continue', () => {
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', ids))
    state = turnTimelineReducer(state, event('governor.compact', { ...ids, compaction_id: 'c1', status: 'failed', error: 'too big', reason: 'automatic' }))
    render(<I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t1} now={NOW} onResolveApproval={vi.fn()} /></I18nProvider>)
    expect(screen.getByTestId('compaction-row').getAttribute('data-tone')).toBe('failed')
    expect(screen.getByRole('button', { name: 'Compactar y continuar' })).toBeTruthy()
  })
})
