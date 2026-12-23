// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import PresencePanel from './PresencePanel'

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
