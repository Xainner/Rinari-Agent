// @vitest-environment jsdom
// Plan 0.4.6 §7.2–7.3: la respuesta del turno llega con `turn.finish` (con lo
// que queda), un resumen que un aviso hizo seguir sale del trabajo cuando la
// respuesta se queda con él, y «Bifurcar» sigue desde esa respuesta. Cada cosa
// que queda trae «Hacerlo ahora» y «Recordármelo» (§9.3).
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

const copyText = vi.fn(async (_text: string) => true)
vi.mock('../../lib/clipboard', () => ({ copyText: (text: string) => copyText(text) }))
const forkSession = vi.fn(async (_id: string, _turn?: string) => 'ses_fork')
const busy = { value: false }
const sendTo = vi.fn(async (_id: string, _text: string) => true)
const steerTo = vi.fn(async (_id: string, _text: string) => true)
vi.mock('../engine/EngineContext', () => ({
  useOptionalEngineCommands: () => ({ forkSession, sendTo, steerTo, isBusy: () => busy.value }),
  useOptionalEngineData: () => null,
}))

import { I18nProvider } from '../../i18n'
import { engineApi } from '../../services/engine'
import { useFollowupStore } from '../followups/followupStore'
import type { FollowupSuggestion } from '../../types/protocol.generated'
import TurnResult, { withLeft } from './TurnResult'
import { createInitialTimelineState, engineEventAction, isFinishTool, turnTimelineReducer } from './turnTimelineReducer'
import type { TurnTimeline } from './types'

afterEach(() => {
  cleanup()
  copyText.mockClear()
  forkSession.mockClear()
  sendTo.mockClear()
  steerTo.mockClear()
  busy.value = false
  vi.restoreAllMocks()
  useFollowupStore.setState({ bySession: {}, loaded: {}, live: {} })
})

const base = { session_id: 'ses_a', turn_id: 't1' }
const SUMMARY = 'Los seis bloques ya están hechos y pasan en el juego.'
const LEFT = [
  { what: 'Pase multijugador (M7)', why: 'solo lo puedes probar tú con otra persona' },
  { what: 'Arte del Workshop', why: 'necesita tu elección' },
]

function run(events: Array<[string, Record<string, unknown>]>): TurnTimeline {
  let state = createInitialTimelineState()
  let now = 1
  for (const [event, payload] of events) {
    state = turnTimelineReducer(state, engineEventAction({ type: 'event', event, payload: { ...base, ...payload } }, now++)!)
  }
  return state.timelines.t1
}

const start: [string, Record<string, unknown>] = ['turn.started', { message: 'dale a todo', occurred_at: '2026-12-11T10:00:00Z' }]
const done: [string, Record<string, unknown>] = ['turn.completed', { kind: 'answer', content: SUMMARY, occurred_at: '2026-12-11T10:05:00Z' }]

function finished(left?: typeof LEFT): TurnTimeline {
  return run([
    start,
    ['model.content.completed', { model_call_id: 'model_1', content: 'Reviso todo.', output_kind: 'progress', activity_seq: 1 }],
    ['tool.requested', { tool_call_id: 'f1', tool: 'turn.finish', arguments: { answer: SUMMARY }, activity_seq: 2 }],
    ['tool.completed', { tool_call_id: 'f1', tool: 'turn.finish', ok: true, activity_seq: 3 }],
    ['model.content.completed', { model_call_id: 'model_2/finish', content: SUMMARY, output_kind: 'final', left, activity_seq: 4 }],
    done,
  ])
}

it('the finish call is the answer, not a row of work', () => {
  const timeline = finished()
  expect(timeline.items.some((item) => item.type === 'tool')).toBe(false)
  expect(isFinishTool('turn_finish')).toBe(true)
  expect(isFinishTool('turn.finish')).toBe(true)
  expect(isFinishTool('fs.write')).toBe(false)
})

it('what is left goes under the answer, and copying takes it along', async () => {
  render(<I18nProvider lang="es"><TurnResult timeline={finished(LEFT)} /></I18nProvider>)
  const left = screen.getByTestId('turn-left')
  expect(left.textContent).toContain('Quedan 2 cosas')
  expect(left.textContent).toContain('Pase multijugador (M7)')
  expect(left.textContent).toContain('solo lo puedes probar tú con otra persona')
  await userEvent.click(screen.getByRole('button', { name: 'Copiar respuesta' }))
  expect(copyText).toHaveBeenCalledWith(withLeft(SUMMARY, LEFT))
  expect(withLeft(SUMMARY, LEFT)).toBe(`${SUMMARY}\n\n- Pase multijugador (M7): solo lo puedes probar tú con otra persona\n- Arte del Workshop: necesita tu elección`)
})

it('with nothing left there is no list', () => {
  render(<I18nProvider lang="es"><TurnResult timeline={finished()} /></I18nProvider>)
  expect(screen.queryByTestId('turn-left')).toBeNull()
  expect(screen.getByText(SUMMARY)).toBeTruthy()
})

it('a summary a note made go on leaves the work when the answer takes it in', () => {
  const timeline = run([
    start,
    ['model.content.completed', { model_call_id: 'model_1', content: SUMMARY, output_kind: 'progress', activity_seq: 1 }],
    ['model.content.completed', { model_call_id: 'model_3', content: `${SUMMARY}\n\nQueda M7.`, output_kind: 'final', absorbed: ['model_1'], activity_seq: 5 }],
    done,
  ])
  const texts = timeline.items.filter((item) => item.type === 'model')
  expect(texts.map((item) => item.type === 'model' && item.modelCallId)).toEqual(['model_3'])
})

it('«Bifurcar» goes on from this answer', async () => {
  render(<I18nProvider lang="es"><TurnResult timeline={finished()} /></I18nProvider>)
  await userEvent.click(screen.getByTestId('answer-fork'))
  expect(forkSession).toHaveBeenCalledWith('ses_a', 't1')
})

it('an answer still being written cannot be forked yet', () => {
  const timeline = run([start, ['model.content.completed', { model_call_id: 'model_2/finish', content: SUMMARY, output_kind: 'final', activity_seq: 4 }]])
  render(<I18nProvider lang="es"><TurnResult timeline={timeline} /></I18nProvider>)
  expect(screen.queryByTestId('answer-fork')).toBeNull()
})

function kept(index: number, id = 'fup_1'): FollowupSuggestion {
  return {
    id, session_id: 'ses_a', turn_id: 't1', project_id: null, title: LEFT[index].what, prompt: LEFT[index].what,
    rationale: LEFT[index].why, status: 'pending', external_content: false, sources: [], accepted_session_id: null,
    created_at: '2026-12-14T10:00:00Z', resolved_at: null, kind: 'note', origin: 'owner', from_left: { turn_id: 't1', index },
  }
}

it('«Hacerlo ahora» sends the item as the owner\'s message, or adds it to the turn running', async () => {
  render(<I18nProvider lang="es"><TurnResult timeline={finished(LEFT)} /></I18nProvider>)
  const [first, second] = screen.getAllByTestId('turn-left-item')
  await userEvent.click(within(first).getByRole('button', { name: 'Hacerlo ahora: Pase multijugador (M7)' }))
  expect(sendTo).toHaveBeenCalledWith('ses_a', 'Hazlo ahora: Pase multijugador (M7)')
  expect(within(first).getByTestId('turn-left-done').textContent).toBe('Enviado')
  expect(within(first).queryByTestId('turn-left-do-now')).toBeNull()

  busy.value = true
  steerTo.mockResolvedValueOnce(false)
  await userEvent.click(within(second).getByTestId('turn-left-do-now'))
  expect(steerTo).toHaveBeenCalledWith('ses_a', 'Hazlo ahora: Arte del Workshop')
  // Not delivered: the item keeps its actions.
  expect(within(second).queryByTestId('turn-left-done')).toBeNull()
  expect(within(second).getByTestId('turn-left-do-now')).toBeTruthy()
})

it('«Recordármelo» keeps the item as the owner\'s note, and it says so', async () => {
  const remember = vi.spyOn(engineApi, 'followupRemember').mockResolvedValue({ suggestion: kept(1), created: true })
  render(<I18nProvider lang="es"><TurnResult timeline={finished(LEFT)} /></I18nProvider>)
  const second = screen.getAllByTestId('turn-left-item')[1]
  await userEvent.click(within(second).getByRole('button', { name: 'Recordármelo: Arte del Workshop' }))
  expect(remember).toHaveBeenCalledWith('ses_a', 't1', 1)
  expect(within(second).getByTestId('turn-left-done').textContent).toBe('En tus notas')
  expect(useFollowupStore.getState().bySession.ses_a.map((note) => note.id)).toEqual(['fup_1'])
  expect(within(screen.getAllByTestId('turn-left-item')[0]).getByTestId('turn-left-remind')).toBeTruthy()
})

it('an item whose note is pending reads «En tus notas» when the conversation opens again', () => {
  useFollowupStore.setState({ bySession: { ses_a: [kept(0)] } })
  render(<I18nProvider lang="es"><TurnResult timeline={finished(LEFT)} /></I18nProvider>)
  const [first, second] = screen.getAllByTestId('turn-left-item')
  expect(within(first).getByTestId('turn-left-done').textContent).toBe('En tus notas')
  expect(within(second).queryByTestId('turn-left-done')).toBeNull()
})

it('a failed «Recordármelo» leaves the item as it was', async () => {
  vi.spyOn(engineApi, 'followupRemember').mockRejectedValue(new Error('no'))
  render(<I18nProvider lang="es"><TurnResult timeline={finished(LEFT)} /></I18nProvider>)
  const first = screen.getAllByTestId('turn-left-item')[0]
  await userEvent.click(within(first).getByTestId('turn-left-remind'))
  expect(within(first).queryByTestId('turn-left-done')).toBeNull()
  expect(within(first).getByTestId('turn-left-remind')).toBeTruthy()
})
