// @vitest-environment jsdom
// La cola de la conversación dice de quién es cada mensaje: tuyo, o de una
// tarea que corre aquí («Repetir aquí»).
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/engine', () => ({
  engineApi: {
    queueList: vi.fn(async () => ({
      queue: ['hola', 'Revisa el precio'],
      entries: [
        { message_id: null, message: 'hola', state: 'queued', origin: { kind: 'user' } },
        { message_id: null, message: 'Revisa el precio', state: 'queued', origin: { kind: 'schedule', task_id: 'sch_1', run_id: 'run_1', task_name: 'Revisar el precio', target: 'this_conversation' } },
      ],
    })),
    queueAdd: vi.fn(),
    queueClear: vi.fn(),
  },
  onEngineEvent: vi.fn(async () => () => {}),
  commandMessage: String,
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

import { I18nProvider } from '../../i18n'
import { resetSessionQueuesForTests } from '../../features/engine/sessionQueue'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { engineApi } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import QueueBar from './QueueBar'

beforeEach(() => {
  resetSessionQueuesForTests()
  resetEnvironmentsForTests()
  vi.mocked(engineApi.queueList).mockClear()
})
afterEach(cleanup)

it('a queued run of a task is shown as the task, not as yours', async () => {
  render(<I18nProvider lang="es"><QueueBar sessionId="ses_1" refreshKey showInput={false} /></I18nProvider>)
  const task = await screen.findByTestId('queue-entry-schedule')
  expect(task.textContent).toBe('Revisar el precio')
  expect(screen.getAllByText('Tuyo')).toHaveLength(1)
})

it('the queue of a server that does not answer is not asked, and it is asked again when it is back', async () => {
  const server = (state: EnvironmentView['state']) => act(() => useEnvironments.setState({ environments: [
    { engine: 'local', name: null, machineName: null, kind: 'local', state: 'ready', environmentId: null, capabilities: {} },
    { engine: 'srv_1', name: 'Taller', machineName: null, kind: 'remote', state, environmentId: null, capabilities: {} },
  ] }))
  rememberSessionEngine('ses_srv', 'srv_1')
  server('degraded')
  render(<I18nProvider lang="es"><QueueBar sessionId="ses_srv" refreshKey={false} showInput={false} /></I18nProvider>)
  await act(async () => { await Promise.resolve() })
  expect(engineApi.queueList).not.toHaveBeenCalled()
  server('ready')
  await waitFor(() => expect(screen.getAllByText('Tuyo')).toHaveLength(1))

  // Away again, what was known stays; nobody told what changed meanwhile, so it is asked.
  server('failed')
  expect(screen.getAllByText('Tuyo')).toHaveLength(1)
  vi.mocked(engineApi.queueList).mockResolvedValueOnce({ session_id: 'ses_srv', queue: [], pending: 0, entries: [] })
  server('ready')
  await waitFor(() => expect(screen.queryByText('Tuyo')).toBeNull())
  expect(engineApi.queueList).toHaveBeenCalledTimes(2)
})
