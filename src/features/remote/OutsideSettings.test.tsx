// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { resetEnvironmentsForTests } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import OutsideIndicator from './OutsideIndicator'
import ServerSettings from './ServerSettings'

afterEach(() => {
  cleanup()
  resetEnvironmentsForTests()
})

const SERVER = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Mi servidor',
  server: 'https://rinari.example.test',
  device_id: 'dev_1',
  paired_at: '2026-11-29T00:00:00.000Z',
}
const PC = '6e1f0a52-1b2c-5d3e-8f40-0123456789ab'

function withServer(): TestBridge {
  const bridge = createTestBridge()
  bridge.engineTargets = { active: 'local', remotes: [SERVER] }
  setPlatformForTests(bridge)
  return bridge
}

it('is off by default and turns on through the paired server', async () => {
  const bridge = withServer()
  render(<I18nProvider lang="es"><ServerSettings /></I18nProvider>)
  const section = await screen.findByTestId('outside-settings')
  const toggle = within(section).getByTestId('outside-toggle')
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  expect(within(section).queryByTestId('outside-status')).toBeNull()
  expect(within(section).getByText(/la tapa del portátil/)).toBeTruthy()

  fireEvent.click(toggle)
  await waitFor(() => expect(bridge.outsidePatches).toEqual([{ remote: SERVER.id }]))
  expect((await within(section).findByTestId('outside-status')).getAttribute('data-state')).toBe('connecting')

  act(() =>
    bridge.emitOutside({
      ...bridge.outside,
      status: { state: 'online', remote: SERVER.id, windows: [{ id: 'w1', label: 'Portátil', window: 'mobile' }], detail: null },
      log: [{ at: '2026-11-29T10:00:00.000Z', kind: 'opened', label: 'Portátil', window: 'mobile' }],
    }),
  )
  expect(within(section).getByTestId('outside-windows').textContent).toBe('Ahora lo usan: Portátil (celular)')
  expect(within(section).getByTestId('outside-log').textContent).toMatch(/Portátil \(celular\) se conectó/)

  fireEvent.click(within(section).getByTestId('outside-keep-awake'))
  await waitFor(() => expect(bridge.outsidePatches.at(-1)).toEqual({ keepAwake: false }))
})

it('explains a repeated identity and asks to pair first without a server', async () => {
  const bridge = withServer()
  bridge.outside = {
    ...bridge.outside,
    remote: SERVER.id,
    status: { state: 'duplicate', remote: SERVER.id, windows: [], detail: 'DUPLICATE_ENVIRONMENT: …' },
  }
  render(<I18nProvider lang="es"><ServerSettings /></I18nProvider>)
  expect(await screen.findByText('Otro equipo usa la misma identidad')).toBeTruthy()
  expect(screen.getByText(/se copió la carpeta de datos/)).toBeTruthy()
  cleanup()

  setPlatformForTests(createTestBridge())
  render(<I18nProvider lang="es"><ServerSettings /></I18nProvider>)
  expect(await screen.findByText('Primero empareja este equipo con tu servidor.')).toBeTruthy()
})

it('lists the PCs a server offers, offline ones without «Usar para nuevas»', async () => {
  const bridge = withServer()
  bridge.engineTargets = {
    active: 'local',
    remotes: [SERVER],
    pcs: [
      { id: PC, remote: SERVER.id, environment_id: 'env-pc', name: 'PC de casa', state: 'offline', engine_version: '0.9.0', last_seen: 1 },
    ],
  }
  render(<I18nProvider lang="es"><ServerSettings /></I18nProvider>)
  const list = await screen.findByRole('list', { name: 'Entornos' })
  const row = (await within(list).findByText('PC de casa')).closest('li') as HTMLElement
  expect(within(row).getByText('Un equipo a través de Mi servidor')).toBeTruthy()
  expect(within(row).getByText('Sin conexión')).toBeTruthy()
  expect((within(row).getByRole('button', { name: 'Usar para nuevas' }) as HTMLButtonElement).disabled).toBe(true)
  // La PC es un entorno más de la app.
  await waitFor(() => expect(useEnvironments.getState().environments.map((item) => item.name)).toContain('PC de casa'))
})

it('shows who uses this computer from outside and cuts it off', async () => {
  const bridge = withServer()
  render(<I18nProvider lang="es"><OutsideIndicator /></I18nProvider>)
  await act(async () => undefined)
  expect(screen.queryByTestId('outside-indicator')).toBeNull()
  act(() =>
    bridge.emitOutside({
      ...bridge.outside,
      remote: SERVER.id,
      status: { state: 'online', remote: SERVER.id, windows: [{ id: 'w1', label: 'Portátil', window: 'desktop' }], detail: null },
    }),
  )
  // Un icono en la barra: quién lo usa va en su nombre y en su panel, no en un chip.
  const indicator = screen.getByTestId('outside-indicator')
  expect(indicator.getAttribute('aria-label')).toBe('Desde fuera: Portátil (escritorio)')
  expect(screen.getByRole('status').textContent).toBe('Desde fuera: Portátil (escritorio)')
  expect(screen.queryByTestId('outside-cut')).toBeNull()
  fireEvent.click(indicator)
  expect((await screen.findByTestId('outside-pop-names')).textContent).toBe('Ahora lo usan: Portátil (escritorio)')
  expect(screen.getByText(/Cortar deja de ofrecer este equipo/)).toBeTruthy()
  fireEvent.click(screen.getByTestId('outside-cut'))
  await waitFor(() => expect(bridge.outsidePatches).toEqual([{ remote: null }]))
  await waitFor(() => expect(screen.queryByTestId('outside-indicator')).toBeNull())
})
