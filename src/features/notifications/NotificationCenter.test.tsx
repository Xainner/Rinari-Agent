// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { I18nProvider, translate } from '../../i18n'
import { resetNotificationCenterForTests, useNotificationCenter } from '../../stores/notificationCenter'
import { engineApi } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import NotificationCenter from './NotificationCenter'

beforeEach(() => resetNotificationCenterForTests())
afterEach(cleanup)

function center(onOpenTarget = vi.fn()) {
  render(
    <I18nProvider lang="es">
      <NotificationCenter labelFor={(id) => id} goBoard={vi.fn()} onOpenTarget={onOpenTarget} />
    </I18nProvider>,
  )
  return onOpenTarget
}

it('groups what the app announced by module and counts it in the bell', async () => {
  const push = useNotificationCenter.getState().push
  push({ module: 'schedules', title: 'Recordatorio: Tomar agua', body: 'Un vaso', target: { kind: 'schedules' } })
  push({ module: 'skills', title: 'Skill guardada: deploy', target: { kind: 'skills' } })
  const onOpenTarget = center()
  const trigger = screen.getByTestId('notification-center-trigger')
  expect(trigger.textContent).toBe('2')
  await userEvent.click(trigger)
  const schedules = screen.getByRole('region', { name: 'Tareas programadas' })
  expect(within(schedules).getByText('Recordatorio: Tomar agua')).toBeTruthy()
  expect(within(screen.getByRole('region', { name: 'Skills' })).getByText('Skill guardada: deploy')).toBeTruthy()
  // Sin pendientes del board, su sección no ocupa sitio (como cualquier otro módulo).
  expect(screen.queryByRole('region', { name: 'Pendientes del board' })).toBeNull()
  await userEvent.click(within(schedules).getByText('Recordatorio: Tomar agua'))
  expect(onOpenTarget).toHaveBeenCalledWith({ kind: 'schedules' })
  // Verlas las deja leídas.
  await waitFor(() => expect(useNotificationCenter.getState().items.every((item) => item.read)).toBe(true))
})

it('a system notice about several things opens it; one asked for before it was there does not', async () => {
  useNotificationCenter.getState().push({ module: 'schedules', title: 'Copia: Omitida' })
  const { openBell } = useUIStore.getState()
  openBell()
  center()
  expect(screen.queryByText('Copia: Omitida')).toBeNull()
  act(() => openBell())
  expect(await screen.findByText('Copia: Omitida')).toBeTruthy()
  // Closed as any other time: what it showed is read. Another notice opens it again.
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByText('Copia: Omitida')).toBeNull())
  expect(useNotificationCenter.getState().items[0].read).toBe(true)
  act(() => openBell())
  expect(await screen.findByText('Copia: Omitida')).toBeTruthy()
})

it('offers «mark all» for what only the Engine has unread, not for an environment that is offline', async () => {
  const { useSessionReads } = await import('../../stores/sessionReads')
  const { useEnvironments } = await import('../../stores/environments')
  const local = (state: string) => useEnvironments.setState({
    environments: [{ engine: 'local', name: null, machineName: null, kind: 'local', state, environmentId: null, capabilities: {} } as never],
  })
  local('ready')
  useSessionReads.getState().apply([{ session_id: 'ses_far', read_seq: 0, result_seq: 4 }])
  center()
  const trigger = screen.getByTestId('notification-center-trigger')
  await userEvent.click(trigger)
  expect(screen.getByRole('button', { name: 'Marcar todo como leído' })).toBeTruthy()
  await userEvent.keyboard('{Escape}')
  local('stopped')
  await userEvent.click(trigger)
  expect(screen.queryByRole('button', { name: 'Marcar todo como leído' })).toBeNull()
  useSessionReads.getState().reset()
})

it('removes one notification without opening it', async () => {
  useNotificationCenter.getState().push({ module: 'schedules', title: 'Backup: Falló' })
  const onOpenTarget = center()
  await userEvent.click(screen.getByTestId('notification-center-trigger'))
  await userEvent.click(screen.getByRole('button', { name: 'Quitar «Backup: Falló»' }))
  expect(useNotificationCenter.getState().items).toHaveLength(0)
  expect(onOpenTarget).not.toHaveBeenCalled()
})

it('says so when there is nothing to show', async () => {
  center()
  await userEvent.click(screen.getByTestId('notification-center-trigger'))
  expect(screen.getByText('Sin notificaciones.')).toBeTruthy()
  expect(screen.queryByText(/No hay pendientes en el board/)).toBeNull()
})

it('shows only the active profile and what belongs to the whole app; clearing leaves the other profile alone', async () => {
  const { useProfileStore } = await import('../profiles/profileStore')
  useProfileStore.setState({ activeId: 'work' })
  const push = useNotificationCenter.getState().push
  push({ module: 'schedules', title: 'Backup del trabajo', profileId: 'work' })
  push({ module: 'agency', title: 'Regla de casa', profileId: 'home' })
  push({ module: 'system', title: 'Hay una versión nueva' })
  center()
  const trigger = screen.getByTestId('notification-center-trigger')
  expect(trigger.textContent).toBe('2')
  await userEvent.click(trigger)
  expect(screen.getByText('Backup del trabajo')).toBeTruthy()
  expect(screen.getByText('Hay una versión nueva')).toBeTruthy()
  expect(screen.queryByText('Regla de casa')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
  expect(useNotificationCenter.getState().items.map((item) => item.title)).toEqual(['Regla de casa'])
  // Still unread in its own profile.
  expect(useNotificationCenter.getState().items[0].read).toBe(false)
  useProfileStore.setState({ activeId: null })
})

it('closing the bell marks read only what it showed: what did not fit stays unread', async () => {
  const push = useNotificationCenter.getState().push
  for (let i = 1; i <= 10; i += 1) push({ id: `n${i}`, module: 'schedules', title: `Aviso ${i}`, at: i * 1000 })
  center()
  const trigger = screen.getByTestId('notification-center-trigger')
  expect(trigger.textContent).toBe('10')
  await userEvent.click(trigger)
  // Eight per module, the newest first.
  expect(within(screen.getByRole('region', { name: 'Tareas programadas' })).getAllByRole('listitem')).toHaveLength(8)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(trigger.textContent).toBe('2'))
  const unread = useNotificationCenter.getState().items.filter((item) => !item.read).map((item) => item.id)
  expect(unread.sort()).toEqual(['n1', 'n2'])
})

it('what did not fit is one «Ver más» away, and once seen the bell reaches zero', async () => {
  const push = useNotificationCenter.getState().push
  for (let i = 1; i <= 12; i += 1) push({ id: `n${i}`, module: 'schedules', title: `Aviso ${i}`, at: i * 1000 })
  center()
  const trigger = screen.getByTestId('notification-center-trigger')
  await userEvent.click(trigger)
  const region = () => screen.getByRole('region', { name: 'Tareas programadas' })
  expect(within(region()).getAllByRole('listitem')).toHaveLength(8)
  await userEvent.click(within(region()).getByRole('button', { name: 'Ver más · 4' }))
  expect(within(region()).getAllByRole('listitem')).toHaveLength(12)
  expect(within(region()).getByText('Aviso 1')).toBeTruthy()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(trigger.textContent).toBe(''))
  expect(useNotificationCenter.getState().items.every((item) => item.read)).toBe(true)
  // Opened again it starts with the newest eight, and the rest is still offered.
  await userEvent.click(trigger)
  expect(within(region()).getAllByRole('listitem')).toHaveLength(8)
  expect(within(region()).getByRole('button', { name: 'Ver más · 4' })).toBeTruthy()
})

it('closing the bell does not settle what waits for the owner, and it is counted once', async () => {
  const { useSessionPendingStore } = await import('./attentionIndicators')
  useSessionPendingStore.setState({ bySession: { ses_run: { needsYou: true, working: false, unread: [], profileId: null } as never } })
  const push = useNotificationCenter.getState().push
  push({ id: 'run:r1', module: 'schedules', title: 'Backup: te necesita', needsYou: true, target: { kind: 'session', sessionId: 'ses_run' } })
  push({ id: 'n1', module: 'skills', title: 'Skill guardada: deploy' })
  center()
  const trigger = screen.getByTestId('notification-center-trigger')
  // The conversation that needs you, plus the skill: the run is not counted twice.
  expect(trigger.textContent).toBe('2')
  await userEvent.click(trigger)
  expect(screen.getByText('Backup: te necesita')).toBeTruthy()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(useNotificationCenter.getState().items.find((item) => item.id === 'n1')?.read).toBe(true))
  expect(useNotificationCenter.getState().items.find((item) => item.id === 'run:r1')?.read).toBe(false)
  // Once it is resolved, it goes away.
  useNotificationCenter.getState().resolveNeedsYou('run:r1')
  expect(useNotificationCenter.getState().items.map((item) => item.id)).toEqual(['n1'])
  useSessionPendingStore.setState({ bySession: {} })
})

it('opening a scheduled run row says to its environment that it was seen; showing the bell does not', async () => {
  const seen = vi.spyOn(engineApi, 'scheduleSeen').mockResolvedValue({} as never)
  useNotificationCenter.getState().push({ id: 'run:srv:r1', module: 'schedules', title: 'Copia: Falló', scheduleRun: { engine: 'srv', taskId: 't1', runId: 'r1' } })
  center()
  await userEvent.click(screen.getByTestId('notification-center-trigger'))
  expect(seen).not.toHaveBeenCalled()
  await userEvent.click(screen.getByText('Copia: Falló'))
  expect(seen).toHaveBeenCalledWith('r1', 'srv')
})

it('a run removed from the bell, one by one or all at once, is told as seen', async () => {
  const seen = vi.spyOn(engineApi, 'scheduleSeen').mockResolvedValue({} as never)
  const push = useNotificationCenter.getState().push
  push({ id: 'run:run_a', module: 'schedules', title: 'Copia: Fallida', scheduleRun: { engine: 'local', taskId: 'sch_1', runId: 'run_a' } })
  push({ id: 'run:run_b', module: 'schedules', title: 'Informe: Fallida', scheduleRun: { engine: 'srv', taskId: 'sch_2', runId: 'run_b' } })
  push({ module: 'skills', title: 'Skill guardada: deploy' })
  center()
  await userEvent.click(screen.getByTestId('notification-center-trigger'))
  await userEvent.click(screen.getByRole('button', { name: translate('es', 'notifications.dismiss', { title: 'Copia: Fallida' }) }))
  expect(seen.mock.calls).toEqual([['run_a', 'local']])
  await userEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
  expect(seen.mock.calls).toEqual([['run_a', 'local'], ['run_b', 'srv']])
  seen.mockRestore()
})
