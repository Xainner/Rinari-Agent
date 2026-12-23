// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
vi.mock('../engine/EngineContext', () => ({ useRuntimeStore: () => ({}) }))
vi.mock('../engine/sessionSelectors', () => ({ useSessionTimelines: () => ({}) }))
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import PresencePanel from './PresencePanel'
import PresenceStage from './PresenceStage'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'


afterEach(cleanup)

it('what it watches are the scheduled tasks of where Presence lives, not of the environment in use', async () => {
  const list = vi.spyOn(engineApi, 'scheduleList').mockResolvedValue({ tasks: [], now: 0 })
  usePresenceStore.setState({ engine: 'srv_1' })
  render(
    <I18nProvider lang="es">
      <PresencePanel waiting={[]} working={[]} today={[]} schedules onOpen={() => {}} onOpenTarget={() => {}} onOpenSchedules={() => {}} />
    </I18nProvider>,
  )
  await waitFor(() => expect(list).toHaveBeenCalledWith('srv_1'))
})

it('the stage of Presence shows and opens them where it lives, whatever the environment in use has', async () => {
  vi.spyOn(engineApi, 'scheduleList').mockResolvedValue({ tasks: [{ id: 't1', name: 'Backup', enabled: true, next_run_at: 4_000_000_000 }], now: 0 } as never)
  usePresenceStore.setState({ engine: 'srv_1' })
  useEnvironments.setState({ environments: [{ engine: 'srv_1', capabilities: { scheduled_tasks_v1: true } } as unknown as EnvironmentView] })
  render(
    <I18nProvider lang="es">
      <PresenceStage presenceId="ses_p" full onToggleFull={() => {}} waiting={[]} working={[]} labelFor={(id) => id} schedules={false} onOpen={() => {}} onOpenTarget={() => {}}>chat</PresenceStage>
    </I18nProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: /Backup/ }))
  expect(useUIStore.getState().view).toBe('schedules')
  expect(useEnvironments.getState().settingsEngine).toBe('srv_1')
})
