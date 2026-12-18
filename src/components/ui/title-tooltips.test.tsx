// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { placeTitleTip, TITLE_STASH_ATTR, TITLE_TIP_DELAY_MS, TITLE_TIP_SKIP_MS } from '../../lib/titleTooltips'
import { TitleTooltips } from './title-tooltips'

const tip = () => document.querySelector<HTMLElement>('[data-testid="title-tip"]')
const shown = () => {
  const node = tip()
  return node && !node.hidden && node.dataset.state !== 'closed' ? node.textContent : null
}
const hover = (el: Element) => fireEvent.pointerOver(el, { pointerType: 'mouse', clientX: 10, clientY: 10 })
const leaveWindow = (el: Element) => fireEvent.pointerOut(el, { pointerType: 'mouse', relatedTarget: null })
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] })
  document.documentElement.dataset.input = 'pointer'
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete document.documentElement.dataset.input
})

function Lesson({ calm }: { calm?: boolean }) {
  return (
    <>
      <button type="button" title="Rinari recordará esto en las próximas conversaciones">
        Guardar como lección
      </button>
      <button type="button" title="Copiar respuesta">
        <svg aria-hidden="true" />
      </button>
      <button type="button" aria-label="Cerrar" title="Cerrar">
        <svg aria-hidden="true" />
      </button>
      <input aria-label="Buscar" />
      <TitleTooltips calm={calm} />
    </>
  )
}

describe('title layer', () => {
  it('shows a title with the app tooltip after the hover delay, never the native one', () => {
    render(<Lesson />)
    const lesson = screen.getByRole('button', { name: 'Guardar como lección' })
    hover(lesson)
    // The native tooltip needs the attribute: it leaves at once, before the system can show it.
    expect(lesson.hasAttribute('title')).toBe(false)
    expect(lesson.getAttribute(TITLE_STASH_ATTR)).toBe('Rinari recordará esto en las próximas conversaciones')
    wait(TITLE_TIP_DELAY_MS - 1)
    expect(shown()).toBeNull()
    wait(1)
    expect(shown()).toBe('Rinari recordará esto en las próximas conversaciones')
    expect(tip()).toHaveProperty('className', 'r-tip r-title-tip')
    expect(tip()?.dataset.state).toBe('delayed-open')
    expect(tip()?.getAttribute('aria-hidden')).toBe('true')
  })

  it('puts the title back, exactly, when the pointer leaves', () => {
    render(<Lesson />)
    const lesson = screen.getByRole('button', { name: 'Guardar como lección' })
    const before = lesson.outerHTML
    hover(lesson)
    wait(TITLE_TIP_DELAY_MS)
    leaveWindow(lesson)
    expect(lesson.getAttribute('title')).toBe('Rinari recordará esto en las próximas conversaciones')
    expect(lesson.hasAttribute(TITLE_STASH_ATTR)).toBe(false)
    expect(lesson.outerHTML).toBe(before)
    expect(Object.prototype.hasOwnProperty.call(lesson, 'removeAttribute')).toBe(false)
    wait(200)
    expect(tip()?.hidden).toBe(true)
  })

  it('moving to another title swaps them and the next one opens without waiting', () => {
    render(<Lesson />)
    const lesson = screen.getByRole('button', { name: 'Guardar como lección' })
    const copy = screen.getByRole('button', { name: 'Copiar respuesta' })
    hover(lesson)
    wait(TITLE_TIP_DELAY_MS)
    hover(copy)
    expect(lesson.getAttribute('title')).toBe('Rinari recordará esto en las próximas conversaciones')
    expect(copy.hasAttribute('title')).toBe(false)
    expect(shown()).toBe('Copiar respuesta')
    expect(tip()?.dataset.state).toBe('instant-open')
    // Once the skip window has passed, the delay is back.
    leaveWindow(copy)
    wait(TITLE_TIP_SKIP_MS + 10)
    hover(lesson)
    expect(shown()).toBeNull()
    wait(TITLE_TIP_DELAY_MS)
    expect(shown()).toBe('Rinari recordará esto en las próximas conversaciones')
  })

  it('opens at once on keyboard focus and closes on blur', () => {
    render(<Lesson />)
    const copy = screen.getByRole('button', { name: 'Copiar respuesta' })
    document.documentElement.dataset.input = 'keyboard'
    act(() => copy.focus())
    expect(shown()).toBe('Copiar respuesta')
    expect(tip()?.dataset.state).toBe('instant-open')
    expect(copy.hasAttribute('title')).toBe(false)
    act(() => copy.blur())
    expect(copy.getAttribute('title')).toBe('Copiar respuesta')
    expect(shown()).toBeNull()
  })

  it('a mouse click focus does not open it on its own', () => {
    render(<Lesson />)
    const copy = screen.getByRole('button', { name: 'Copiar respuesta' })
    act(() => copy.focus())
    expect(shown()).toBeNull()
    expect(copy.getAttribute('title')).toBe('Copiar respuesta')
  })

  it('Escape, a key, pointerdown and scrolling hide it, and the title stays out while the pointer is there', () => {
    render(
      <div data-testid="list" style={{ overflow: 'auto' }}>
        <Lesson />
      </div>,
    )
    const lesson = screen.getByRole('button', { name: 'Guardar como lección' })
    const copy = screen.getByRole('button', { name: 'Copiar respuesta' })
    for (const close of [
      () => fireEvent.keyDown(window, { key: 'Escape' }),
      () => fireEvent.keyDown(window, { key: 'a' }),
      () => fireEvent.pointerDown(lesson, { pointerType: 'mouse' }),
      () => fireEvent.scroll(screen.getByTestId('list')),
    ]) {
      hover(lesson)
      wait(TITLE_TIP_DELAY_MS)
      expect(shown()).not.toBeNull()
      close()
      expect(shown()).toBeNull()
      // Still under the pointer: giving the title back would bring the white box.
      expect(lesson.hasAttribute('title')).toBe(false)
      wait(TITLE_TIP_DELAY_MS * 2)
      expect(shown()).toBeNull()
      hover(copy)
      leaveWindow(copy)
      wait(TITLE_TIP_SKIP_MS + 10)
    }
    expect(lesson.getAttribute('title')).toBe('Rinari recordará esto en las próximas conversaciones')
  })

  it('a modifier key alone does not hide it', () => {
    render(<Lesson />)
    const lesson = screen.getByRole('button', { name: 'Guardar como lección' })
    hover(lesson)
    wait(TITLE_TIP_DELAY_MS)
    fireEvent.keyDown(window, { key: 'Shift' })
    expect(shown()).not.toBeNull()
  })

  it('keeps the accessible name of a button whose only name was its title', () => {
    render(<Lesson />)
    const copy = screen.getByRole('button', { name: 'Copiar respuesta' })
    hover(copy)
    expect(copy.hasAttribute('title')).toBe(false)
    expect(screen.getByRole('button', { name: 'Copiar respuesta' })).toBe(copy)
    leaveWindow(copy)
    expect(copy.hasAttribute('aria-label')).toBe(false)
    expect(screen.getByRole('button', { name: 'Copiar respuesta' })).toBe(copy)
  })

  it('keeps the title as the description of a button that has its own name', () => {
    render(<Lesson />)
    const lesson = screen.getByRole('button', { name: 'Guardar como lección' })
    hover(lesson)
    expect(screen.getByRole('button', { name: 'Guardar como lección', description: 'Rinari recordará esto en las próximas conversaciones' })).toBe(lesson)
    leaveWindow(lesson)
    expect(lesson.hasAttribute('aria-describedby')).toBe(false)
    expect(document.querySelectorAll('[data-r-title-descriptions] > *')).toHaveLength(0)
  })

  it('content hidden from screen readers does not count as a name', () => {
    render(
      <>
        <button type="button" title="Copiar">
          <svg aria-hidden="true" />
          <kbd aria-hidden="true">Ctrl+C</kbd>
        </button>
        <TitleTooltips />
      </>,
    )
    const copy = screen.getByRole('button', { name: 'Copiar' })
    hover(copy)
    expect(screen.getByRole('button', { name: 'Copiar' })).toBe(copy)
  })

  it('adds nothing when aria-label already says the same as the title', () => {
    render(<Lesson />)
    const close = screen.getByRole('button', { name: 'Cerrar' })
    hover(close)
    expect(close.getAttribute('aria-label')).toBe('Cerrar')
    expect(close.hasAttribute('aria-describedby')).toBe(false)
  })

  it('keeps an existing aria-describedby and the label of a field', () => {
    render(
      <>
        <p id="hint">Pista</p>
        <label htmlFor="field">Nombre</label>
        <input id="field" title="Cómo se llama" aria-describedby="hint" />
        <TitleTooltips />
      </>,
    )
    const field = screen.getByRole('textbox', { name: 'Nombre' })
    hover(field)
    expect(screen.getByRole('textbox', { name: 'Nombre', description: 'Pista Cómo se llama' })).toBe(field)
    leaveWindow(field)
    expect(field.getAttribute('aria-describedby')).toBe('hint')
    expect(field.hasAttribute('aria-label')).toBe(false)
  })

  it('an inner title also silences the titles around it, which the system would show instead', () => {
    render(
      <>
        <div data-testid="row" title={'C:\\proyectos\\informe'}>
          <button type="button" title="Abrir">
            <svg aria-hidden="true" />
          </button>
          <span data-testid="name">informe</span>
        </div>
        <TitleTooltips />
      </>,
    )
    const row = screen.getByTestId('row')
    const open = screen.getByRole('button', { name: 'Abrir' })
    hover(open)
    expect(row.hasAttribute('title')).toBe(false)
    expect(open.hasAttribute('title')).toBe(false)
    wait(TITLE_TIP_DELAY_MS)
    expect(shown()).toBe('Abrir')
    hover(screen.getByTestId('name'))
    expect(open.getAttribute('title')).toBe('Abrir')
    expect(row.hasAttribute('title')).toBe(false)
    expect(shown()).toBe('C:\\proyectos\\informe')
    leaveWindow(row)
    expect(row.getAttribute('title')).toBe('C:\\proyectos\\informe')
  })

  it('follows the page when it changes or drops the title meanwhile', async () => {
    let setTitle: (value: string | undefined) => void = () => undefined
    function Changing() {
      const [title, set] = useState<string | undefined>('Dictar')
      setTitle = set
      return (
        <>
          <button type="button" title={title}>
            <svg aria-hidden="true" />
          </button>
          <TitleTooltips />
        </>
      )
    }
    render(<Changing />)
    const button = screen.getByRole('button')
    hover(button)
    wait(TITLE_TIP_DELAY_MS)
    await act(async () => setTitle('Detener dictado'))
    expect(button.hasAttribute('title')).toBe(false)
    expect(shown()).toBe('Detener dictado')
    expect(screen.getByRole('button', { name: 'Detener dictado' })).toBe(button)
    await act(async () => setTitle(undefined))
    expect(shown()).toBeNull()
    leaveWindow(button)
    // React dropped it: putting it back would leave a title the page no longer has.
    expect(button.hasAttribute('title')).toBe(false)
    expect(button.hasAttribute('aria-label')).toBe(false)
    expect(button.hasAttribute(TITLE_STASH_ATTR)).toBe(false)
    await act(async () => setTitle('Dictar'))
    expect(button.getAttribute('title')).toBe('Dictar')
  })

  it('a title that appears under a still pointer is taken over too', async () => {
    let setTitle: (value: string | undefined) => void = () => undefined
    function Late() {
      const [title, set] = useState<string | undefined>(undefined)
      setTitle = set
      return (
        <>
          <button type="button" title={title}>
            Enviar
          </button>
          <TitleTooltips />
        </>
      )
    }
    render(<Late />)
    const button = screen.getByRole('button', { name: 'Enviar' })
    hover(button)
    await act(async () => setTitle('Enviar mensaje (Enter)'))
    expect(button.hasAttribute('title')).toBe(false)
    wait(TITLE_TIP_DELAY_MS)
    expect(shown()).toBe('Enviar mensaje (Enter)')
  })

  it('hides when its element goes away under the pointer', async () => {
    let setOpen: (value: boolean) => void = () => undefined
    function Closing() {
      const [open, set] = useState(true)
      setOpen = set
      return (
        <>
          {open && (
            <button type="button" title="Cerrar panel">
              <svg aria-hidden="true" />
            </button>
          )}
          <TitleTooltips />
        </>
      )
    }
    render(<Closing />)
    hover(screen.getByRole('button'))
    wait(TITLE_TIP_DELAY_MS)
    expect(shown()).toBe('Cerrar panel')
    await act(async () => setOpen(false))
    await act(async () => vi.advanceTimersToNextFrame())
    expect(shown()).toBeNull()
  })

  it('ignores titles that the system never shows as tooltips and touch pointers', () => {
    render(
      <>
        <iframe title="Vista previa" />
        <button type="button" title="Copiar">
          x
        </button>
        <TitleTooltips />
      </>,
    )
    const frame = document.querySelector('iframe')!
    hover(frame)
    expect(frame.getAttribute('title')).toBe('Vista previa')
    const button = screen.getByRole('button')
    fireEvent.pointerOver(button, { pointerType: 'touch' })
    expect(button.getAttribute('title')).toBe('Copiar')
  })

  it('without room in the window it leaves the system tooltip alone', () => {
    const width = window.innerWidth
    const height = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 80 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 80 })
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const size = this.classList.contains('r-title-tip') ? { width: 64, height: 70 } : { width: 64, height: 64 }
      return { x: 8, y: 8, left: 8, top: 8, right: 8 + size.width, bottom: 8 + size.height, ...size, toJSON: () => ({}) } as DOMRect
    })
    try {
      render(
        <>
          <button type="button" title="Rinari: trabajando · Revisando el informe">
            <svg aria-hidden="true" />
          </button>
          <TitleTooltips />
        </>,
      )
      const button = screen.getByRole('button')
      hover(button)
      expect(button.getAttribute('title')).toBe('Rinari: trabajando · Revisando el informe')
      wait(TITLE_TIP_DELAY_MS)
      expect(shown()).toBeNull()
    } finally {
      rect.mockRestore()
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
    }
  })

  it('calm motion opens and closes without animation', () => {
    const { rerender } = render(<Lesson calm />)
    const lesson = screen.getByRole('button', { name: 'Guardar como lección' })
    hover(lesson)
    wait(TITLE_TIP_DELAY_MS)
    expect(tip()?.hasAttribute('data-calm')).toBe(true)
    leaveWindow(lesson)
    // No exit animation to wait for.
    expect(tip()?.hidden).toBe(true)
    rerender(<Lesson />)
    expect(tip()?.hasAttribute('data-calm')).toBe(false)
  })

  it('unmounting gives every title back and removes its nodes', () => {
    const { unmount } = render(<Lesson />)
    const lesson = screen.getByRole('button', { name: 'Guardar como lección' })
    hover(lesson)
    wait(TITLE_TIP_DELAY_MS)
    unmount()
    expect(tip()).toBeNull()
    expect(document.querySelector('[data-r-title-descriptions]')).toBeNull()
  })
})

describe('placeTitleTip', () => {
  const viewport = { width: 800, height: 600 }
  const size = { width: 120, height: 28 }
  it('goes above, centred on its element', () => {
    expect(placeTitleTip({ left: 100, right: 140, top: 300, bottom: 320 }, size, viewport)).toEqual({ side: 'top', left: 60, top: 266 })
  })
  it('flips below near the top and stays inside the window horizontally', () => {
    expect(placeTitleTip({ left: 0, right: 20, top: 4, bottom: 24 }, size, viewport)).toEqual({ side: 'bottom', left: 8, top: 30 })
    expect(placeTitleTip({ left: 780, right: 800, top: 300, bottom: 320 }, size, viewport)?.left).toBe(800 - 8 - 120)
  })
  it('goes to a side in a low window, like the hands pill', () => {
    expect(placeTitleTip({ left: 340, right: 430, top: 10, bottom: 46 }, { width: 230, height: 28 }, { width: 440, height: 56 })).toEqual({ side: 'left', left: 104, top: 14 })
  })
  it('gives up when it fits nowhere, like the folded orb', () => {
    expect(placeTitleTip({ left: 8, right: 72, top: 8, bottom: 72 }, { width: 64, height: 70 }, { width: 80, height: 80 })).toBeNull()
  })
})

describe('every window with titles mounts the layer', () => {
  const sources = import.meta.glob(['/src/main.tsx', '/src/orb/OrbApp.tsx', '/src/hands/HandsApp.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  it.each(['/src/main.tsx', '/src/orb/OrbApp.tsx', '/src/hands/HandsApp.tsx'])('%s', (path) => {
    expect(sources[path]).toMatch(/<(App)?TitleTooltips\b/)
  })
})
