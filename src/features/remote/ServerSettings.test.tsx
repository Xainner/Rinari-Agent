// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge } from '../../platform/testBridge'
import ServerSettings from './ServerSettings'

afterEach(cleanup)

const view = () => render(<I18nProvider lang="es"><ServerSettings /></I18nProvider>)

it('starts on this computer and pairs with the panel link', async () => {
  const bridge = createTestBridge()
  setPlatformForTests(bridge)
  view()
  const list = await screen.findByRole('list', { name: 'Entornos' })
  expect(within(list).getByText('Este equipo')).toBeTruthy()
  expect(within(list).getByText('Para conversaciones nuevas')).toBeTruthy()

  const pairButton = screen.getByRole('button', { name: 'Emparejar' }) as HTMLButtonElement
  expect(pairButton.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Enlace del panel'), {
    target: { value: ' rinari://pair?url=https%3A%2F%2Frinari.example.test&code=ABCD2345 ' },
  })
  // Con enlace, la dirección y el código a mano no aplican.
  expect((screen.getByLabelText('Dirección del servidor') as HTMLInputElement).disabled).toBe(true)
  fireEvent.click(pairButton)

  await screen.findByText('Emparejado con rinari.example.test.')
  expect(bridge.pairRequests).toEqual([{ link: 'rinari://pair?url=https%3A%2F%2Frinari.example.test&code=ABCD2345' }])
  // Emparejar conecta el servidor junto a este equipo, pero las conversaciones
  // nuevas siguen naciendo aquí hasta que se pide.
  expect(bridge.engineCalls).not.toContain(expect.stringMatching(/^use:/))
  expect(within(list).getByText('rinari.example.test')).toBeTruthy()
  await within(list).findByText('Conectado')

  fireEvent.click(within(list).getByRole('button', { name: 'Usar para nuevas' }))
  await waitFor(() => expect(bridge.engineTargets.active).toBe('00000000-0000-4000-8000-000000000001'))
  expect(bridge.engineCalls).toContain('use:00000000-0000-4000-8000-000000000001')
  expect(bridge.engineCalls).not.toContain('restart')
  await waitFor(() =>
    expect(within(list).getByText('rinari.example.test').closest('li')?.hasAttribute('data-active')).toBe(true),
  )
})

it('pairs with the address and code typed by hand and shows the server error', async () => {
  const bridge = createTestBridge()
  bridge.nextPairError = { code: 'BAD_CODE', message: 'bad code' }
  setPlatformForTests(bridge)
  view()
  fireEvent.change(await screen.findByLabelText('Dirección del servidor'), { target: { value: 'rinari.example.test' } })
  fireEvent.change(screen.getByLabelText('Código'), { target: { value: 'abcd2345' } })
  fireEvent.click(screen.getByRole('button', { name: 'Emparejar' }))
  expect((await screen.findByRole('alert')).textContent).toMatch(/Ese código no es válido o ya caducó/)
  expect(bridge.pairRequests).toEqual([{ server: 'rinari.example.test', code: 'abcd2345' }])
  expect(bridge.engineTargets.remotes).toEqual([])
})

it('says when the server no longer knows this device, and forgets it after confirming', async () => {
  const bridge = createTestBridge()
  const remote = {
    id: '00000000-0000-4000-8000-000000000009',
    name: 'Mi servidor',
    server: 'https://rinari.example.test',
    device_id: 'dev_1',
    paired_at: '2026-11-06T00:00:00.000Z',
  }
  bridge.engineTargets = { active: remote.id, remotes: [remote] }
  bridge.remoteStatuses[remote.id] = {
    ...bridge.engineStatus,
    engine: remote.id,
    state: 'failed',
    detail: 'REMOTE_UNPAIRED: revoked',
    remote: { id: remote.id, name: remote.name, server: remote.server },
  }
  setPlatformForTests(bridge)
  view()
  const list = await screen.findByRole('list', { name: 'Entornos' })
  expect(await within(list).findByText('Ya no está emparejado')).toBeTruthy()

  fireEvent.click(within(list).getByRole('button', { name: 'Olvidar' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(within(dialog).getByText('¿Olvidar Mi servidor?')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Olvidar' }))
  await waitFor(() => expect(bridge.engineTargets).toEqual({ active: 'local', remotes: [] }))
  await waitFor(() => expect(within(list).queryByText('Mi servidor')).toBeNull())
})

it('says there is no server yet instead of leaving the list looking empty, and marks the one in use', async () => {
  const bridge = createTestBridge()
  setPlatformForTests(bridge)
  view()
  const list = await screen.findByRole('list', { name: 'Entornos' })
  expect(within(list).getByText(/Aún no hay ningún servidor emparejado/)).toBeTruthy()
  expect(within(list).getByText('Este equipo').closest('li')?.hasAttribute('data-active')).toBe(true)
  // «O a mano» es un divisor del formulario, no una etiqueta suelta.
  expect(screen.getByRole('separator').textContent).toBe('o escribe la dirección y el código')

  fireEvent.change(screen.getByLabelText('Enlace del panel'), {
    target: { value: 'rinari://pair?url=https%3A%2F%2Frinari.example.test&code=ABCD2345' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Emparejar' }))
  await within(list).findByText('rinari.example.test')
  expect(within(list).queryByText(/Aún no hay ningún servidor emparejado/)).toBeNull()
  expect(within(list).getByText('rinari.example.test').closest('li')?.hasAttribute('data-active')).toBe(false)
})

it('shows why the list could not be read and retries on demand', async () => {
  const bridge = createTestBridge()
  const list = bridge.engines.list
  let failures = 1
  bridge.engines.list = async () => {
    if (failures > 0) {
      failures -= 1
      throw Object.assign(new Error('host unavailable'), { code: 'HOST_DOWN' })
    }
    return list()
  }
  setPlatformForTests(bridge)
  view()
  expect((await screen.findByRole('alert')).textContent).toMatch(/No se pudo leer la lista de entornos/)
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  await screen.findByRole('list', { name: 'Entornos' })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('paints a server that connects as soon as main says so', async () => {
  const bridge = createTestBridge()
  const remote = {
    id: '00000000-0000-4000-8000-000000000007',
    name: 'rinari.example.test',
    server: 'https://rinari.example.test',
    device_id: 'dev_7',
    paired_at: '2026-11-06T00:00:00.000Z',
  }
  bridge.engineTargets = { active: 'local', remotes: [remote] }
  const connecting = { ...bridge.engineStatus, engine: remote.id, state: 'starting' as const, remote: { id: remote.id, name: remote.name, server: remote.server } }
  bridge.remoteStatuses[remote.id] = connecting
  setPlatformForTests(bridge)
  view()
  const list = await screen.findByRole('list', { name: 'Entornos' })
  const row = () => within(list).getByText('rinari.example.test').closest('li') as HTMLElement
  await waitFor(() => expect(within(row()).getByRole('status').textContent).toBe('Conectando…'))
  bridge.emitEngineStatus({ ...connecting, state: 'ready' })
  await waitFor(() => expect(within(row()).getByRole('status').textContent).toBe('Conectado'))
})
