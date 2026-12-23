// @vitest-environment jsdom
// file.present names the files it could not show.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import TurnTimelineView from './TurnTimelineView'
import { useActivityDisclosure } from '../../stores/activityDisclosure'
import { createInitialTimelineState, engineEventAction, turnTimelineReducer } from './turnTimelineReducer'

const NOW = 1_700_000_000_000
const ids = { turn_id: 't1', session_id: 's1' }
const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, NOW)!

afterEach(() => { cleanup(); useActivityDisclosure.getState().reset() })

function show(data: Record<string, unknown>) {
  let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', { ...ids, message: 'Go' }))
  state = turnTimelineReducer(state, event('tool.completed', { ...ids, tool_call_id: 'c1', tool: 'file.present', activity_seq: 1, presentation: { kind: 'tool', tool: 'file.present', status: 'success', data } }))
  state = turnTimelineReducer(state, event('turn.completed', ids))
  render(<I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t1} now={NOW} onResolveApproval={vi.fn()} /></I18nProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Ver actividad del turno' }))
  const group = screen.queryByText(/Herramientas/)
  if (group) fireEvent.click(group)
}

describe('file.present', () => {
  it('names each file that could not be shown, and why', () => {
    show({ presented: 1, failed: [{ item: 1, path: 'C:\\work\\informe.pdf', code: 'x_unknown', reason: 'it does not exist' }, { item: 2, url: 'https://example.test/a', code: '', reason: 'not allowed' }] })
    expect(screen.getAllByTestId('present-failed').map((line) => line.textContent)).toEqual([
      'No pudo mostrar informe.pdf: it does not exist',
      'No pudo mostrar a: not allowed',
    ])
  })

  it('says nothing when everything went out', () => {
    show({ presented: 2 })
    expect(screen.queryByTestId('present-failed')).toBeNull()
  })
})
