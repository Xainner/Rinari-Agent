// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi } from '../../services/engine'
import DesktopSwitch from './DesktopSwitch'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const wrap = () => render(<I18nProvider lang="es"><DesktopSwitch /></I18nProvider>)
const state = (allowed: boolean, available = true) =>
  ({ desktop: { allowed, available, platform: 'windows' as const } })

describe('«Permitir que Rinari use esta PC» (plan 0.4.6 §8)', () => {
  it('shows the Engine’s value and turns it off', async () => {
    vi.spyOn(engineApi, 'desktopGet').mockResolvedValue(state(true))
    const set = vi.spyOn(engineApi, 'desktopSet').mockResolvedValue(state(false))
    wrap()
    const toggle = await screen.findByRole('switch', { name: 'Permitir que Rinari use esta PC' })
    await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false))
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(/ningún chat tiene estas manos/)).toBeTruthy()
    await userEvent.click(toggle)
    expect(set).toHaveBeenCalledWith(false)
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'))
  })

  it('goes back when the Engine refuses', async () => {
    vi.spyOn(engineApi, 'desktopGet').mockResolvedValue(state(true))
    vi.spyOn(engineApi, 'desktopSet').mockRejectedValue(new Error('no'))
    wrap()
    const toggle = await screen.findByRole('switch', { name: 'Permitir que Rinari use esta PC' })
    await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
  })

  it('says so where there is no desktop, and cannot be changed', async () => {
    vi.spyOn(engineApi, 'desktopGet').mockResolvedValue(state(true, false))
    wrap()
    expect(await screen.findByText(/no hay un escritorio que usar/)).toBeTruthy()
    expect((screen.getByRole('switch', { name: 'Permitir que Rinari use esta PC' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
