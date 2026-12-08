// @vitest-environment jsdom
// G-1: un turno que terminó por el límite de salida del modelo no se ve como
// «completado» con el check verde y nada más: dice que se cortó.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { I18nProvider } from '../../i18n'
import { ActivityHeader } from './ActivityHeader'
import TurnResult from './TurnResult'
import { createInitialTimelineState, engineEventAction, turnTimelineReducer } from './turnTimelineReducer'
import type { TurnTimeline } from './types'

afterEach(cleanup)

const base = { session_id: 'ses_a', turn_id: 't1' }

function finished(kind: string): TurnTimeline {
  let state = createInitialTimelineState()
  for (const [event, payload, now] of [
    ['turn.started', { ...base, message: 'haz el Excel', occurred_at: '2026-12-08T10:00:00Z' }, 1],
    ['turn.completed', { ...base, kind, content: '', occurred_at: '2026-12-08T10:01:13Z' }, 2],
  ] as const) state = turnTimelineReducer(state, engineEventAction({ type: 'event', event, payload }, now)!)
  return state.timelines.t1
}

it('a cut turn loaded from history is still cut', () => {
  const state = turnTimelineReducer(createInitialTimelineState(), { type: 'timeline/loaded', sessionId: 'ses_a', turns: [{ ...base, turn_index: 1, status: 'completed', started_at: '2026-12-08T10:00:00Z', completed_at: '2026-12-08T10:01:13Z', user_message: 'x', final_response: '', items: [], terminal: { kind: 'truncated' } }] })
  expect(state.timelines.t1.cut).toBe(true)
})

it('a turn cut with nothing written says so instead of looking done', () => {
  const timeline = finished('truncated')
  expect(timeline.cut).toBe(true)
  render(<I18nProvider lang="es"><ActivityHeader timeline={timeline} now={Date.now()} /><TurnResult timeline={timeline} /></I18nProvider>)
  expect(screen.getByTestId('turn-cut').textContent).toContain('llegó a su límite de salida antes de responder')
  expect(screen.getByText(/se cortó/)).toBeTruthy()
})

it('a finished answer keeps its usual header and no notice', () => {
  const timeline = finished('answer')
  expect(timeline.cut).toBeUndefined()
  render(<I18nProvider lang="es"><ActivityHeader timeline={timeline} now={Date.now()} /><TurnResult timeline={timeline} /></I18nProvider>)
  expect(screen.queryByTestId('turn-cut')).toBeNull()
  expect(screen.getByText(/Ha trabajado durante/)).toBeTruthy()
})
