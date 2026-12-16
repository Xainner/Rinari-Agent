// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ZoneBoundary, isStaleBuildError } from './ZoneBoundary'

afterEach(cleanup)

let fail = true
function Fragile() {
  if (fail) throw new Error('Maximum update depth exceeded')
  return <p>Chat en pie</p>
}

it('a failing zone shows «Recargar esta vista», logs the component stack and reloads (#58)', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  render(<div><ZoneBoundary zone="chat"><Fragile /></ZoneBoundary><p>Barra lateral</p></div>)
  expect(screen.getByTestId('zone-error').textContent).toContain('Recargar esta vista')
  expect(screen.getByText('Barra lateral')).toBeTruthy()
  const logged = error.mock.calls.map((call) => String(call[0])).find((line) => line.startsWith('[rinari] ui error in chat'))
  expect(logged).toContain('Maximum update depth exceeded')
  expect(logged).toContain('components: ')
  fail = false
  fireEvent.click(screen.getByRole('button', { name: /Recargar esta vista/ }))
  expect(screen.getByText('Chat en pie')).toBeTruthy()
  error.mockRestore()
})

it('a part whose file is gone after an update reloads the whole window, not only the part', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const reload = vi.fn()
  const original = window.location
  Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } })
  function Gone(): never {
    throw new TypeError('Failed to fetch dynamically imported module: app://rinari/assets/XtermView-B1DGRFHB.js')
  }
  render(<ZoneBoundary zone="side-panel"><Gone /></ZoneBoundary>)
  expect(screen.getByTestId('zone-error').textContent).toContain('Rinari se actualizó mientras estaba abierta')
  fireEvent.click(screen.getByRole('button', { name: /Recargar la ventana/ }))
  expect(reload).toHaveBeenCalledTimes(1)
  Object.defineProperty(window, 'location', { configurable: true, value: original })
  error.mockRestore()
})

it('tells a missing app file apart from any other failure', () => {
  expect(isStaleBuildError(new TypeError('Failed to fetch dynamically imported module: app://rinari/assets/x.js'))).toBe(true)
  expect(isStaleBuildError(new TypeError('error loading dynamically imported module'))).toBe(true)
  expect(isStaleBuildError(new Error('Maximum update depth exceeded'))).toBe(false)
  expect(isStaleBuildError(null)).toBe(false)
})
