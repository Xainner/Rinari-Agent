// @vitest-environment jsdom
// One conversation says the same open, folded as a column or a strip, in the
// bar and in the bell, whatever happened to it and wherever it happened.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))
vi.mock('../workspace/WorkspaceView', () => ({ default: () => null }))

import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { defaultBoard, useBoardStore } from '../../stores/board'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useBoardStatusStore } from '../../stores/boardStatus'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { resetSessionDockForTests } from '../../stores/sessionDock'
import { useSessionReads } from '../../stores/sessionReads'
import { engineEventAction, type TimelineAction } from '../activity/turnTimelineReducer'
import type { EngineSession } from '../engine/useEngineSession'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import BoardActivityController from './BoardActivityController'
import BoardAttentionSection from './BoardAttentionSection'
import BoardView from './BoardView'
import { resetPanePreparationForTests } from './panePreparation'
import { BoardHarness, engineFixture, sessionFixture } from './testUtils'

const NOW = 1_700_000_000_000
const sessions = [sessionFixture('ses_a', 'Backend API')]
const environment = (engine: string, state: EnvironmentView['state'], name: string | null = null): EnvironmentView => ({
  engine, name, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state, environmentId: null, capabilities: {},
})

let canvasWidth = 0
const watched = new Map<() => void, Element[]>()
const clientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')!

beforeEach(() => {
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    constructor(private readonly callback: () => void) { watched.set(callback, []) }
    observe(node: Element) { watched.get(this.callback)?.push(node) }
    unobserve() {}
    disconnect() { watched.delete(this.callback) }
  }
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) { return this.classList.contains('board-canvas') ? canvasWidth : clientWidth.get!.call(this) } })
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo']
  window.localStorage.clear()
  resetSessionDockForTests()
  resetPendingQuestionsForTests()
  resetPanePreparationForTests()
  resetEnvironmentsForTests()
  useSessionReads.setState({ marks: {} })
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: [{ paneId: 'p1', sessionId: 'ses_a' }] })
  useBoardAttentionStore.getState().hydrate({})
  useBoardStatusStore.getState().publish({})
})
afterEach(() => {
  cleanup()
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  useEnvironments.setState({ environments: [environment('local', 'stopped')] })
})

function mount(overrides: Partial<EngineSession> = {}) {
  const engine = engineFixture({ sessions, historyInfo: { ses_a: { total: 0, hasMore: false } }, ...overrides })
  const view = (value: EngineSession) => (
    <BoardHarness engine={value}>
      <BoardActivityController />
      <BoardView />
      <BoardAttentionSection labelFor={() => 'Backend API'} goBoard={vi.fn()} onNavigate={vi.fn()} />
    </BoardHarness>
  )
  const { rerender } = render(view(engine))
  const apply = (...actions: TimelineAction[]) => act(() => { for (const action of actions) engine.runtime.getState().dispatch(action) })
  return {
    apply,
    say: (name: string, payload: Record<string, unknown> = {}) => apply(engineEventAction({ type: 'event', event: name, payload: { session_id: 'ses_a', ...payload } }, NOW)!),
    update: (next: Partial<EngineSession>) => rerender(view({ ...engine, ...next })),
  }
}

const bell = () => screen.queryByRole('region', { name: 'Pendientes del board' })
const pane = () => screen.getByRole('region', { name: 'Backend API' })
const count = (name: string) => screen.queryByTestId(`count-${name}`)?.textContent ?? null
const fold = (collapsed: boolean, width: number) => act(() => {
  canvasWidth = width
  useBoardStore.getState().setCollapsed('p1', collapsed)
  for (const [callback, nodes] of [...watched]) if (nodes.some((node) => node.classList.contains('board-canvas'))) callback()
})

/** What each place says of the only pane: its state, why, what is unread and what it asks. */
function everywhere() {
  fold(false, 1_200)
  const status = within(pane()).getByTestId('pane-status')
  const open = {
    kind: pane().dataset.status, label: status.textContent, hint: status.title, unread: within(pane()).queryByTestId('pane-unread')?.textContent ?? null,
    asks: within(pane()).queryByRole('status', { name: /pendiente/ })?.textContent ?? null,
  }
  fold(true, 1_200)
  expect(pane().dataset.variant).toBe('column')
  const column = {
    kind: pane().dataset.status, unread: pane().dataset.unread ?? null, line: within(pane()).queryByTestId('pane-column-result')?.textContent ?? null,
    text: pane().textContent!, asks: within(pane()).queryAllByRole('button', { name: /^(Permitir|Denegar)/ }).length,
  }
  fold(true, 0)
  expect(pane().dataset.variant).toBe('strip')
  const strip = {
    kind: pane().dataset.status, title: within(pane()).getByRole('button', { name: 'Expandir «Backend API»' }).title,
    unread: within(pane()).queryByRole('status', { name: /sin leer/i })?.textContent ?? null, asks: within(pane()).queryByRole('status', { name: /pendiente/ })?.textContent ?? null,
  }
  const kinds = new Set([open.kind, column.kind, strip.kind])
  expect([...kinds]).toHaveLength(1)
  return {
    kind: open.kind, open, column, strip,
    bar: { working: count('working'), needsYou: count('needs-you'), unread: count('unread') },
    bell: bell()?.querySelector('li')?.textContent ?? null,
  }
}

function peek() {
  fireEvent.keyDown(within(pane()).getByRole('button', { name: 'Expandir «Backend API»' }), { key: ' ', code: 'Space' })
  return screen.getByTestId('pane-peek')
}

const answered = (turn: string, text: string): Array<[string, Record<string, unknown>]> => [
  ['turn.started', { turn_id: turn }],
  ['model.content.completed', { turn_id: turn, model_call_id: `m_${turn}`, output_kind: 'final', content: text, activity_seq: 1 }],
  ['turn.completed', { turn_id: turn }],
]

it('an error: every place says it failed and why, and the answer of before is not passed off as its result', () => {
  const { say } = mount()
  for (const [name, payload] of answered('t1', 'Migré los pagos.')) say(name, payload)
  act(() => useBoardAttentionStore.getState().markAllSeen())
  say('turn.started', { turn_id: 't2' })
  say('turn.failed', { turn_id: 't2', error: { message: 'HTTP 402', code: 'MODEL_ERROR', details: { provider_error_code: 'QUOTA_EXHAUSTED', provider_alias: 'local', model: 'main' } } })

  const cause = 'local no tiene cuota ni créditos para seguir con main.'
  const said = everywhere()
  expect(said.kind).toBe('failed')
  expect(said.open).toMatchObject({ label: 'Falló', hint: cause, unread: 'Nuevo' })
  expect(said.column.line).toBe(`${cause}Nuevo`)
  expect(said.column.text).not.toContain('Migré los pagos')
  expect(said.strip.title).toContain(`Falló · ${cause}`)
  expect(said.strip.unread).toBe('1')
  expect(said.bar).toEqual({ working: null, needsYou: null, unread: '1 con resultados sin leer' })
  expect(said.bell).toBe('Backend API1')

  const card = peek()
  expect(card.querySelector('.pane-peek-response')!.textContent).toBe(`${cause}Respuesta anteriorMigré los pagos.`)
  expect(within(card).getByRole('button', { name: 'Ver fallo' })).toBeTruthy()
})

it('a history that could not be read is not «no activity», and what is unread out of sight has no number', async () => {
  const { say, update } = mount({ historyPhases: { ses_a: 'error' }, historyInfo: {} })
  // Without folding it meanwhile: that changes the page, and `waitFor` looks again at every change.
  await waitFor(() => expect(pane().dataset.status).toBe('unavailable'))
  const unread = everywhere()
  expect(unread).toMatchObject({ kind: 'unavailable', open: { label: 'No disponible', hint: 'No se pudo cargar la conversación.' } })
  expect(unread.column.text).toContain('No disponible')
  expect(unread.column.text).not.toContain('Sin actividad')
  expect(unread.strip.title).toContain('No se pudo cargar la conversación.')

  // A page of it is loaded, and its Rinari says that a later result is unread.
  update({ historyPhases: { ses_a: 'loaded' }, historyInfo: { ses_a: { total: 80, hasMore: true } } })
  for (const [name, payload] of answered('t1', 'Listo.')) say(name, payload)
  act(() => {
    useBoardAttentionStore.getState().markAllSeen()
    useSessionReads.setState({ marks: { ses_a: { readSeq: 4, resultSeq: 90, unread: true } } })
  })
  const said = everywhere()
  expect(said.open.unread).toBe('Nuevo')
  expect(said.column.unread).toBe('true')
  expect(said.column.line).toBe('Listo.Nuevo')
  expect(said.strip.unread).toBe('•')
  expect(said.bar.unread).toBe('1 con resultados sin leer')
  expect(said.bell).toBe('Backend APINuevo')
})

it('read in another window or on the phone: nobody here says it is unread', () => {
  const { say } = mount()
  for (const [name, payload] of answered('t1', 'Listo.')) say(name, payload)
  expect(everywhere()).toMatchObject({ kind: 'done', open: { unread: 'Nuevo' }, strip: { unread: '1' }, bar: { unread: '1 con resultados sin leer' }, bell: 'Backend API1' })
  act(() => useSessionReads.setState({ marks: { ses_a: { readSeq: 9, resultSeq: 9, unread: false } } }))
  expect(everywhere()).toMatchObject({ kind: 'done', open: { unread: null }, column: { unread: null, line: 'Listo.' }, strip: { unread: null }, bar: { unread: null }, bell: null })
})

it('a cancellation: it is being cancelled until it ends, and then nothing of before counts as its result', () => {
  const { say, apply } = mount()
  for (const [name, payload] of answered('t1', 'Primera respuesta.')) say(name, payload)
  act(() => useBoardAttentionStore.getState().markAllSeen())
  say('turn.started', { turn_id: 't2' })
  apply({ type: 'turn/cancelling', sessionId: 'ses_a' })
  expect(everywhere()).toMatchObject({ kind: 'cancelling', open: { label: 'Cancelando…' }, bar: { working: '1 trabajando' }, bell: null })
  say('turn.cancelled', { turn_id: 't2' })
  const said = everywhere()
  expect(said).toMatchObject({ kind: 'cancelled', open: { label: 'Cancelado', unread: null }, column: { line: null, unread: null }, strip: { unread: null }, bar: { working: null, unread: null }, bell: null })
  expect(said.column.text).toContain('Cancelado')
  expect(peek().querySelector('.pane-peek-response')!.textContent).toBe('CanceladoRespuesta anteriorPrimera respuesta.')
})

it('a permission answered in another window: it stops asking for it everywhere', () => {
  const { say } = mount()
  say('turn.started', { turn_id: 't1' })
  say('approval.requested', { turn_id: 't1', approval_id: 'ap_1', capability: 'shell.exec', target: 'git push', risk: 'high', description: 'git push', choices: ['deny', 'allow_once'] })
  expect(everywhere()).toMatchObject({ kind: 'needs_you', open: { asks: '1' }, column: { asks: 2 }, strip: { asks: '1' }, bar: { needsYou: '1 te necesita' }, bell: 'Backend API1' })
  say('approval.resolved', { turn_id: 't1', approval_id: 'ap_1', decision: 'allow_once' })
  expect(everywhere()).toMatchObject({ kind: 'working', open: { asks: null }, column: { asks: 0 }, strip: { asks: null }, bar: { working: '1 trabajando', needsYou: null }, bell: null })
})

it('its server stops answering: what ran is not confirmed, it neither fails nor asks for what cannot be answered', async () => {
  rememberSessionEngine('ses_a', 'srv_1')
  const server = (state: EnvironmentView['state']) => act(() => useEnvironments.setState({ environments: [environment('local', 'ready'), environment('srv_1', state, 'Taller')] }))
  server('ready')
  const { say } = mount()
  say('turn.started', { turn_id: 't1' })
  expect(everywhere()).toMatchObject({ kind: 'working', bar: { working: '1 trabajando' } })
  // Lost, and being recovered.
  server('degraded')
  const lost = everywhere()
  expect(lost).toMatchObject({ kind: 'unconfirmed', open: { label: 'Sin confirmar', hint: 'Se perdió la conexión: no se sabe si sigue trabajando.' }, bar: { working: null }, bell: null })
  expect(lost.column.text).toContain('Sin confirmar')

  // One that waited for an answer is still known, and cannot be answered now.
  server('ready')
  say('approval.requested', { turn_id: 't1', approval_id: 'ap_1', capability: 'shell.exec', target: 'git push', risk: 'high', description: 'git push', choices: ['deny', 'allow_once'] })
  server('failed')
  expect(everywhere()).toMatchObject({ kind: 'unconfirmed', open: { asks: null }, column: { asks: 0 }, strip: { asks: null }, bar: { needsYou: null }, bell: 'Backend APISin confirmar1' })
  server('ready')
  expect(everywhere()).toMatchObject({ kind: 'needs_you', column: { asks: 2 }, bell: 'Backend API1' })
})
