// @vitest-environment jsdom
// Plan 0.4.0 #55: los planes de la conversación y su vista en el panel lateral.
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { chooseOption } from '../../test/select'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import type { TurnTimeline } from '../activity/types'
import { parsePlan, sessionPlans } from './planModel'
import PlanView from './PlanView'
import { BoardHarness, engineFixture, sessionFixture } from '../board/testUtils'

const PLAN = [
  '# Tarjetas regalo: venta en caja',
  '',
  'Vender tarjetas desde la caja y guardar el saldo.',
  '',
  '## Pasos',
  '1. Crear el modelo `GiftCard`.',
  '2. Añadir **POST /api/tarjetas**.',
  '3. Pantalla de venta.',
  '',
  '## Pruebas',
  '- Saldo inicial correcto.',
].join('\n')

const plan = (turnId: string, startedAt: number, content = PLAN): TurnTimeline => ({
  turnId, sessionId: 's1', mode: 'plan', status: 'completed', startedAt, completedAt: startedAt + 10, userMessage: 'Planea',
  items: [{ id: `model:${turnId}`, type: 'model', activitySeq: 1, occurredAt: startedAt + 5, modelCallId: turnId, status: 'completed', content, outputKind: 'final' }],
})

afterEach(cleanup)

it('lee el título, los pasos, el resumen y las secciones sin inventar', () => {
  const parsed = parsePlan(PLAN)
  expect(parsed.title).toBe('Tarjetas regalo: venta en caja')
  expect(parsed.steps).toEqual(['Crear el modelo GiftCard.', 'Añadir POST /api/tarjetas.', 'Pantalla de venta.'])
  expect(parsed.summary).toBe('Vender tarjetas desde la caja y guardar el saldo.')
  expect(parsed.sections.map((section) => section.title)).toEqual([null, 'Pasos', 'Pruebas'])
  // El título no se repite dentro.
  expect(parsed.sections[0]!.body).not.toContain('# Tarjetas')
  expect(parsePlan('Solo una línea sin lista').steps).toEqual([])
})

it('solo cuentan los turnos PLAN terminados, el más reciente primero', () => {
  const build: TurnTimeline = { ...plan('t3', 3000), mode: 'build' }
  const running: TurnTimeline = { ...plan('t4', 4000), status: 'running' }
  expect(sessionPlans({ t1: plan('t1', 1000), t2: plan('t2', 2000), t3: build, t4: running }).map((entry) => entry.turnId)).toEqual(['t2', 't1'])
})

function loaded(turns: Array<{ id: string; at: string; content: string }>) {
  const engine = engineFixture({ sessions: [sessionFixture('s1', 'Plan')], activeSession: 's1' })
  engine.runtime.getState().dispatch({
    type: 'timeline/loaded',
    sessionId: 's1',
    turns: turns.map((turn, index) => ({ turn_id: turn.id, session_id: 's1', turn_index: index + 1, mode: 'plan', status: 'completed', started_at: turn.at, completed_at: turn.at, user_message: 'Planea', final_response: turn.content, items: [] })),
  } as never)
  return engine
}

it('la vista enseña el último plan con sus pasos y deja elegir los anteriores', async () => {
  const engine = loaded([
    { id: 't1', at: '2026-10-16T10:00:00Z', content: ['# Primer plan', '', '1. Uno', '2. Dos'].join('\n') },
    { id: 't2', at: '2026-10-16T11:00:00Z', content: PLAN },
  ])
  render(<BoardHarness engine={engine}><PlanView sessionId="s1" /></BoardHarness>)
  const view = await screen.findByTestId('plan-view')
  expect(view.dataset.turnId).toBe('t2')
  expect(within(view).getByRole('heading', { name: 'Tarjetas regalo: venta en caja' })).toBeTruthy()
  expect(within(view).getByRole('region', { name: '3 pasos' })).toBeTruthy()
  expect(within(view).getByRole('button', { name: 'Implementar plan' })).toBeTruthy()
  await chooseOption(within(view).getByRole('button', { name: 'Plan' }), /^Plan de las/)
  expect(screen.getByTestId('plan-view').dataset.turnId).toBe('t1')
  // Un plan anterior no se implementa desde aquí: solo el último.
  expect(screen.queryByRole('button', { name: 'Implementar plan' })).toBeNull()
})

it('sin planes lo dice', () => {
  render(<I18nProvider lang="es"><PlanView sessionId="s1" /></I18nProvider>)
  expect(screen.getByText('Esta conversación todavía no tiene un plan.')).toBeTruthy()
})

it('la tarjeta del chat es compacta: título, pasos a la vista y «Ver plan» abre el panel', async () => {
  const { default: PlanCard } = await import('./PlanCard')
  const { ReadTrackingContext } = await import('../board/useResultVisibility')
  const { resetSessionDockForTests, useSessionDockStore } = await import('../../stores/sessionDock')
  resetSessionDockForTests()
  const long = ['# Migración', '', '1. Uno', '2. Dos', '3. Tres', '4. Cuatro', '5. Cinco', '6. Seis'].join('\n')
  render(
    <I18nProvider lang="es">
      <ReadTrackingContext.Provider value={{ sessionId: 's1', visible: true }}>
        <PlanCard content={long} actions={<button type="button">Implementar plan</button>} />
      </ReadTrackingContext.Provider>
    </I18nProvider>,
  )
  const card = screen.getByRole('region', { name: 'Plan propuesto' })
  expect(within(card).getByRole('heading', { name: 'Migración' })).toBeTruthy()
  expect(within(card).getByText('6 pasos')).toBeTruthy()
  expect(within(card).getByText('Cuatro')).toBeTruthy()
  expect(within(card).queryByText('Cinco')).toBeNull()
  expect(within(card).getByText('y 2 pasos más')).toBeTruthy()
  await userEvent.click(within(card).getByRole('button', { name: 'Ver plan' }))
  expect(useSessionDockStore.getState().layoutFor('s1').views).toEqual(['plan'])
})

it('un ajuste es la versión siguiente de su plan, y la vista resalta lo que cambió', async () => {
  const v1 = plan('t1', 1000)
  const v2: TurnTimeline = {
    ...plan('t2', 2000, ['# Tarjetas regalo: venta en caja', '', '1. Crear el modelo GiftCard.', '2. Usar la tabla existente.', '3. Pantalla de venta.'].join('\n')),
    origin: { kind: 'user', source: 'plan_adjust', plan_turn_id: 't1', comment: 'usa la tabla existente' },
  }
  const plans = sessionPlans({ t1: v1, t2: v2 })
  expect(plans.map((entry) => [entry.turnId, entry.version])).toEqual([['t2', 2], ['t1', 1]])
  expect(plans[0]!.comment).toBe('usa la tabla existente')
})

it('«Ajustar» abre un campo en la tarjeta y arranca el turno por su origen, sin burbuja', async () => {
  const { engineApi } = await import('../../services/engine')
  const start = vi.spyOn(engineApi, 'startPlanTurn').mockResolvedValue({ status: 'started', turn_id: 't9', session_id: 's1' })
  const { default: PlanAdjust } = await import('./PlanAdjust')
  render(<I18nProvider lang="es"><PlanAdjust sessionId="s1" planTurnId="t1" /></I18nProvider>)
  await userEvent.click(screen.getByRole('button', { name: 'Ajustar' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Qué cambiar del plan' }), 'quita la migración{Enter}')
  expect(start).toHaveBeenCalledWith('s1', { kind: 'user', source: 'plan_adjust', plan_turn_id: 't1', comment: 'quita la migración' })
  start.mockRestore()
})

it('implementar o ajustar un plan se ve como separador, no como un mensaje del dueño', async () => {
  const { default: MessageBubble } = await import('../../components/MessageBubble')
  const { rerender } = render(<I18nProvider lang="es"><MessageBubble message={{ id: 'm1', role: 'user', createdAt: 0, content: '', origin: { kind: 'user', source: 'plan_implement', plan_turn_id: 't1', plan_title: 'Tarjetas regalo' } }} /></I18nProvider>)
  expect(screen.getByTestId('plan-separator').textContent).toBe('Implementando el plan · Tarjetas regalo')
  rerender(<I18nProvider lang="es"><MessageBubble message={{ id: 'm2', role: 'user', createdAt: 0, content: '', origin: { kind: 'user', source: 'plan_adjust', plan_turn_id: 't1', comment: 'usa la tabla' } }} /></I18nProvider>)
  expect(screen.getByTestId('plan-separator').textContent).toBe('Ajuste del plan: usa la tabla')
  expect(screen.queryByTestId('user-message-bubble')).toBeNull()
})

it('H-19: lo que cuelga de un paso (sublista, párrafo sangrado) va con ese paso', () => {
  const parsed = parsePlan([
    '# Migrar el informe',
    '',
    '1. Copiar las columnas sin cambiar el formato:',
    '   - fecha',
    '   - importe',
    '2. Validar los totales.',
    '',
    '   Si no cuadran, parar y avisar.',
    '3. Publicar.',
    '',
    'Notas finales del plan.',
  ].join('\n'))
  expect(parsed.steps).toEqual(['Copiar las columnas sin cambiar el formato:', 'Validar los totales.', 'Publicar.'])
  expect(parsed.stepDetails).toEqual(['- fecha\n- importe', 'Si no cuadran, parar y avisar.', ''])
})

it('H-19: una sublista pegada a la izquierda o numerada más adentro no cuenta como pasos', () => {
  const parsed = parsePlan([
    '1. Preparar:',
    '- datos',
    '- permisos',
    '2. Ejecutar:',
    '    1. primero',
    '    2. después',
    '',
    '- una viñeta suelta al final',
  ].join('\n'))
  expect(parsed.steps).toEqual(['Preparar:', 'Ejecutar:'])
  expect(parsed.stepDetails[0]).toBe('- datos\n- permisos')
  expect(parsed.stepDetails[1]).toBe('1. primero\n2. después')
})

it('H-19: tras una línea en blanco, una viñeta a la izquierda es del paso si después viene otro', () => {
  const parsed = parsePlan(['1. Uno:', '', '- a', '- b', '', '2. Dos'].join('\n'))
  expect(parsed.steps).toEqual(['Uno:', 'Dos'])
  expect(parsed.stepDetails).toEqual(['- a\n- b', ''])
})

it('H-19: las viñetas bajo «Pasos» también llevan lo suyo', () => {
  const parsed = parsePlan(['## Pasos', '- Revisar:', '  - tests', '- Subir', '', '## Riesgos', '- Ninguno'].join('\n'))
  expect(parsed.steps).toEqual(['Revisar:', 'Subir'])
  expect(parsed.stepDetails).toEqual(['- tests', ''])
})

it('H-19: la tarjeta del plan enseña la sublista de un paso', async () => {
  const { default: PlanCard } = await import('./PlanCard')
  render(<I18nProvider lang="es"><PlanCard content={'# Plan\n\n1. Copiar sin cambiar el formato:\n   - fecha\n   - importe\n2. Validar.'} /></I18nProvider>)
  const detail = screen.getByTestId('plan-step-detail')
  expect(within(detail).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['fecha', 'importe'])
  expect(screen.getByTestId('plan-card').querySelectorAll('.plan-card-steps > li')).toHaveLength(2)
})
