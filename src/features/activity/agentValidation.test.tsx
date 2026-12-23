// @vitest-environment jsdom
// A subagent's row says how its own check went, from the result its parent read.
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
  const agent = { ...ids, agent_id: 'a1', agent: 'explorer', objective: 'Look' }
  state = turnTimelineReducer(state, event('agent.started', { ...agent, activity_seq: 1 }))
  state = turnTimelineReducer(state, event('agent.completed', { ...agent, activity_seq: 2 }))
  state = turnTimelineReducer(state, event('tool.completed', { ...ids, tool_call_id: 'c1', tool: 'agent.wait', activity_seq: 3, presentation: { kind: 'tool', tool: 'agent.wait', status: 'success', data } }))
  state = turnTimelineReducer(state, event('turn.completed', ids))
  render(<I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t1} now={NOW} onResolveApproval={vi.fn()} /></I18nProvider>)
  const open = screen.queryByRole('button', { name: 'Ver actividad del turno' })
  if (open) fireEvent.click(open)
  fireEvent.click(screen.getByText(/Subagentes · /))
}

describe('subagent validation', () => {
  it('a failed check is said in the row', () => {
    show({ agents: [{ agent_id: 'a1', result: { validation_result: 'failed' } }] })
    expect(screen.getByTestId('agent-validation').textContent).toBe('Reporta que su validación falló')
  })

  it('a passed one too, also when only the objective ties it', () => {
    show({ objective: 'Look', validation_result: 'passed' })
    expect(screen.getByTestId('agent-validation').textContent).toBe('Reporta validación aprobada')
  })

  it('one that was not reported says nothing', () => {
    show({ agents: [{ agent_id: 'a1', result: { validation_result: 'not_reported' } }] })
    expect(screen.queryByTestId('agent-validation')).toBeNull()
  })
})
