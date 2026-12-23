// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge } from '../../platform/testBridge'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { ProjectFolders } from './ProjectFolders'

afterEach(() => { cleanup(); resetEnvironmentsForTests() })

it('the folders of a project of a server are picked and trusted there, with a chat of this computer open', async () => {
  const bridge = createTestBridge()
  const restore = setPlatformForTests(bridge)
  rememberSessionEngine('proj_far', 'srv_1')
  bridge.mockCommand('project_get', () => ({ project: { id: 'proj_far', folders: [
    { path: '/srv/web', primary: true, exists: true, trust_state: 'trusted' },
    { path: '/srv/api', primary: false, exists: true, trust_state: 'not-trusted' },
  ] } }))
  bridge.mockCommand('project_trust', () => ({}))
  bridge.mockCommand('project_folder_add', () => ({}))
  const user = userEvent.setup()
  render(<I18nProvider lang="es"><ProjectFolders projectId="proj_far" /></I18nProvider>)
  await user.click(await screen.findByRole('button', { name: 'Confiar' }))
  await waitFor(() => expect(bridge.calls.find((call) => call.name === 'project_trust')).toMatchObject({ engine: 'srv_1', args: { path: '/srv/api' } }))
  await user.click(screen.getByRole('button', { name: /Añadir carpetas/ }))
  // The window of this computer would offer folders that the server does not have.
  await user.type(await screen.findByLabelText('Ruta en el servidor'), '/srv/docs')
  await user.click(screen.getByRole('button', { name: 'Usar esta carpeta' }))
  await waitFor(() => expect(bridge.calls.find((call) => call.name === 'project_folder_add')).toMatchObject({ engine: 'srv_1' }))
  restore()
})
