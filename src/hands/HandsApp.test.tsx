// @vitest-environment jsdom
// La píldora de las manos: deja pasar los clics de Rinari y recibe los del dueño.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { HandsView } from '../../electron/shared/hands'
import type { HandsBridge } from './bridge'
import { DWELL_MS, HandsApp } from './HandsApp'

const view: HandsView = { active: true, label: 'Hizo clic en «Enviar»', chats: 1, paused: false, lang: 'es', calm: false }

function fake() {
  let push: (next: HandsView) => void = () => {}
  const bridge: HandsBridge = {
    onView: (callback) => { push = callback; return () => {} },
    ready: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    passthrough: vi.fn(),
  }
  return { bridge, push: (next: HandsView) => act(() => push(next)) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('HandsApp', () => {
  it('says what she is doing and stops with «Detener»', () => {
    const { bridge, push } = fake()
    render(<HandsApp bridge={bridge} part="pill" />)
    expect(bridge.ready).toHaveBeenCalled()
    push(view)
    expect(screen.getByText('Rinari está usando tu PC')).toBeTruthy()
    expect(screen.getByText('Hizo clic en «Enviar»')).toBeTruthy()
    fireEvent.click(screen.getByTestId('hands-stop'))
    expect(bridge.stop).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('hands-stop').textContent).toContain('Deteniendo…')
    push({ ...view, paused: true, chats: 2 })
    expect(screen.getByText('Rinari se detuvo: tocaste el mouse')).toBeTruthy()
    expect(screen.getByText('2 chats')).toBeTruthy()
  })

  it('takes clicks only after the cursor rests on it, and lets them through again when it leaves', () => {
    const { bridge, push } = fake()
    render(<HandsApp bridge={bridge} part="pill" />)
    push(view)
    const pill = document.querySelector('.hands-pill') as HTMLElement
    fireEvent.mouseMove(pill)
    act(() => { vi.advanceTimersByTime(DWELL_MS - 50) })
    expect(bridge.passthrough).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(60) })
    expect(bridge.passthrough).toHaveBeenLastCalledWith(false)
    fireEvent.mouseLeave(document.querySelector('.hands-stage') as HTMLElement)
    expect(bridge.passthrough).toHaveBeenLastCalledWith(true)
    // A quick pass over it (Rinari's own click) never makes it solid.
    fireEvent.mouseMove(pill)
    fireEvent.mouseMove(document.querySelector('.hands-stage') as HTMLElement)
    act(() => { vi.advanceTimersByTime(DWELL_MS * 2) })
    expect(bridge.passthrough).toHaveBeenCalledTimes(2)
  })

  it('draws only the frame on each screen', () => {
    const { bridge, push } = fake()
    render(<HandsApp bridge={bridge} part="frame" />)
    expect(bridge.ready).not.toHaveBeenCalled()
    push({ ...view, calm: true })
    const frame = document.querySelector('.hands-frame') as HTMLElement
    expect(frame.dataset.active).toBe('true')
    expect(frame.dataset.calm).toBe('true')
    expect(screen.queryByTestId('hands-stop')).toBeNull()
  })
})
