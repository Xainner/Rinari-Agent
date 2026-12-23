// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineEventMsg, ScheduledRun, ScheduledTask } from '../../services/engine'
import { chooseOption, optionNames } from '../../test/select'

let emit: (event: EngineEventMsg) => void = () => {}
vi.mock('../../services/engine', () => ({
  engineApi: {
    scheduleList: vi.fn(),
    scheduleGet: vi.fn(),
    scheduleCreate: vi.fn(async () => ({})),
    scheduleUpdate: vi.fn(async () => ({})),
    scheduleDelete: vi.fn(async () => ({ deleted: true })),
    scheduleRunNow: vi.fn(async () => ({})),
    scheduleSeen: vi.fn(async () => ({})),
    scheduleRuns: vi.fn(),
    scheduleRunGet: vi.fn(),
    scheduleDeliveryRetry: vi.fn(),
    scheduleDeliveryConfirm: vi.fn(),
    schedulePreview: vi.fn(),
    scheduleGrant: vi.fn(async () => ({})),
    agencyAgent: vi.fn(async () => { throw new Error('unknown') }),
    sessionGet: vi.fn(async () => { throw new Error('unknown') }),
  },
  onEngineEvent: vi.fn(async (listener: (event: EngineEventMsg) => void) => {
    emit = listener
    return () => {}
  }),
  commandMessage: (error: unknown) => String((error as { message?: string })?.message ?? error),
}))
const engineCan = vi.hoisted(() => ({ value: {} as Record<string, boolean> }))
vi.mock('../engine/EngineContext', () => ({
  useOptionalEngineData: () => ({ status: { capabilities: engineCan.value } }),
  useEngineData: () => ({
    projects: [{ id: 'prj_1', name: 'Rinari CLI', permission_profile: 'read-only' }],
    models: [{ id: 'mdl_1', alias: 'main', saved: true }],
  }),
}))
const toasts = vi.hoisted(() => ({ calls: [] as Array<{ kind: string; title: string; options?: { action?: { label: string; onClick: () => void } } }> }))
vi.mock('sonner', () => {
  const make = (kind: string) => (title: string, options?: never) => toasts.calls.push({ kind, title, options })
  return { toast: Object.assign(make('info'), { info: make('info'), success: make('success'), error: make('error'), warning: make('warning') }) }
})
const sent = vi.hoisted(() => ({ notifications: [] as Array<{ title: string; body: string; needsYou?: boolean; target?: Record<string, unknown> }>, support: { canSend: true } }))
vi.mock('../../services/notifications', () => ({
  notificationSupport: sent.support,
  sendSystemNotification: vi.fn(async (notification) => { sent.notifications.push(notification); return true }),
}))

import { I18nProvider } from '../../i18n'
import { engineApi } from '../../services/engine'
import { setPlatformForTests } from '../../platform'
import { createTestBridge } from '../../platform/testBridge'
import * as capabilities from '../engine/capabilities'
import { useAgencyStore } from '../../stores/agency'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import ScheduleForm from './ScheduleForm'
import ScheduleNotifier from './ScheduleNotifier'
import SchedulesView from './SchedulesView'
import { resetMissedRunsForTests } from './missedRuns'
import { isSeenOwed, sayRunSeen } from './seenRuns'
import { refreshWindowAttentionForTests } from '../../hooks/useWindowAttention'
import { describeSchedule, draftProblem, emptyDraft, formatWhen, runOutcome, runTone, useScheduleForm } from './scheduleModel'
import { reloadNotificationCenterForTests, resetNotificationCenterForTests, useNotificationCenter } from '../../stores/notificationCenter'
import { resetNotificationPrefsForTests } from '../../stores/notificationPrefs'
import { translate } from '../../i18n'

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)

function task(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: 'sch_1',
    name: 'Resumen diario',
    kind: 'agent',
    schedule: { kind: 'daily', time: '08:30' },
    prompt: 'Resume los cambios de ayer.',
    project_id: 'prj_1',
    mode: 'build',
    model: null,
    skills: [],
    grants: [{ capability: 'shell.exec', target: null }],
    enabled: true,
    next_run_at: 1_790_000_000,
    created_at: 1,
    updated_at: 1,
    description: 'daily at 08:30',
    last_run: null,
    ...overrides,
  }
}

function run(overrides: Partial<ScheduledRun> = {}): ScheduledRun {
  return {
    id: 'run_1', task_id: 'sch_1', status: 'completed', trigger: 'schedule', scheduled_for: 1_789_900_000,
    started_at: 1_789_900_001, finished_at: 1_789_900_100, session_id: 'ses_run', turn_id: 'turn_1',
    summary: 'Todo en orden.', reason: null, ...overrides,
  }
}

beforeEach(() => {
  toasts.calls.length = 0
  sent.notifications.length = 0
  useScheduleForm.setState({ open: null })
  resetNotificationCenterForTests()
  resetNotificationPrefsForTests()
  sent.support.canSend = true
  resetMissedRunsForTests()
  vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [task()], now: 0 })
  vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [run(), run({ id: 'run_0', status: 'skipped', reason: 'missed', session_id: null, summary: null })] })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useUIStore.getState().goChat()
})

const wrap = (node: React.ReactNode) => render(<I18nProvider lang="es">{node}</I18nProvider>)
/** Where the task screen stands: the task it goes to, in which environment. */
const screenAt = () => ({ view: useUIStore.getState().view, task: useUIStore.getState().scheduleFocus, engine: useEnvironments.getState().settingsEngine })

it('describes schedules in the owner language and checks drafts before sending', () => {
  expect(describeSchedule({ kind: 'weekly', days: [0, 1, 2, 3, 4], time: '08:30' }, t, 'es')).toBe('De lunes a viernes a las 08:30')
  expect(describeSchedule({ kind: 'weekly', days: [0, 2], time: '07:05' }, t, 'es')).toBe('Lun, Mié a las 07:05')
  expect(describeSchedule({ kind: 'interval', minutes: 120 }, t, 'es')).toBe('Cada 2 h')
  expect(draftProblem({ ...emptyDraft(), name: 'x' }, t)).toBe('Di qué debe hacer Rinari.')
  // Sin mínimo de 5 minutos (22-oct): 2 minutos y 30 segundos valen; solo el piso del programador.
  expect(draftProblem({ ...emptyDraft(), name: 'x', prompt: 'y', schedule: { kind: 'interval', minutes: 2 } }, t)).toBeNull()
  expect(draftProblem({ ...emptyDraft(), name: 'x', prompt: 'y', schedule: { kind: 'interval', seconds: 30 } }, t)).toBeNull()
  expect(draftProblem({ ...emptyDraft(), name: 'x', prompt: 'y', schedule: { kind: 'interval', seconds: 3 } }, t)).toBe('El intervalo mínimo es de 5 segundos.')
  expect(describeSchedule({ kind: 'interval', seconds: 30 }, t, 'es')).toBe('Cada 30 s')
  expect(describeSchedule({ kind: 'interval', minutes: 1 }, t, 'es')).toBe('Cada 1 min')
  expect(runTone('blocked')).toBe('warn')
})

it('a run whose result never got where it goes is not «Completada»', async () => {
  const lost = 'not delivered: its team no longer exists'
  expect(runOutcome({ status: 'completed', reason: lost })).toBe('undelivered')
  expect(runOutcome({ status: 'completed', reason: `${lost} (the folder has more than 5000 files: only the first 5000 are watched)` })).toBe('undelivered')
  // Posted: it got there, though it woke nobody (a text may hold words with «@» that name no one).
  expect(runOutcome({ status: 'completed', reason: 'not delivered: posted, but not woken: types (unknown_name)' })).toBe('completed')
  expect(runOutcome({ status: 'completed', reason: null })).toBe('completed')
  expect(runOutcome({ status: 'failed', reason: lost })).toBe('failed')

  const last = run({ reason: lost })
  vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [task({ last_run: last })], now: 0 })
  vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task({ last_run: last }), runs: [last, run({ id: 'run_0' })] })
  wrap(<SchedulesView onOpenSession={() => {}} />)
  // In the list and in its history, where the one before it did arrive.
  await waitFor(() => expect(screen.getAllByText('Sin entregar')).toHaveLength(2))
  expect(screen.getAllByText('Completada')).toHaveLength(1)
  expect(screen.getByText('No se entregó: su equipo ya no existe.')).toBeTruthy()
})

it('a reason cut at two lines is whole on hover: the file it asked for is at its end', async () => {
  const wanted = 'fs.write: D:\\Informes de ventas\\2026\\diciembre\\resumen final del mes.xlsx'
  vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [run({ status: 'blocked', reason: `nobody answered in time: ${wanted}`, summary: null })] })
  wrap(<SchedulesView onOpenSession={() => {}} />)
  const told = `Nadie respondió a tiempo el permiso que pedía: ${wanted}`
  expect((await screen.findByText(told)).title).toBe(told)
})

it('lists tasks with their history and opens the conversation of a run', async () => {
  const onOpenSession = vi.fn()
  wrap(<SchedulesView onOpenSession={onOpenSession} />)
  expect(await screen.findByRole('heading', { name: 'Resumen diario' })).toBeTruthy()
  expect(screen.getAllByText('Cada día a las 08:30').length).toBeGreaterThan(0)
  expect(await screen.findByText('Todo en orden.')).toBeTruthy()
  expect(screen.getByText('Rinari no estaba en marcha a su hora.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Abrir conversación/ }))
  expect(onOpenSession).toHaveBeenCalledWith('ses_run', 'local')
  fireEvent.click(screen.getByRole('button', { name: /Probar ahora/ }))
  await waitFor(() => expect(engineApi.scheduleRunNow).toHaveBeenCalledWith('sch_1', 'local'))
  fireEvent.click(screen.getByRole('switch', { name: 'Activar Resumen diario' }))
  await waitFor(() => expect(engineApi.scheduleUpdate).toHaveBeenCalledWith('sch_1', { enabled: false }, 'local'))
})

describe('opened from a notice about a task', () => {
  const environment = (engine: string, name: string | null = null) => ({ engine, name, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state: 'ready', environmentId: null, capabilities: {} }) as EnvironmentView
  const other = task({ id: 'sch_2', name: 'Copia nocturna' })
  const heading = (name: string) => screen.findByRole('heading', { level: 2, name })
  beforeEach(() => useEnvironments.setState({ environments: [environment('local'), environment('srv', 'Estudio')] }))
  afterEach(() => useEnvironments.setState({ environments: [environment('local')] }))

  it('shows that task, in the environment that has it, and all it does goes there', async () => {
    vi.mocked(engineApi.scheduleList).mockImplementation(async (engine) => ({ tasks: engine === 'srv' ? [task(), other] : [task({ name: 'La de este equipo' })], now: 0 }))
    const onOpenSession = vi.fn()
    useUIStore.getState().openSchedule('sch_2', 'srv')
    wrap(<><SchedulesView onOpenSession={onOpenSession} /><ScheduleForm /></>)
    expect(await heading('Copia nocturna')).toBeTruthy()
    expect(screen.getByTestId('environment-badge').textContent).toBe('Estudio')
    expect(screen.queryByText('La de este equipo')).toBeNull()
    expect(engineApi.scheduleGet).toHaveBeenLastCalledWith('sch_2', 'srv')
    fireEvent.click(await screen.findByRole('button', { name: /Abrir conversación/ }))
    expect(onOpenSession).toHaveBeenCalledWith('ses_run', 'srv')
    fireEvent.click(screen.getByRole('button', { name: /Probar ahora/ }))
    await waitFor(() => expect(engineApi.scheduleRunNow).toHaveBeenCalledWith('sch_2', 'srv'))

    // What is being edited is saved where it lives, whatever is opened meanwhile.
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }))
    await screen.findByLabelText('Nombre')
    act(() => useUIStore.getState().openSchedule('sch_1', 'local'))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar', hidden: true }))
    await waitFor(() => expect(engineApi.scheduleUpdate).toHaveBeenCalledWith('sch_2', expect.objectContaining({ name: 'Copia nocturna' }), 'srv'))
    // That other notice shows its own, and nothing of the server is left.
    expect(await heading('La de este equipo')).toBeTruthy()
    expect(screen.queryByTestId('environment-badge')).toBeNull()
    expect(screen.queryByText('Copia nocturna')).toBeNull()
    expect(toasts.calls.filter((call) => call.kind === 'info')).toEqual([])
  })

  it('one that is gone says so on the list, and only after reading it again', async () => {
    vi.mocked(engineApi.scheduleList).mockResolvedValueOnce({ tasks: [task()], now: 0 }).mockResolvedValueOnce({ tasks: [task(), other], now: 0 })
    useUIStore.getState().openSchedule('sch_2', 'local')
    wrap(<SchedulesView onOpenSession={() => {}} />)
    // Made after the list was asked for: it is there.
    expect(await heading('Copia nocturna')).toBeTruthy()
    expect(toasts.calls).toEqual([])
    act(() => useUIStore.getState().openSchedule('sch_gone', 'local'))
    await waitFor(() => expect(toasts.calls).toMatchObject([{ kind: 'info', title: 'La tarea ya no existe.' }]))
    expect(useUIStore.getState().scheduleFocus).toBeNull()
    expect(await heading('Resumen diario')).toBeTruthy()
  })

  it('a list that cannot be read does not say it is gone, and is read when its server answers', async () => {
    useEnvironments.setState({ environments: [environment('local'), { ...environment('srv', 'Estudio'), state: 'handshaking' }] })
    vi.mocked(engineApi.scheduleList).mockRejectedValueOnce(new Error('El núcleo de Rinari no está disponible.'))
    useUIStore.getState().openSchedule('sch_2', 'srv')
    wrap(<SchedulesView onOpenSession={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toBe('El núcleo de Rinari no está disponible.')
    expect(toasts.calls).toEqual([])
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [task(), other], now: 0 })
    act(() => useEnvironments.setState({ environments: [environment('local'), environment('srv', 'Estudio')] }))
    expect(await heading('Copia nocturna')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

it('a history that cannot be read says so and is tried again; what was read stays', async () => {
  vi.mocked(engineApi.scheduleGet).mockRejectedValueOnce(new Error('timeout'))
  wrap(<SchedulesView onOpenSession={() => {}} />)
  expect((await screen.findByRole('alert')).textContent).toContain('No se pudo leer su historial.')
  // Unknown is not «never»: it says nothing about whether it ran.
  expect(screen.queryByText('Todavía no se ha ejecutado.')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  expect(await screen.findByText('Todo en orden.')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()

  // It ran again, and this time the read fails: the runs it had are still there.
  vi.mocked(engineApi.scheduleGet).mockRejectedValueOnce(new Error('timeout'))
  vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [task({ last_run: run({ id: 'run_2' }) })], now: 0 })
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_1', run_id: 'run_2' } }))
  expect((await screen.findByRole('alert')).textContent).toContain('No se pudo leer su historial.')
  expect(screen.getByText('Todo en orden.')).toBeTruthy()
})

it('an answer only shows under the task that asked for it, however late it comes', async () => {
  const other = task({ id: 'sch_2', name: 'Copia nocturna' })
  vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [task(), other], now: 0 })
  const answers: Record<string, (runs: ScheduledRun[]) => void> = {}
  vi.mocked(engineApi.scheduleGet).mockImplementation((id) => new Promise((resolve) => {
    answers[id] = (runs) => resolve({ task: task({ id }), runs })
  }))
  wrap(<SchedulesView onOpenSession={() => {}} />)
  await waitFor(() => expect(answers.sch_1).toBeTypeOf('function'))
  // Not read yet is not «it has not run».
  expect(screen.getByText('Cargando su historial…')).toBeTruthy()
  expect(screen.queryByText('Todavía no se ha ejecutado.')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: /^Copia nocturna/ }))
  await waitFor(() => expect(answers.sch_2).toBeTypeOf('function'))
  await act(async () => answers.sch_2([run({ id: 'run_b', task_id: 'sch_2', summary: 'Copia hecha.' })]))
  expect(screen.getByText('Copia hecha.')).toBeTruthy()
  await act(async () => answers.sch_1([run({ summary: 'Resumen de ayer.' })]))
  expect(screen.queryByText('Resumen de ayer.')).toBeNull()
  expect(screen.getByText('Copia hecha.')).toBeTruthy()

  // Back to the first one: the other's history is not shown while its own arrives.
  fireEvent.click(screen.getByRole('button', { name: /^Resumen diario/ }))
  expect(screen.queryByText('Copia hecha.')).toBeNull()
})

it.each([
  ['agent', 'Tarea de Rinari'],
  ['reminder', 'Recordatorio'],
  ['command', 'Comando'],
  ['tool', 'Conector'],
  ['flow', 'Flujo'],
  // One this version does not know: a task, never a reminder.
  ['something_new', 'Tarea programada'],
])('a task of kind %s is called «%s»', async (kind, name) => {
  vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [task({ kind: kind as ScheduledTask['kind'] })], now: 0 })
  wrap(<SchedulesView onOpenSession={() => {}} />)
  const label = await screen.findByText('Tipo')
  expect(label.nextElementSibling?.textContent).toBe(name)
})

it('asks before deleting a task', async () => {
  wrap(<SchedulesView onOpenSession={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Eliminar Resumen diario' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(engineApi.scheduleDelete).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar' }))
  await waitFor(() => expect(engineApi.scheduleDelete).toHaveBeenCalledWith('sch_1', 'local'))
})

it('creates a weekly task with its grants', async () => {
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openNew())
  fireEvent.change(await screen.findByLabelText('Nombre'), { target: { value: 'Backup' } })
  fireEvent.change(screen.getByLabelText('Qué debe hacer Rinari'), { target: { value: 'Haz el backup' } })
  await chooseOption(screen.getByLabelText('Cuándo'), 'Algunos días de la semana')
  fireEvent.click(screen.getByRole('button', { name: 'Vie' }))
  fireEvent.change(screen.getByLabelText('Añadir'), { target: { value: 'shell.exec' } })
  fireEvent.click(screen.getByRole('button', { name: 'Añadir' }))
  fireEvent.click(screen.getByRole('button', { name: 'Crear tarea' }))
  await waitFor(() => expect(engineApi.scheduleCreate).toHaveBeenCalled())
  const sentTask = vi.mocked(engineApi.scheduleCreate).mock.calls[0][0]
  expect(sentTask).toMatchObject({
    name: 'Backup',
    kind: 'agent',
    schedule: { kind: 'weekly', days: [0, 1, 2, 3], time: '09:00' },
    grants: [{ capability: 'shell.exec', target: null }],
  })
  expect(useScheduleForm.getState().open).toBeNull()
})

it('a task runs in the project permissions unless it has its own; full access asks first (P-5)', async () => {
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openNew())
  fireEvent.change(await screen.findByLabelText('Nombre'), { target: { value: 'Limpieza' } })
  fireEvent.change(screen.getByLabelText('Qué debe hacer Rinari'), { target: { value: 'Borra temporales' } })
  const select = screen.getByTestId('schedule-permission')
  expect(select.dataset.value).toBe('')
  expect(await optionNames(select)).toContain('Los del proyecto (Proyecto)')
  await chooseOption(screen.getByLabelText('Proyecto'), 'Rinari CLI')
  expect(select.textContent).toBe('Los del proyecto (Solo lectura)')
  await chooseOption(select, 'Acceso completo')
  expect(select.dataset.value).toBe('')
  fireEvent.click(await screen.findByRole('button', { name: 'Activar acceso completo' }))
  await waitFor(() => expect(select.dataset.value).toBe('full-access'))
  fireEvent.click(screen.getByRole('button', { name: 'Crear tarea' }))
  await waitFor(() => expect(engineApi.scheduleCreate).toHaveBeenCalled())
  expect(vi.mocked(engineApi.scheduleCreate).mock.calls[0][0]).toMatchObject({ project_id: 'prj_1', permission_profile: 'full-access' })
})

it('shows the Engine refusal as is', async () => {
  vi.mocked(engineApi.scheduleCreate).mockRejectedValueOnce(new Error('INVALID_PARAMS: Unknown model: x'))
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openProposal({ ...emptyDraft(), name: 'X', prompt: 'Y', grants: [{ capability: 'shell.exec', target: null }] }))
  // A proposal never arrives with permissions.
  expect(screen.queryByText('shell.exec')).toBeNull()
  expect(screen.getByText('Tarea propuesta por Rinari')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Crear tarea' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'INVALID_PARAMS: Unknown model: x')
})

it('turns engine events into a proposal card, a needs-you alert and a reminder', async () => {
  const onOpenSession = vi.fn()
  wrap(<ScheduleNotifier onOpenSession={onOpenSession} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.proposed', payload: { proposal: { ...emptyDraft(), name: 'Resumen', prompt: 'p' }, session_id: 'ses_chat' } }))
  const proposal = toasts.calls.find((call) => call.title === 'Rinari propone una tarea: Resumen')
  act(() => proposal?.options?.action?.onClick())
  expect(useUIStore.getState().view).toBe('schedules')
  expect(useScheduleForm.getState().open).toMatchObject({ proposed: true, draft: { name: 'Resumen' } })

  act(() => emit({ type: 'event', event: 'schedule.run.needs_you', payload: { name: 'Backup', session_id: 'ses_run', reason: 'shell.exec: backup.ps1' } }))
  expect(toasts.calls.at(-1)).toMatchObject({ kind: 'warning', title: '«Backup» te necesita' })
  expect(sent.notifications.at(-1)).toMatchObject({ body: 'shell.exec: backup.ps1', target: { kind: 'session', sessionId: 'ses_run', engine: 'local' } })

  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_2', name: 'Agua', kind: 'reminder', status: 'completed', summary: 'Tomar agua' } }))
  // A reminder has no conversation: its click goes to its task.
  expect(sent.notifications.at(-1)).toMatchObject({ title: 'Agua', body: 'Tomar agua', target: { kind: 'schedules', taskId: 'sch_2', engine: 'local' } })
  const count = sent.notifications.length
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Agua', kind: 'reminder', status: 'skipped' } }))
  expect(sent.notifications).toHaveLength(count)
})

it('what a notice of a task names opens in its environment: its conversation or, without one, the task', async () => {
  const onOpenSession = vi.fn()
  wrap(<ScheduleNotifier onOpenSession={onOpenSession} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const finished = (payload: Record<string, unknown>) => act(() => emit({ type: 'event', engine: 'srv', event: 'schedule.run.completed', payload: { name: 'Informe', kind: 'agent', status: 'failed', reason: 'x', ...payload } }))
  finished({ task_id: 'sch_a', run_id: 'run_a', session_id: 'ses_a' })
  finished({ task_id: 'sch_b', run_id: 'run_b' })
  const chat = { kind: 'session', sessionId: 'ses_a', engine: 'srv' }
  const itsTask = { kind: 'schedules', taskId: 'sch_b', engine: 'srv' }
  expect(sent.notifications.map((notice) => notice.target)).toEqual([{ ...chat, runId: 'run_a' }, itsTask])
  await waitFor(() => expect(useNotificationCenter.getState().items.map((item) => item.target)).toEqual([itsTask, chat]))
  act(() => toasts.calls[0].options?.action?.onClick())
  expect(onOpenSession).toHaveBeenCalledWith('ses_a', 'srv')

  // «Ver» of one made in a chat of that environment.
  act(() => emit({ type: 'event', engine: 'srv', event: 'schedule.proposed', payload: { created: true, proposal: { ...emptyDraft(), name: 'Agua', prompt: 'p' }, task: task({ id: 'sch_c', name: 'Agua' }) } }))
  act(() => (toasts.calls.at(-1)?.options as { cancel?: { onClick: () => void } } | undefined)?.cancel?.onClick())
  expect(screenAt()).toEqual({ view: 'schedules', task: 'sch_c', engine: 'srv' })
  await waitFor(() => expect(useNotificationCenter.getState().items[0].target).toEqual({ kind: 'schedules', taskId: 'sch_c', engine: 'srv' }))
})

it('Settings → Notifications rules what a task says as it does for conversations; the bell keeps it all', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const day = (n: number) => act(() => {
    emit({ type: 'event', event: 'schedule.run.needs_you', payload: { task_id: 'sch_1', run_id: `ask_${n}`, name: 'Copia', reason: 'shell.exec: backup.ps1' } })
    emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_2', run_id: `agua_${n}`, name: 'Agua', kind: 'reminder', status: 'completed', summary: 'Tomar agua' } })
    emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_3', run_id: `fail_${n}`, name: 'Informe', kind: 'agent', status: 'failed', summary: 'Sin red' } })
  })
  const titles = () => toasts.calls.splice(0).map((call) => call.title)
  day(1)
  expect(titles()).toEqual(['«Copia» te necesita', 'Recordatorio: Agua', 'Informe: Falló'])

  // «Avisar cuando Rinari te necesita» off: only that one. The system's side of it is the service's.
  resetNotificationPrefsForTests({ needsYou: false })
  day(2)
  expect(titles()).toEqual(['Recordatorio: Agua', 'Informe: Falló'])
  expect(sent.notifications.filter((notice) => notice.needsYou).map((notice) => notice.title)).toEqual(['«Copia» te necesita', '«Copia» te necesita'])
  expect(sent.notifications.filter((notice) => !notice.needsYou).every((notice) => !notice.title.includes('te necesita'))).toBe(true)

  // «Avisos dentro de la app» off: none of the three, and each one is in the bell.
  resetNotificationPrefsForTests({ toasts: false })
  day(3)
  expect(titles()).toEqual([])
  await waitFor(() => expect(useNotificationCenter.getState().items.filter((item) => item.id.endsWith('_3')).map((item) => item.title).sort())
    .toEqual(['Informe: Falló', 'Recordatorio: Agua', '«Copia» te necesita']))

  // What the owner asked for carries «Deshacer»: that one is an answer, not a notice.
  act(() => emit({ type: 'event', event: 'schedule.proposed', payload: { created: true, proposal: { ...emptyDraft(), name: 'Agua', prompt: 'p' }, task: task({ name: 'Agua' }) } }))
  expect(titles()).toEqual(['Tarea programada: Agua'])
})

it('a reminder that could not interrupt says where it will stay when it is scheduled', async () => {
  const inApp = 'Sin notificaciones del sistema, en este equipo solo saldrá dentro de Rinari.'
  const inBell = 'Con los avisos apagados, en este equipo solo quedará en la campana.'
  const reminder = { ...emptyDraft(), kind: 'reminder' as const, name: 'Agua', prompt: 'Tomar agua' }
  const open = (draft: Parameters<ReturnType<typeof useScheduleForm.getState>['openProposal']>[0]) => {
    cleanup()
    useScheduleForm.getState().openProposal(draft)
    wrap(<ScheduleForm />)
  }
  open(reminder)
  expect(screen.queryByText(inApp)).toBeNull()

  resetNotificationPrefsForTests({ system: false })
  open(reminder)
  expect(screen.getByText(inApp)).toBeTruthy()
  // The owner silenced it: its «Avisos» already say so. And a task that works is not a reminder.
  open({ ...reminder, notify: 'none' })
  expect(screen.queryByText(inApp)).toBeNull()
  open({ ...reminder, kind: 'agent' })
  expect(screen.queryByText(inApp)).toBeNull()

  // A computer without system notifications is the same case.
  resetNotificationPrefsForTests()
  sent.support.canSend = false
  open(reminder)
  expect(screen.getByText(inApp)).toBeTruthy()
  resetNotificationPrefsForTests({ toasts: false })
  open(reminder)
  expect(screen.getByText(inBell)).toBeTruthy()

  // Most reminders are asked for in a chat: the notice that one was created says it too.
  cleanup()
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.proposed', payload: { created: true, proposal: reminder, task: task({ kind: 'reminder', name: 'Agua' }) } }))
  expect(toasts.calls.at(-1)).toMatchObject({ kind: 'success', title: 'Tarea programada: Agua', options: { description: expect.stringContaining(`. ${inBell}`) } })
})

/** A run the Engine skipped as late, recorded just now. */
const late = (overrides: Partial<ScheduledRun> = {}) => run({ status: 'skipped', reason: 'missed', session_id: null, summary: null, started_at: null, finished_at: Date.now() / 1000, ...overrides })
const missedAt = (at: number) => `Rinari no estaba en marcha a su hora: ${formatWhen(at, 'es')}.`

it('a run whose time went by with Rinari closed is told as a problem, with the time it was for', async () => {
  vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [late({ id: 'run_late', scheduled_for: 1_789_900_000 })] })
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', engine: 'srv', event: 'schedule.run.completed', payload: { task_id: 'sch_1', run_id: 'run_late', name: 'Resumen diario', kind: 'agent', status: 'skipped', reason: 'missed' } }))
  await waitFor(() => expect(toasts.calls.at(-1)).toMatchObject({ kind: 'warning', title: 'Resumen diario: Omitida', options: { description: missedAt(1_789_900_000) } }), { timeout: 3000 })
  // Its run is asked where it lives.
  expect(engineApi.scheduleGet).toHaveBeenCalledWith('sch_1', 'srv')
  const target = { kind: 'schedules', taskId: 'sch_1', engine: 'srv' }
  expect(sent.notifications).toEqual([{ title: 'Resumen diario: Omitida', body: missedAt(1_789_900_000), discreet: 'Resumen diario: Omitida', target }])
  await waitFor(() => expect(useNotificationCenter.getState().items).toMatchObject([{ id: 'run:srv:run_late', tone: 'warning', body: missedAt(1_789_900_000), target }]))
  act(() => toasts.calls.at(-1)?.options?.action?.onClick())
  expect(screenAt()).toEqual({ view: 'schedules', task: 'sch_1', engine: 'srv' })
})

it('a missed run follows the notices of its task, and the other skipped ones stay in the history', async () => {
  vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task({ notify: 'none' }), runs: [late({ id: 'run_quiet' })] })
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const skipped = (id: string, reason: string, notify: string) => act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_1', run_id: id, name: 'Resumen diario', kind: 'agent', status: 'skipped', reason, notify } }))
  skipped('run_nothing', 'nothing new', 'all')
  skipped('run_busy', 'previous_run_active', 'all')
  skipped('run_quiet', 'missed', 'none')
  await waitFor(() => expect(useNotificationCenter.getState().items.map((item) => item.id)).toEqual(['run:run_quiet']), { timeout: 3000 })
  expect(toasts.calls).toHaveLength(0)
  expect(sent.notifications).toHaveLength(0)
})

it('the ones the Engine recorded as it started, before this window listened, are told once and together', async () => {
  const missed = (id: string, name: string, overrides: Partial<ScheduledRun> = {}) => task({ id: `sch_${id}`, name, last_run: late({ id: `run_${id}`, ...overrides }) })
  vi.mocked(engineApi.scheduleList).mockResolvedValue({
    now: 0,
    tasks: [
      missed('a', 'Resumen'), missed('b', 'Copia'), missed('c', 'Informe'), missed('d', 'Limpieza'),
      // Told by the window before this one, and one that did run.
      missed('old', 'Antigua', { finished_at: performance.timeOrigin / 1000 - 3600 }),
      task({ id: 'sch_ok', name: 'Al día', last_run: run({ id: 'run_ok' }) }),
    ],
  })
  const view = wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(toasts.calls).toHaveLength(1), { timeout: 3000 })
  expect(toasts.calls[0]).toMatchObject({ kind: 'warning', title: '4 tareas no corrieron a su hora', options: { description: 'Resumen, Copia, Informe (+1)' } })
  // It names no one of them: its click opens the bell, that has them all.
  expect(sent.notifications).toEqual([{ title: '4 tareas no corrieron a su hora', body: 'Resumen, Copia, Informe (+1)', discreet: '4 tareas no corrieron a su hora', target: undefined }])
  // Each one has its own entry, with its own time.
  await waitFor(() => expect(useNotificationCenter.getState().items.map((item) => item.id).sort()).toEqual(['run:run_a', 'run:run_b', 'run:run_c', 'run:run_d']))

  // The event of one of them, or mounting again, does not repeat it.
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_a', run_id: 'run_a', name: 'Resumen', kind: 'agent', status: 'skipped', reason: 'missed' } }))
  view.unmount()
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await new Promise((resolve) => setTimeout(resolve, 700))
  expect(toasts.calls).toHaveLength(1)
})

it('a task the owner asked for is created at once, with undo, and lands in the bell', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.proposed', engine: 'srv', payload: {
    created: true, session_id: 'ses_chat', proposal: { ...emptyDraft(), name: 'Sacar la basura', prompt: 'p' },
    task: task({ id: 'sch_9', name: 'Sacar la basura', kind: 'reminder', schedule: { kind: 'once', at: '2026-09-24T22:23' } }),
  } }))
  const created = toasts.calls.find((call) => call.title === 'Tarea programada: Sacar la basura')
  expect(created?.kind).toBe('success')
  expect(useScheduleForm.getState().open).toBeNull()
  await waitFor(() => expect(useNotificationCenter.getState().items[0]).toMatchObject({ module: 'schedules', title: 'Tarea programada: Sacar la basura' }))
  act(() => created?.options?.action?.onClick())
  // In the environment that has it, whichever is in use.
  await waitFor(() => expect(engineApi.scheduleDelete).toHaveBeenCalledWith('sch_9', 'srv'))
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(0))
})

it('a rule an agent created is said as created, by whom, with undo, and is one Agency entry in the bell', async () => {
  vi.mocked(engineApi.agencyAgent).mockImplementation(async (_id, engine) => {
    if (engine !== 'srv') throw new Error('unknown agent')
    return { agent: { name: 'Emails', rinari_profile_id: 'work' }, sessions: [] } as never
  })
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const created = { type: 'event', event: 'schedule.proposed', engine: 'srv', payload: {
    created: true, session_id: 'ses_agent',
    proposal: { ...emptyDraft(), name: 'Correos', prompt: 'p', agent_id: 'agent_1' },
    task: task({ id: 'sch_9', name: 'Correos', agent_id: 'agent_1', project_id: null }),
  } } as const
  act(() => emit(created))
  await waitFor(() => expect(toasts.calls.find((call) => call.title === 'Emails creó la regla «Correos»')).toBeTruthy())
  // Nothing to approve: no proposal card, no «propone».
  expect(useScheduleForm.getState().open).toBeNull()
  expect(toasts.calls.some((call) => call.title.includes('propone'))).toBe(false)
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(1))
  // Its name and its profile are asked where the agent lives.
  expect(useNotificationCenter.getState().items[0]).toMatchObject({ id: 'created:sch_9', module: 'agency', profileId: 'work', target: { kind: 'agency-rules', agentId: 'agent_1', engine: 'srv' } })
  act(() => toasts.calls.find((call) => call.title === 'Emails creó la regla «Correos»')?.options?.action?.onClick())
  await waitFor(() => expect(engineApi.scheduleDelete).toHaveBeenCalledWith('sch_9', 'srv'))
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(0))
})

it('an agent rule from an Engine that only proposed it leaves no card to approve', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.proposed', payload: {
    session_id: 'ses_agent', proposal: { ...emptyDraft(), name: 'Correos', prompt: 'p', agent_id: 'agent_1' },
  } }))
  expect(toasts.calls).toHaveLength(0)
  expect(useScheduleForm.getState().open).toBeNull()
})

it('each bell entry belongs to the profile of its run, so the bell is per profile', async () => {
  const { resetSessionDirectoryForTests } = await import('../notifications/sessionDirectory')
  resetSessionDirectoryForTests()
  vi.mocked(engineApi.sessionGet).mockResolvedValue({ session: { id: 'ses_work', rinari_profile_id: 'work', state: 'idle' } } as never)
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Backup', kind: 'agent', run_id: 'run_8', status: 'failed', session_id: 'ses_work', reason: 'x' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items[0]).toMatchObject({ id: 'run:run_8', profileId: 'work' }))
  resetSessionDirectoryForTests()
  vi.mocked(engineApi.sessionGet).mockRejectedValue(new Error('unknown'))
})

it('a run that needs you and then finishes is one entry in the bell, updated', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.run.needs_you', payload: { name: 'Backup', run_id: 'run_7', session_id: 'ses_run', reason: 'shell.exec' } }))
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Backup', kind: 'agent', run_id: 'run_7', status: 'completed', session_id: 'ses_run', summary: 'Hecho' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items[0]).toMatchObject({ tone: 'success', body: 'Hecho', target: { kind: 'session', sessionId: 'ses_run' } }))
  expect(useNotificationCenter.getState().items).toHaveLength(1)
})

it('a «Comando» Rinari proposes opens the form with its command, to confirm (M-7)', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  // The shape the Engine announces (schedule.propose with kind: command, created: false).
  const proposal = { name: 'Copia', kind: 'command', prompt: '', schedule: { kind: 'cron', expr: '0 2 * * *' }, command: { command: 'echo copia', cwd: null, on_result: 'notify_failure' } }
  act(() => emit({ type: 'event', event: 'schedule.proposed', payload: { proposal, created: false, session_id: 'ses_chat' } }))
  const card = toasts.calls.find((call) => call.title === 'Rinari propone una tarea: Copia')
  act(() => card?.options?.action?.onClick())
  expect(useScheduleForm.getState().open).toMatchObject({ proposed: true, draft: { kind: 'command', command: { command: 'echo copia' } } })
  cleanup()
  wrap(<ScheduleForm />)
  expect(((await screen.findByLabelText('Comando')) as HTMLInputElement).value).toBe('echo copia')
  expect(engineApi.scheduleCreate).not.toHaveBeenCalled()
})

it('a task that runs every few minutes keeps one toast, replaced by each run (M-6)', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  toasts.calls.length = 0
  for (const run of ['r1', 'r2']) {
    act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Radar', task_id: 'tsk_radar', kind: 'agent', run_id: run, status: 'completed', summary: 'Nada nuevo' } }))
  }
  const ids = toasts.calls.map((call) => (call.options as { id?: string } | undefined)?.id)
  expect(ids).toEqual(['schedule-run:tsk_radar', 'schedule-run:tsk_radar'])
})

it('a command task runs a command with a cron schedule, and its runs show the output (#50)', async () => {
  expect(describeSchedule({ kind: 'cron', expr: '*/15 9-18 * * 1-5' }, t, 'es')).toBe('cron */15 9-18 * * 1-5')
  expect(draftProblem({ ...emptyDraft(), name: 'x', kind: 'command', command: { command: ' ' } }, t)).toBe('Escribe el comando.')
  expect(draftProblem({ ...emptyDraft(), name: 'x', kind: 'command', command: { command: 'npm test' } }, t)).toBeNull()
  expect(draftProblem({ ...emptyDraft(), name: 'x', kind: 'command', command: { command: 'npm test', on_result: 'agent' } }, t)).toBe('Di qué debe hacer Rinari.')
  expect(draftProblem({ ...emptyDraft(), name: 'x', prompt: 'p', schedule: { kind: 'cron', expr: '* * *' } }, t)).toBe('Una expresión cron tiene cinco campos.')

  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openNew())
  fireEvent.change(await screen.findByLabelText('Nombre'), { target: { value: 'Copia' } })
  fireEvent.click(screen.getByRole('radio', { name: /Comando/ }))
  // Sin «pasárselo a Rinari», no se pide qué debe hacer.
  expect(screen.queryByLabelText('Qué debe hacer Rinari')).toBeNull()
  fireEvent.change(screen.getByLabelText('Comando'), { target: { value: 'npm run backup' } })
  fireEvent.change(screen.getByLabelText('Carpeta'), { target: { value: 'C:/proyectos/app' } })
  await chooseOption(screen.getByLabelText('Cuándo'), 'Expresión cron')
  fireEvent.change(screen.getByLabelText('Expresión cron'), { target: { value: '0 2 * * *' } })
  fireEvent.click(screen.getByRole('button', { name: 'Crear tarea' }))
  await waitFor(() => expect(engineApi.scheduleCreate).toHaveBeenCalled())
  expect(vi.mocked(engineApi.scheduleCreate).mock.calls[0][0]).toMatchObject({
    name: 'Copia',
    kind: 'command',
    prompt: '',
    schedule: { kind: 'cron', expr: '0 2 * * *' },
    command: { command: 'npm run backup', cwd: 'C:/proyectos/app', on_result: 'notify_failure' },
  })
  cleanup()

  const commandTask = task({ kind: 'command', prompt: '', command: { command: 'npm run backup', cwd: null, on_result: 'notify_failure' } })
  vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [commandTask], now: 0 })
  vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: commandTask, runs: [run({ status: 'failed', reason: 'exit code 3', summary: 'npm ERR! missing script', session_id: null })] })
  wrap(<SchedulesView onOpenSession={() => {}} />)
  expect(await screen.findByText('npm run backup')).toBeTruthy()
  fireEvent.click(await screen.findByText('Código de salida 3'))
  expect(screen.getByText('npm ERR! missing script')).toBeTruthy()
})

it('a command that went well and only reports failures stays quiet (#50)', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Copia', kind: 'command', status: 'completed', quiet: true, run_id: 'r1' } }))
  expect(toasts.calls).toHaveLength(0)
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Copia', kind: 'command', status: 'failed', reason: 'exit code 3', run_id: 'r2' } }))
  expect(toasts.calls.at(-1)).toMatchObject({ kind: 'error', title: 'Copia: Falló' })
})

it('a result that never got where it goes is told as a problem, whatever else its task keeps quiet', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const lost = 'not delivered: its team no longer exists'
  const said = 'No se entregó: su equipo ya no existe.'
  const ended = (run_id: string, payload: Record<string, unknown>) => act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_radar', run_id, name: 'Radar', kind: 'tool', status: 'completed', summary: 'Tres correos', ...payload } }))
  ended('r1', { notify: 'problems', reason: lost })
  expect(toasts.calls).toMatchObject([{ kind: 'error', title: 'Radar: Sin entregar', options: { description: said } }])
  expect(sent.notifications).toMatchObject([{ title: 'Radar: Sin entregar', body: said }])
  // Quiet when it goes well («Solo queda en el registro»): this one did not.
  ended('r2', { quiet: true, reason: lost })
  expect(toasts.calls).toHaveLength(2)
  // Posted, it got there.
  ended('r3', { quiet: true, reason: 'not delivered: posted, but not woken: Beto (too_many_hops)' })
  // With no notices, it is in the bell as one that failed is.
  ended('r4', { notify: 'none', reason: lost })
  expect(toasts.calls).toHaveLength(2)
  await waitFor(() => expect(useNotificationCenter.getState().items.map(({ id, tone, body }) => [id, tone, body]).sort()).toEqual([
    ['run:r1', 'warning', said], ['run:r2', 'warning', said], ['run:r4', 'warning', said],
  ]))
})

it('a reminder that was not posted where it says keeps its text, and says it did not arrive', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_2', run_id: 'r1', name: 'Agua', kind: 'reminder', status: 'completed', notify: 'problems', summary: 'Tomar agua', reason: 'not delivered: Ana is no longer in Ventas' } }))
  const body = 'No se entregó: Ana ya no está en Ventas. «Tomar agua»'
  expect(toasts.calls).toMatchObject([{ kind: 'warning', title: 'Recordatorio: Agua', options: { description: body } }])
  expect(sent.notifications).toMatchObject([{ title: 'Agua', body }])
  await waitFor(() => expect(useNotificationCenter.getState().items).toMatchObject([{ id: 'run:r1', tone: 'warning', body }]))
})

it('a run blocked because Presencia was off says so in words (presence_off_v1)', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Resumen', kind: 'agent', status: 'blocked', reason: 'presence_off', run_id: 'r9' } }))
  const call = toasts.calls.at(-1) as { title: string; options?: { description?: string } } | undefined
  expect(call?.options?.description).toBe(t('schedules.reason.presence_off'))
  expect(t('schedules.reason.presence_off')).toContain('Presencia')
})

it('a run that stopped on its own is a failure told in words, not one somebody cancelled', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Resumen', kind: 'agent', status: 'failed', reason: 'loop', run_id: 'r10' } }))
  expect(toasts.calls.at(-1)).toMatchObject({ kind: 'error', title: 'Resumen: Falló', options: { description: 'Se detuvo sola: se repetía sin avanzar.' } })
})

it('a task that runs in its conversation leaves model, permissions and grants to it, and can move to a new one', async () => {
  const here = task({ target: 'this_conversation', session_id: 'ses_chat', grants: [], project_id: null })
  wrap(<ScheduleForm />)
  // Lo que quedó oculto del borrador (de antes de elegir «aquí») no se manda.
  act(() => useScheduleForm.getState().openEdit({ ...here, project_id: 'prj_1', model: 'gpt', permission_profile: 'full-access', skills: ['pdf'] }))
  expect(await screen.findByTestId('schedule-target')).toBeTruthy()
  expect(screen.getByTestId('schedule-target-this_conversation').getAttribute('aria-checked')).toBe('true')
  expect(screen.queryByTestId('schedule-permission')).toBeNull()
  expect(screen.queryByLabelText('Proyecto')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
  await waitFor(() => expect(engineApi.scheduleUpdate).toHaveBeenCalledTimes(1))
  expect(vi.mocked(engineApi.scheduleUpdate).mock.calls[0][1]).toMatchObject({ target: 'this_conversation', session_id: 'ses_chat', grants: [], project_id: null, model: null, permission_profile: null, skills: [] })

  act(() => useScheduleForm.getState().openEdit(here))
  fireEvent.click(await screen.findByTestId('schedule-target-new_session'))
  expect(screen.getByTestId('schedule-permission')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
  await waitFor(() => expect(engineApi.scheduleUpdate).toHaveBeenCalledTimes(2))
  expect(vi.mocked(engineApi.scheduleUpdate).mock.calls[1][1]).toMatchObject({ target: 'new_session' })
})

it('a task without a conversation offers no choice of where it runs', async () => {
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openNew())
  await screen.findByLabelText('Nombre')
  expect(screen.queryByTestId('schedule-target')).toBeNull()
})

it('the detail of a task that runs in its conversation opens that conversation', async () => {
  const here = task({ target: 'this_conversation', session_id: 'ses_chat', grants: [], project_id: null })
  vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [here], now: 0 })
  vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: here, runs: [run({ status: 'queued', session_id: 'ses_chat', started_at: null, finished_at: null, summary: null })] })
  const onOpenSession = vi.fn()
  wrap(<SchedulesView onOpenSession={onOpenSession} />)
  const where = await screen.findByTestId('schedule-runs-here')
  expect(where.textContent).toContain('En su conversación')
  fireEvent.click(within(where).getByRole('button', { name: 'Abrir conversación' }))
  expect(onOpenSession).toHaveBeenCalledWith('ses_chat', 'local')
  expect(await screen.findByText('En cola')).toBeTruthy()
  expect(runTone('queued')).toBe('live')
})

it('keeps a task quiet as its «Avisos» setting says, and «Silenciar» sets it from the toast', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const before = toasts.calls.length
  const run = (notify: string, status: string, id: string) => act(() => emit({ type: 'event', event: 'schedule.run.completed', engine: 'srv', payload: { task_id: 'sch_radar', run_id: id, name: 'Radar', kind: 'agent', status, notify, summary: 'ok' } }))
  run('problems', 'completed', 'r1')
  run('none', 'failed', 'r2')
  expect(toasts.calls).toHaveLength(before)
  // Lo que falla de una tarea sin avisos queda en la campana, sin saltar.
  await waitFor(() => expect(useNotificationCenter.getState().items.some((item) => item.id === 'run:r2')))
  expect(useNotificationCenter.getState().items.some((item) => item.id === 'run:r1')).toBe(false)
  run('problems', 'failed', 'r3')
  expect(toasts.calls.at(-1)).toMatchObject({ kind: 'error' })
  run('all', 'completed', 'r4')
  const done = toasts.calls.at(-1) as { kind: string; options?: { cancel?: { label: string; onClick: () => void } } }
  expect(done.kind).toBe('success')
  expect(done.options?.cancel?.label).toBe('Silenciar')
  act(() => done.options?.cancel?.onClick())
  expect(engineApi.scheduleUpdate).toHaveBeenCalledWith('sch_radar', { notify: 'problems' }, 'srv')
})

it('editing a muted task shows its «Avisos» as it is and keeps it', async () => {
  // 22-oct: the form always showed «Cada vuelta», so a muted task looked unmuted.
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openEdit(task({ notify: 'none' })))
  const field = await screen.findByTestId('schedule-notify-select')
  expect(field.textContent).toContain('Ninguno')
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
  await waitFor(() => expect(engineApi.scheduleUpdate).toHaveBeenCalled())
  expect(vi.mocked(engineApi.scheduleUpdate).mock.calls.at(-1)?.[1]).toMatchObject({ notify: 'none' })
})

it('H-21: a command has one control for its result and notices, stored as the Engine reads them', async () => {
  const userEvent = (await import('@testing-library/user-event')).default
  const user = userEvent.setup()
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openNew())
  fireEvent.change(await screen.findByLabelText('Nombre'), { target: { value: 'Copia' } })
  fireEvent.click(screen.getByRole('radio', { name: /Comando/ }))
  fireEvent.change(screen.getByLabelText('Comando'), { target: { value: 'npm run backup' } })
  // Un solo control: «Con el resultado»; no hay un «Avisos» aparte que diga otra cosa.
  expect(screen.getByTestId('schedule-on-result-select').textContent).toContain('Avisarme si falla')
  expect(screen.queryByTestId('schedule-notify-select')).toBeNull()
  await user.click(screen.getByTestId('schedule-on-result-select'))
  await user.click(await screen.findByRole('menuitem', { name: /Nada, solo el historial/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Crear tarea' }))
  await waitFor(() => expect(engineApi.scheduleCreate).toHaveBeenCalled())
  expect(vi.mocked(engineApi.scheduleCreate).mock.calls[0][0]).toMatchObject({ command: { on_result: 'nothing' }, notify: 'none' })
})

it('H-21: handing the output to Rinari lets the owner choose how what Rinari does notifies', async () => {
  const userEvent = (await import('@testing-library/user-event')).default
  const user = userEvent.setup()
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openEdit(task({ kind: 'command', prompt: '', notify: 'all', command: { command: 'npm test', cwd: null, on_result: 'notify_failure' } })))
  await user.click(await screen.findByTestId('schedule-on-result-select'))
  await user.click(await screen.findByRole('menuitem', { name: /Pasárselo a Rinari/ }))
  expect(screen.getByText('Avisos de lo que haga Rinari')).toBeTruthy()
  expect(screen.getByTestId('schedule-notify-select')).toBeTruthy()
})

it('H-21: an existing «tell me if it fails» command saves notices to match', async () => {
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openEdit(task({ kind: 'command', prompt: '', notify: 'all', command: { command: 'npm test', cwd: null, on_result: 'notify_failure' } })))
  fireEvent.click(await screen.findByRole('button', { name: 'Guardar' }))
  await waitFor(() => expect(engineApi.scheduleUpdate).toHaveBeenCalled())
  expect(vi.mocked(engineApi.scheduleUpdate).mock.calls.at(-1)?.[1]).toMatchObject({ notify: 'problems', command: { on_result: 'notify_failure' } })
})

it('H-21: switching minutes and seconds keeps the number; the next run shows seconds under a minute', async () => {
  wrap(<ScheduleForm />)
  act(() => useScheduleForm.getState().openNew())
  await chooseOption(await screen.findByLabelText('Cuándo'), 'Cada cierto tiempo')
  const every = screen.getByLabelText('Cada') as HTMLInputElement
  expect(every.value).toBe('60')
  await chooseOption(screen.getByLabelText('Unidad'), 'segundos')
  expect((screen.getByLabelText('Cada') as HTMLInputElement).value).toBe('60')
  fireEvent.change(screen.getByLabelText('Cada'), { target: { value: '20' } })
  await chooseOption(screen.getByLabelText('Unidad'), 'minutos')
  expect((screen.getByLabelText('Cada') as HTMLInputElement).value).toBe('20')

  const { formatWhen } = await import('./scheduleModel')
  const at = Date.UTC(2026, 10, 4, 15, 42, 37) / 1000
  expect(formatWhen(at, 'en', { kind: 'interval', seconds: 20 })).toMatch(/:37/)
  expect(formatWhen(at, 'en', { kind: 'interval', minutes: 5 })).not.toMatch(/:37/)
  expect(formatWhen(at, 'en')).not.toMatch(/:37/)
})

it('a run that needs you stops waiting in the bell once its permission is answered or expires', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.run.needs_you', payload: { name: 'Backup', run_id: 'run_9', approval_id: 'apr_9', session_id: 'ses_run', reason: 'shell.exec' } }))
  act(() => emit({ type: 'event', event: 'schedule.run.needs_you', payload: { name: 'Limpieza', run_id: 'run_10', approval_id: 'apr_10', session_id: 'ses_two', reason: 'fs.write' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items.map((item) => [item.id, item.needsYou])).toEqual([['run:run_10', true], ['run:run_9', true]]))
  // Another conversation's approval settles nothing here.
  act(() => emit({ type: 'event', event: 'approval.resolved', payload: { approval_id: 'apr_other', session_id: 'ses_x' } }))
  act(() => emit({ type: 'event', event: 'approval.resolved', payload: { approval_id: 'apr_9', session_id: 'ses_run' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items.map((item) => item.id)).toEqual(['run:run_10']))
  act(() => emit({ type: 'event', event: 'approval.expired', payload: { approval_id: 'apr_10', session_id: 'ses_two' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(0))
})

it('a run with two permissions waiting keeps its «te necesita» until neither waits, saying what still waits', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const needs = (run: string, approval: string, reason: string) => act(() => emit({ type: 'event', event: 'schedule.run.needs_you', payload: { name: 'Backup', run_id: run, approval_id: approval, session_id: 'ses_run', reason } }))
  const entries = () => useNotificationCenter.getState().items.map((item) => [item.id, item.body, item.needsYou])
  needs('run_1', 'apr_1', 'shell.exec: a')
  needs('run_1', 'apr_2', 'shell.exec: b')
  await waitFor(() => expect(entries()).toEqual([['run:run_1', 'shell.exec: b', true]]))
  // The other one is answered: it stays as it was.
  act(() => emit({ type: 'event', event: 'approval.resolved', payload: { approval_id: 'apr_1', session_id: 'ses_run' } }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(entries()).toEqual([['run:run_1', 'shell.exec: b', true]])
  act(() => emit({ type: 'event', event: 'approval.resolved', payload: { approval_id: 'apr_2', session_id: 'ses_run' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(0))

  // The one it shows is answered first: it stays, with what the other one asks.
  needs('run_2', 'apr_3', 'shell.exec: c')
  needs('run_2', 'apr_4', 'shell.exec: d')
  await waitFor(() => expect(entries()).toEqual([['run:run_2', 'shell.exec: d', true]]))
  act(() => emit({ type: 'event', event: 'approval.expired', payload: { approval_id: 'apr_4', session_id: 'ses_run' } }))
  await waitFor(() => expect(entries()).toEqual([['run:run_2', 'shell.exec: c', true]]))
  act(() => emit({ type: 'event', event: 'approval.resolved', payload: { approval_id: 'apr_3', session_id: 'ses_run' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(0))
})

it('a «te necesita» whose permissions no longer wait when its Engine is read again goes away', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', event: 'schedule.run.needs_you', payload: { name: 'Backup', run_id: 'run_1', approval_id: 'apr_1', session_id: 'ses_run', reason: 'shell.exec' } }))
  act(() => emit({ type: 'event', engine: 'srv', event: 'schedule.run.needs_you', payload: { name: 'Remoto', run_id: 'run_2', approval_id: 'apr_2', session_id: 'ses_srv', reason: 'shell.exec' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(2))
  expect(useNotificationCenter.getState().items.find((item) => item.id === 'run:srv:run_2')?.waitingFor).toEqual({ engine: 'srv', approvals: ['apr_2'] })
  const ids = () => useNotificationCenter.getState().items.map((item) => item.id)
  const asked = Date.now() + 1
  // This computer's Engine came back and nothing waits there: its notice goes; the server's is not its own.
  useNotificationCenter.getState().settleWaiting('local', [], asked)
  expect(ids()).toEqual(['run:srv:run_2'])
  // The server still waits for it.
  useNotificationCenter.getState().settleWaiting('srv', ['apr_2'], asked)
  expect(ids()).toEqual(['run:srv:run_2'])
  // An answer asked before the notice arrived settles nothing.
  useNotificationCenter.getState().settleWaiting('srv', [], 0)
  expect(ids()).toEqual(['run:srv:run_2'])
  useNotificationCenter.getState().settleWaiting('srv', [], asked)
  expect(ids()).toEqual([])
})

it('a run that needed you and then ends without a notice of its own does not stay waiting', async () => {
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const needsYou = (run: string) => act(() => emit({ type: 'event', event: 'schedule.run.needs_you', payload: { name: 'Radar', run_id: run, session_id: 'ses_run', reason: 'shell.exec', notify: 'problems' } }))
  needsYou('r1')
  needsYou('r2')
  needsYou('r3')
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(3))
  // Muted and fine, quiet command, skipped: none of them writes its own entry.
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Radar', kind: 'agent', run_id: 'r1', status: 'completed', notify: 'problems', summary: 'Nada' } }))
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Radar', kind: 'command', run_id: 'r2', status: 'completed', quiet: true } }))
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { name: 'Radar', kind: 'agent', run_id: 'r3', status: 'skipped', reason: 'missed' } }))
  await waitFor(() => expect(useNotificationCenter.getState().items).toHaveLength(0))
})

it('a «needs you» saved by a previous window does not stay waiting forever', async () => {
  const { NOTIFICATION_CENTER_KEY, reloadNotificationCenterForTests } = await import('../../stores/notificationCenter')
  window.localStorage.setItem(NOTIFICATION_CENTER_KEY, JSON.stringify([
    { id: 'run:old', module: 'schedules', title: 'Backup: te necesita', at: 1, read: false, needsYou: true, target: { kind: 'session', sessionId: 'ses_old' } },
  ]))
  reloadNotificationCenterForTests()
  expect(useNotificationCenter.getState().items[0].needsYou).toBeUndefined()
  useNotificationCenter.getState().markShownRead(['run:old'])
  expect(useNotificationCenter.getState().items[0].read).toBe(true)
  window.localStorage.removeItem(NOTIFICATION_CENTER_KEY)
})

it('an agent is named by its own environment, though another has one with the same id', async () => {
  useAgencyStore.getState().setAgentSessions([{ id: 'agt_1', session_id: null, name: 'Ana' }])
  useAgencyStore.getState().setAgentSessions([{ id: 'agt_1', session_id: null, name: 'Bruno' }], 'srv')
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(engineApi.scheduleList).toHaveBeenCalled())
  const created = task({ agent_id: 'agt_1' })
  act(() => emit({ event: 'schedule.proposed', engine: 'local', payload: { proposal: { name: created.name, agent_id: 'agt_1' }, created: true, task: created } } as never))
  await waitFor(() => expect(toasts.calls.some((call) => call.title.includes('Ana'))).toBe(true))
})

describe('a Rinari that says what is a problem and what was not seen', () => {
  const capable = () => vi.spyOn(capabilities, 'capabilitiesOf').mockResolvedValue({ schedule_history_v1: true })
  const bell = () => useNotificationCenter.getState().items
  afterEach(() => vi.restoreAllMocks())

  it('tells once what nobody saw, a late reminder as a reminder with its hour, and says nothing was seen', async () => {
    capable()
    const reminder = run({ id: 'run_r', task_id: 'sch_r', unseen: true, problem: false, session_id: null, summary: '[2026-12-20 09:00] Riega las plantas' })
    const failed = run({ id: 'run_f', status: 'failed', unseen: true, problem: true, reason: 'loop' })
    const tasks = [task({ id: 'sch_r', name: 'Plantas', kind: 'reminder', last_run: reminder }), task({ unseen_problems: 1, last_run: failed })]
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks, now: 0 })
    vi.mocked(engineApi.scheduleGet).mockImplementation(async (id) => ({ task: tasks[0], runs: [id === 'sch_r' ? reminder : failed] }))
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(bell()).toHaveLength(2), { timeout: 2000 })
    const late = bell().find((item) => item.id === 'run:run_r')!
    expect(late.title).toBe(t('schedules.reminderToast', { name: 'Plantas' }))
    expect(late.tone).toBe('info')
    expect(late.body).toContain('Era para ')
    expect(late.body).toContain('Riega las plantas')
    expect(late.scheduleRun).toEqual({ engine: 'local', taskId: 'sch_r', runId: 'run_r' })
    expect(engineApi.scheduleSeen).not.toHaveBeenCalled()
  })

  it('tells by `problem`: a skipped one that is a problem is said, a completed one too', async () => {
    capable()
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(emit).toBeTypeOf('function'))
    const done = (payload: Record<string, unknown>) => act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { task_id: 'sch_1', name: 'Resumen', kind: 'agent', ...payload } } as never))
    done({ run_id: 'run_u', status: 'completed', problem: true, delivery: 'unknown' })
    await waitFor(() => expect(bell()).toHaveLength(1))
    expect(bell()[0].title).toContain(t('schedules.status.unconfirmed'))
    expect(bell()[0].tone).toBe('warning')
    done({ run_id: 'run_s', status: 'skipped', problem: true, reason: 'previous_run_active' })
    await waitFor(() => expect(bell()).toHaveLength(2), { timeout: 2000 })
    expect(bell().find((item) => item.id === 'run:run_s')!.body).toBe(t('schedules.reason.previous_run_active'))
  })

  it('reads a server again when it comes back', async () => {
    capable()
    const failed = run({ id: 'run_far', status: 'failed', unseen: true, problem: true, reason: 'loop', session_id: null })
    const server = (state: EnvironmentView['state']) => [{ engine: 'srv', name: 'S', machineName: null, kind: 'remote', state, environmentId: null, capabilities: { schedule_history_v1: true } }] as unknown as EnvironmentView[]
    useEnvironments.setState({ environments: server('starting' as EnvironmentView['state']) })
    vi.mocked(engineApi.scheduleList).mockImplementation(async (engine) => ({ tasks: engine === 'srv' ? [task({ unseen_problems: 1, last_run: failed })] : [], now: 0 }))
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [failed] })
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    act(() => useEnvironments.setState({ environments: server('ready') }))
    await waitFor(() => expect(bell().map((item) => item.id)).toEqual(['run:srv:run_far']), { timeout: 2000 })
    useEnvironments.setState({ environments: [] })
  })

  it('a row leaves the bell once its run was seen anywhere', async () => {
    capable()
    useNotificationCenter.getState().push({ id: 'run:run_a', module: 'schedules', title: 'a', scheduleRun: { engine: 'local', taskId: 'sch_1', runId: 'run_a' } })
    useNotificationCenter.getState().push({ id: 'run:run_b', module: 'schedules', title: 'b', scheduleRun: { engine: 'local', taskId: 'sch_1', runId: 'run_b' } })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [run({ id: 'run_a', unseen: false }), run({ id: 'run_b', unseen: true })] })
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(emit).toBeTypeOf('function'))
    act(() => emit({ type: 'event', event: 'schedule.changed', payload: { task_id: 'sch_1', change: 'seen' } } as never))
    await waitFor(() => expect(bell().map((item) => item.id)).toEqual(['run:run_b']))
  })
})

describe('the task screen with a Rinari that says more', () => {
  const all = { schedule_delivery_v1: true, schedule_times_v1: true, schedule_history_v1: true, schedule_continuity_v1: true }
  /** Which history rows are on screen: jsdom lays nothing out. */
  let onScreen: (row: Element) => boolean = () => true
  beforeEach(() => {
    engineCan.value = all
    onScreen = () => true
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private tell: (entries: unknown[]) => void) {}
      observe(row: Element) {
        const seen = onScreen(row)
        this.tell([{ isIntersecting: seen, intersectionRatio: seen ? 1 : 0, intersectionRect: { height: 0 }, boundingClientRect: { height: 40 } }])
      }
      disconnect() {}
    })
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    refreshWindowAttentionForTests()
  })
  afterEach(() => { engineCan.value = {}; vi.unstubAllGlobals(); vi.restoreAllMocks() })
  const at = (id: string, over: Partial<ScheduledRun> = {}) => run({ id, delivery: 'not_needed', ...over })

  it('says why it is off, what runs now and how the last ones went', async () => {
    const off = task({ enabled: false, next_run_at: null, off_reason: 'time_passed', active_run: at('run_now', { status: 'needs_you' }) })
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [off], now: 0 })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: off, runs: [], stats: { completed: 1, failed: 2, blocked: 0, cancelled: 0, missed: 0 } as never })
    wrap(<SchedulesView onOpenSession={() => {}} />)
    await waitFor(() => expect(screen.getByTestId('schedule-stats').textContent).toBe('1 completada · 2 con fallo'))
    expect(screen.getAllByText('Su hora ya pasó')).toHaveLength(2)
    expect(screen.getByTestId('schedule-now').textContent).toContain('Te necesita')
  })

  it('says where each result got, sends again or confirms, and tells the Engine it was shown', async () => {
    const unknown = at('run_u', {
      status: 'completed', unseen: true, problem: true, delivery: 'unknown', times: 3, missed: 2, summary_cut: true,
      left: [{ what: 'el índice', why: 'sin permiso' }],
      deliveries: [
        { destination: 'office:t1', kind: 'office', status: 'unknown', attempts: 1 },
        { destination: 'agent:a1', kind: 'agent', status: 'failed', attempts: 1 },
      ],
    })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [unknown] })
    vi.mocked(engineApi.scheduleDeliveryConfirm).mockResolvedValue({ run: { ...unknown, deliveries: [{ destination: 'office:t1', kind: 'office', status: 'delivered', attempts: 1 }] } })
    vi.mocked(engineApi.scheduleDeliveryRetry).mockResolvedValue({ run: unknown })
    vi.mocked(engineApi.scheduleRunGet).mockResolvedValue({ run: unknown, result: { text: 'El texto entero', cut: false } })
    wrap(<SchedulesView onOpenSession={() => {}} />)
    const details = within(await screen.findByTestId('schedule-run-details'))
    await waitFor(() => expect(engineApi.scheduleSeen).toHaveBeenCalledWith('run_u', 'local'))
    expect(details.getByText(/Oficina del equipo: No se sabe si llegó/)).toBeTruthy()
    expect(details.getByText('3 veces seguidas por lo mismo')).toBeTruthy()
    expect(details.getByText('Se saltó 2 veces')).toBeTruthy()
    expect(details.getByText('Quedó por hacer: el índice (sin permiso)')).toBeTruthy()
    // What may have arrived is only sent again as such; what did not arrive, plainly.
    const [maybe, lost] = details.getAllByText('Enviar otra vez')
    fireEvent.click(maybe!)
    await waitFor(() => expect(engineApi.scheduleDeliveryRetry).toHaveBeenCalledWith('run_u', 'office:t1', true, 'local'))
    await waitFor(() => expect((lost as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(lost!)
    await waitFor(() => expect(engineApi.scheduleDeliveryRetry).toHaveBeenCalledWith('run_u', 'agent:a1', false, 'local'))
    fireEvent.click(details.getByText('Ver el resultado completo'))
    expect(await details.findByText('El texto entero')).toBeTruthy()
    await waitFor(() => expect((details.getByText('Sí llegó') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(details.getByText('Sí llegó'))
    await waitFor(() => expect(details.getByText('Oficina del equipo: Entregado')).toBeTruthy())
    // A delivery that moves on its own shows without reading again.
    act(() => emit({ type: 'event', event: 'schedule.delivery.updated', payload: { task_id: 'sch_1', run_id: 'run_u', status: 'completed', delivery: 'delivered', deliveries: [{ destination: 'agent:a1', kind: 'agent', status: 'pending', attempts: 2 }] } } as never))
    await waitFor(() => expect(details.getByText('Otro agente: Entregando')).toBeTruthy())
  })

  it('counts a run as seen only when its row was on screen with the window in front', async () => {
    const above = at('run_top', { status: 'failed', unseen: true, problem: true, summary: 'arriba' })
    const below = at('run_below', { status: 'failed', unseen: true, problem: true, summary: 'abajo' })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [above, below] })
    onScreen = (row) => row.textContent!.includes('arriba')
    vi.mocked(document.hasFocus).mockReturnValue(false)
    refreshWindowAttentionForTests()
    wrap(<SchedulesView onOpenSession={() => {}} />)
    await screen.findByText('abajo')
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(engineApi.scheduleSeen).not.toHaveBeenCalled()
    vi.mocked(document.hasFocus).mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(engineApi.scheduleSeen).toHaveBeenCalledWith('run_top', 'local'), { timeout: 2000 })
    expect(engineApi.scheduleSeen).toHaveBeenCalledTimes(1)
  })

  it('a delivery that fails again on screen is said seen again', async () => {
    const lost = at('run_u', { unseen: true, problem: true, delivery: 'failed', deliveries: [{ destination: 'agent:a1', kind: 'agent', status: 'failed', attempts: 1 }] })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [lost] })
    wrap(<SchedulesView onOpenSession={() => {}} />)
    await waitFor(() => expect(engineApi.scheduleSeen).toHaveBeenCalledTimes(1), { timeout: 2000 })
    act(() => emit({ type: 'event', event: 'schedule.delivery.updated', payload: { task_id: 'sch_1', run_id: 'run_u', status: 'completed', problem: true, delivery: 'failed', deliveries: lost.deliveries } } as never))
    await waitFor(() => expect(engineApi.scheduleSeen).toHaveBeenCalledTimes(2), { timeout: 2000 })
  })

  it('a double click on «Ver más» adds the page once', async () => {
    const first = Array.from({ length: 20 }, (_, index) => at(`run_${index}`, { summary: `n${index}` }))
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: first })
    vi.mocked(engineApi.scheduleRuns).mockResolvedValue({ runs: [at('run_old', { summary: 'la más vieja' })], next_cursor: null })
    wrap(<SchedulesView onOpenSession={() => {}} />)
    const more = await screen.findByRole('button', { name: 'Ver más' })
    fireEvent.click(more)
    fireEvent.click(more)
    await screen.findByText('la más vieja')
    await act(async () => {})
    expect(screen.getAllByText('la más vieja')).toHaveLength(1)
  })

  it('goes back through the history in parts', async () => {
    const first = Array.from({ length: 20 }, (_, index) => at(`run_${index}`, { summary: `n${index}` }))
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: first })
    vi.mocked(engineApi.scheduleRuns)
      .mockResolvedValueOnce({ runs: first, next_cursor: 'c1' })
      .mockResolvedValueOnce({ runs: [at('run_old', { summary: 'la más vieja' })], next_cursor: null })
    wrap(<SchedulesView onOpenSession={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver más' }))
    expect(await screen.findByText('la más vieja')).toBeTruthy()
    expect(engineApi.scheduleRuns).toHaveBeenLastCalledWith('sch_1', 20, 'local', 'c1')
    expect(screen.queryByRole('button', { name: 'Ver más' })).toBeNull()
  })

  it('shows the files of a run, each opening as its place in its folder, and names the deleted ones', async () => {
    const bridge = createTestBridge()
    const reveal = vi.fn(async () => undefined)
    const restore = setPlatformForTests({ ...bridge, files: { ...bridge.files, revealInFolder: reveal } })
    const made = at('run_f', { files: [{ path: '/work/informe.bin', shown: false, change: 'created' }, { path: '/work/viejo.txt', shown: false, change: 'deleted' }], files_total: 3 })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [made] })
    wrap(<SchedulesView onOpenSession={() => {}} />)
    const details = within(await screen.findByTestId('schedule-run-details'))
    fireEvent.click(details.getByText('informe.bin'))
    expect(reveal).toHaveBeenCalledWith({ session_id: 'ses_run', path: '/work/informe.bin', turn_id: undefined })
    expect(details.getByText('Se borró: viejo.txt')).toBeTruthy()
    expect(details.getByText('Hay 1 archivo más.')).toBeTruthy()
    restore()
  })

  it('an older Rinari is asked for nothing new', async () => {
    engineCan.value = {}
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: Array.from({ length: 20 }, (_, index) => run({ id: `run_${index}`, summary: 'x'.repeat(300) })) })
    wrap(<SchedulesView onOpenSession={() => {}} />)
    await screen.findAllByText('Completada')
    expect(screen.queryByRole('button', { name: 'Ver más' })).toBeNull()
    expect(screen.queryByText('Ver el resultado completo')).toBeNull()
    expect(engineApi.scheduleSeen).not.toHaveBeenCalled()
  })
})

describe('the form with a Rinari that previews and keeps results', () => {
  beforeEach(() => { engineCan.value = { schedule_times_v1: true, schedule_continuity_v1: true } })
  afterEach(() => { engineCan.value = {} })

  it('shows the next times or why not, and sends «use the previous result»', async () => {
    vi.mocked(engineApi.schedulePreview).mockResolvedValue({ next_runs: [{ at: 1_790_000_000, local: '2026-09-21T08:00:00+00:00' }], timezone: { name: 'x', utc_offset: '+00:00' } })
    useScheduleForm.getState().openEdit(task(), 'srv')
    wrap(<ScheduleForm />)
    expect((await screen.findByTestId('schedule-preview')).textContent).toContain('Próximas: ')
    expect(engineApi.schedulePreview).toHaveBeenLastCalledWith({ kind: 'daily', time: '08:30' }, 'srv')
    fireEvent.click(screen.getByRole('switch', { name: 'Tener en cuenta el resultado anterior' }))
    vi.mocked(engineApi.schedulePreview).mockRejectedValue(new Error('That date never comes.'))
    fireEvent.change(screen.getByLabelText(t('schedules.form.time')), { target: { value: '09:45' } })
    expect((await screen.findByRole('alert')).textContent).toBe('That date never comes.')
    fireEvent.click(screen.getByRole('button', { name: t('schedules.form.save') }))
    await waitFor(() => expect(engineApi.scheduleUpdate).toHaveBeenCalledWith('sch_1', expect.objectContaining({ use_last_result: true }), 'srv'))
  })

  it('an older Rinari is asked nothing and offers no switch', async () => {
    engineCan.value = {}
    useScheduleForm.getState().openEdit(task())
    wrap(<ScheduleForm />)
    await new Promise((resolve) => setTimeout(resolve, 450))
    expect(engineApi.schedulePreview).not.toHaveBeenCalled()
    expect(screen.queryByRole('switch', { name: 'Tener en cuenta el resultado anterior' })).toBeNull()
  })
})

describe('what is told of a run: once, never lost, never twice', () => {
  const capable = () => vi.spyOn(capabilities, 'capabilitiesOf').mockResolvedValue({ schedule_history_v1: true })
  const bell = () => useNotificationCenter.getState().items
  afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear() })
  const failed = (id: string, over: Partial<ScheduledRun> = {}) => run({ id, status: 'failed', unseen: true, problem: true, reason: 'loop', session_id: null, ...over })
  /** A row that asked for a permission, as the next window finds it. */
  const asked = async () => {
    const view = wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(emit).toBeTypeOf('function'))
    act(() => emit({ type: 'event', event: 'schedule.run.needs_you', payload: { task_id: 'sch_1', name: 'Backup', run_id: 'run_9', approval_id: 'apr_9', reason: 'shell.exec' } }))
    await waitFor(() => expect(bell()).toHaveLength(1))
    view.unmount()
    reloadNotificationCenterForTests()
    resetMissedRunsForTests()
  }

  it('says how a run that had asked for permission ended while Rinari was closed', async () => {
    capable()
    await asked()
    const ended = failed('run_9', { status: 'blocked', reason: 'approval_expired' })
    const owner = task({ name: 'Backup', unseen_problems: 1, last_run: ended })
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [owner], now: 0 })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: owner, runs: [ended] })
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(bell()[0].title).toBe(t('schedules.runFinished', { name: 'Backup', status: t('schedules.status.blocked') })), { timeout: 2000 })
    expect(bell()).toHaveLength(1)
  })

  it('a row that asked goes once its run ended well or was seen elsewhere, and stays while it waits', async () => {
    capable()
    await asked()
    const waitingRun = run({ id: 'run_9', status: 'needs_you', unseen: false })
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [], now: 0 })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task({ active_run: waitingRun }), runs: [waitingRun] })
    const view = wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(engineApi.scheduleGet).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(bell()).toHaveLength(1)
    view.unmount()
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task(), runs: [run({ id: 'run_9', unseen: false })] })
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(bell()).toHaveLength(0))
  })

  it('an older Rinari, too, stops saying it needs the owner', async () => {
    vi.spyOn(capabilities, 'capabilitiesOf').mockResolvedValue({})
    await asked()
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [], now: 0 })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: task({ name: 'Backup' }), runs: [run({ id: 'run_9', status: 'blocked', reason: 'approval_expired' })] })
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(bell()[0].title).toBe(t('schedules.runFinished', { name: 'Backup', status: t('schedules.status.blocked') })))
  })

  it('finds a problem older than the last twenty runs', async () => {
    capable()
    const recent = Array.from({ length: 20 }, (_, index) => run({ id: `run_ok_${index}`, unseen: false }))
    const owner = task({ unseen_problems: 1, last_run: recent[0] })
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [owner], now: 0 })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: owner, runs: recent })
    vi.mocked(engineApi.scheduleRuns)
      .mockResolvedValueOnce({ runs: recent, next_cursor: 'c1' })
      .mockResolvedValueOnce({ runs: [failed('run_night')], next_cursor: 'c2' })
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(bell().map((item) => item.id)).toEqual(['run:run_night']), { timeout: 2000 })
    expect(engineApi.scheduleRuns).toHaveBeenCalledTimes(2)

    // Seen elsewhere, it leaves the bell though it is just as far back.
    vi.mocked(engineApi.scheduleRuns).mockResolvedValueOnce({ runs: recent, next_cursor: 'c1' }).mockResolvedValueOnce({ runs: [failed('run_night', { unseen: false })], next_cursor: null })
    act(() => emit({ type: 'event', event: 'schedule.changed', payload: { task_id: 'sch_1', change: 'seen' } } as never))
    await waitFor(() => expect(bell()).toHaveLength(0))
  })

  it('a notice told late hides its text from whoever hides the content', async () => {
    capable()
    const reminder = run({ id: 'run_r', unseen: true, problem: false, session_id: null, summary: '[2026-12-20 09:00] Llamar al banco' })
    const owner = task({ name: 'Plantas', kind: 'reminder', last_run: reminder })
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [owner], now: 0 })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: owner, runs: [reminder] })
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(sent.notifications).toHaveLength(1), { timeout: 2000 })
    expect(sent.notifications[0]).toMatchObject({ discreet: t('schedules.reminderToast', { name: 'Plantas' }) })
  })

  it('a run dismissed while its server cannot hear it is said later, and not told again', async () => {
    capable()
    const lost = failed('run_off')
    const owner = task({ unseen_problems: 1, last_run: lost })
    vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [owner], now: 0 })
    vi.mocked(engineApi.scheduleGet).mockResolvedValue({ task: owner, runs: [lost] })
    vi.mocked(engineApi.scheduleSeen).mockRejectedValueOnce(new Error('offline'))
    await sayRunSeen('local', 'run_off')
    // Heard this time: the Engine no longer counts it.
    vi.mocked(engineApi.scheduleSeen).mockImplementationOnce(async () => {
      vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [task()], now: 0 })
      return {} as never
    })
    wrap(<ScheduleNotifier onOpenSession={() => {}} />)
    await waitFor(() => expect(engineApi.scheduleSeen).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(bell()).toHaveLength(0)
    expect(toasts.calls).toHaveLength(0)
  })
})

it('a delivery that is corrected keeps a reminder\u2019s text, and good news leaves it read', async () => {
  vi.spyOn(capabilities, 'capabilitiesOf').mockResolvedValue({ schedule_history_v1: true })
  vi.mocked(engineApi.scheduleList).mockResolvedValue({ tasks: [], now: 0 })
  wrap(<ScheduleNotifier onOpenSession={() => {}} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  const about = { task_id: 'sch_1', run_id: 'run_d', name: 'Plantas', kind: 'reminder', status: 'completed' }
  const row = () => useNotificationCenter.getState().items[0]!
  act(() => emit({ type: 'event', event: 'schedule.run.completed', payload: { ...about, problem: true, summary: 'Riega las plantas', reason: 'delivery_failed', delivery: 'failed' } } as never))
  await waitFor(() => expect(row().body).toContain('\u00abRiega las plantas\u00bb'))
  useNotificationCenter.getState().markRead()
  act(() => emit({ type: 'event', event: 'schedule.delivery.updated', payload: { ...about, problem: false, delivery: 'delivered' } } as never))
  await waitFor(() => expect(row().body).toBe('Riega las plantas'))
  expect(row().title).toBe(t('schedules.reminderToast', { name: 'Plantas' }))
  expect(row().tone).toBe('info')
  expect(row().read).toBe(true)
  // Bad news is unread again, and opening it can say it was seen.
  act(() => emit({ type: 'event', event: 'schedule.delivery.updated', payload: { ...about, problem: true, reason: 'delivery_failed', delivery: 'failed' } } as never))
  await waitFor(() => expect(row().read).toBe(false))
  expect(row().body).toContain('\u00abRiega las plantas\u00bb')
  expect(row().scheduleRun).toEqual({ engine: 'local', taskId: 'sch_1', runId: 'run_d' })
  vi.restoreAllMocks()
})

it('«Abrir conversación» on the toast of a run counts as seen, as its system notice does', async () => {
  const open = vi.fn()
  wrap(<ScheduleNotifier onOpenSession={open} />)
  await waitFor(() => expect(emit).toBeTypeOf('function'))
  act(() => emit({ type: 'event', engine: 'srv', event: 'schedule.run.completed', payload: { task_id: 'sch_1', run_id: 'run_t', name: 'Resumen', kind: 'agent', status: 'failed', problem: true, session_id: 'ses_run', reason: 'loop' } } as never))
  await waitFor(() => expect(toasts.calls.at(-1)?.options?.action).toBeTruthy())
  expect(engineApi.scheduleSeen).not.toHaveBeenCalled()
  act(() => toasts.calls.at(-1)!.options!.action!.onClick())
  expect(engineApi.scheduleSeen).toHaveBeenCalledWith('run_t', 'srv')
  expect(open).toHaveBeenCalledWith('ses_run', 'srv')
})

it('a Rinari that does not know «seen» is owed nothing', async () => {
  vi.mocked(engineApi.scheduleSeen).mockRejectedValueOnce(Object.assign(new Error('unknown method'), { code: 'UNKNOWN_METHOD' }))
  await sayRunSeen('local', 'run_old')
  expect(isSeenOwed('local', 'run_old')).toBe(false)
})
