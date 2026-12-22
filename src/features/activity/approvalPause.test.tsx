// @vitest-environment jsdom
// Un permiso que nadie contestó en una hora (auditoría del Engine 2026-11, A7):
// tu turno se queda esperándote ahí; el trabajo que nadie espera sigue sin ese paso.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installMockPlatform } from '../../test/mockPlatform'
import { I18nProvider, translate } from '../../i18n'

const commands = { isBusy: vi.fn(() => false), sendTo: vi.fn(async () => true), steerTo: vi.fn(async () => true) }
vi.mock('../engine/EngineContext', async (original) => ({
  ...(await original<typeof import('../engine/EngineContext')>()),
  useOptionalEngineCommands: () => commands,
}))

import { continuable } from './TurnMeta'
import { stopText } from './stopText'
import TurnTimelineView from './TurnTimelineView'
import { createInitialTimelineState, engineEventAction, turnTimelineReducer } from './turnTimelineReducer'

installMockPlatform()
afterEach(() => { cleanup(); vi.clearAllMocks() })

const NOW = 1_700_000_000_000
const ids = { turn_id: 't1', session_id: 's1' }
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload: { ...ids, ...payload } }, NOW)!
const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)

function lapsed(expired: Record<string, unknown>) {
  let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', {}))
  state = turnTimelineReducer(state, event('approval.requested', { approval_id: 'ap1', capability: 'shell.exec', risk: 'high', description: 'npm publish', target: 'npm publish' }))
  return turnTimelineReducer(state, event('approval.expired', { approval_id: 'ap1', reason: 'timeout', ...expired }))
}

const view = (state: ReturnType<typeof lapsed>) => render(
  <I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t1} now={NOW} onResolveApproval={vi.fn()} /></I18nProvider>,
)

const stopped = {
  reason: 'approval_expired', recoverable: true,
  details: { content: 'Paused: nobody answered in time the approval for «npm publish».', stop: { approval: { tool: 'shell.exec', description: 'npm publish' } } },
}

describe('a permission nobody answered', () => {
  it('pauses your turn: it says what it was waiting for, and the turn can go on', async () => {
    const state = turnTimelineReducer(lapsed({ paused: true }), event('turn.stopped', stopped))
    const timeline = state.timelines.t1
    expect(timeline.stopReason).toMatchObject({ code: 'approval_expired', recoverable: true })
    expect(stopText(timeline.stopReason!, t)).toBe('En pausa: un permiso estuvo una hora sin respuesta.')
    expect(continuable('stopped', timeline)).toBe(true)
    view(state)
    // La actividad de un turno terminado va plegada: la línea de abajo dice qué pedía.
    expect(screen.getByText('Esperaba tu permiso: npm publish')).toBeTruthy()
    expect(screen.getByText(/^En pausa/)).toBeTruthy()
    expect(screen.queryByText(/Turno detenido/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /actividad del turno/i }))
    expect(screen.getByTestId('approval-retry').textContent).toContain('Pasó una hora sin respuesta y Rinari paró aquí a esperarte.')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(commands.sendTo).toHaveBeenCalledWith('s1', expect.stringContaining('Repite el paso que se quedó sin mi aprobación')))
  })

  it('reads the same when the conversation is opened again', () => {
    const saved = {
      turn_id: 't1', session_id: 's1', turn_index: 0, status: 'stopped', started_at: '2026-12-21T10:00:00Z', completed_at: '2026-12-21T11:02:00Z',
      user_message: 'Publícalo', final_response: '', terminal: { ...ids, ...stopped },
      items: [
        { event: 'approval.requested', activity_seq: 1, approval_id: 'ap1', capability: 'shell.exec', risk: 'high', description: 'npm publish', target: 'npm publish' },
        { event: 'approval.expired', activity_seq: 2, approval_id: 'ap1', reason: 'timeout', paused: true },
      ],
    }
    const opened = turnTimelineReducer(createInitialTimelineState(), { type: 'timeline/loaded', sessionId: 's1', turns: [saved] })
    expect(continuable('stopped', opened.timelines.t1)).toBe(true)
    view(opened)
    expect(screen.getByText('Esperaba tu permiso: npm publish')).toBeTruthy()
    expect(screen.getByText(/^En pausa después de/)).toBeTruthy()
    // Y a la que ya estaba abierta no se le borra al volver a cargarla.
    const live = turnTimelineReducer(lapsed({ paused: true }), event('turn.stopped', stopped))
    const again = turnTimelineReducer(live, { type: 'timeline/loaded', sessionId: 's1', turns: [saved] })
    expect(again.timelines.t1.stopReason).toMatchObject({ code: 'approval_expired', recoverable: true })
  })

  it('a long command is cut in that line, and whole when you point at it', () => {
    const command = `python deploy.py ${'--flag '.repeat(40)}`.trim()
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', {}))
    state = turnTimelineReducer(state, event('approval.requested', { approval_id: 'ap1', capability: 'shell.exec', risk: 'high', description: 'x', rule_id: 'shell_external_mutation', target: command }))
    state = turnTimelineReducer(state, event('approval.expired', { approval_id: 'ap1', reason: 'timeout', paused: true }))
    view(turnTimelineReducer(state, event('turn.stopped', stopped)))
    const line = screen.getByText(/^Esperaba tu permiso/)
    expect(line.textContent!.length).toBeLessThan(170)
    expect(line.textContent).toMatch(/…$/)
    expect(line.getAttribute('title')).toContain(command)
    expect(line.getAttribute('title')).toContain('Al continuar, Rinari te lo vuelve a pedir.')
  })

  it('work nobody waits for went on without that step, and the card says that instead', () => {
    view(lapsed({}))
    expect(screen.getByTestId('approval-retry').textContent).toContain('Rinari siguió sin ese paso')
  })

  it('does not say that an hour went by when who asked stopped before', () => {
    view(lapsed({ reason: 'turn_cancelled' }))
    const card = screen.getByTestId('approval-retry').textContent
    expect(card).toContain('Se detuvo antes de tu respuesta: ese paso no se hizo.')
    expect(card).not.toContain('hora')
  })

  it('nor when the turn ended with nobody saying what became of its request', () => {
    // Rinari closed while it waited: the history only has the request.
    const saved = {
      turn_id: 't2', session_id: 's1', turn_index: 0, status: 'failed', started_at: '2026-12-21T10:00:00Z', completed_at: '2026-12-21T10:01:00Z',
      user_message: 'Publícalo', final_response: '',
      items: [{ event: 'approval.requested', activity_seq: 1, approval_id: 'ap1', capability: 'shell.exec', risk: 'high', description: 'npm publish', target: 'npm publish' }],
    }
    const { t2 } = turnTimelineReducer(createInitialTimelineState(), { type: 'timeline/loaded', sessionId: 's1', turns: [saved] }).timelines
    render(<I18nProvider lang="es"><TurnTimelineView timeline={t2} now={NOW} onResolveApproval={vi.fn()} /></I18nProvider>)
    fireEvent.click(screen.getByRole('button', { name: /actividad del turno/i }))
    const card = screen.getByTestId('approval-retry').textContent
    expect(card).toContain('Se detuvo antes de tu respuesta: ese paso no se hizo.')
    expect(card).not.toContain('hora')
  })
})
