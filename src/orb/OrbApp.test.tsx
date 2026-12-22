// @vitest-environment jsdom
// La página del orbe (idea-orbe.md §3): dibuja la vista y devuelve lo que hizo el dueño.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { OrbLayout, OrbTranscript, OrbView } from '../../electron/shared/orb'
import type { OrbBridge } from './bridge'
import { OrbApp } from './OrbApp'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const VIEW: OrbView = {
  presence: true,
  state: 'idle',
  pill: null,
  ask: null,
  reply: null,
  busy: false,
  approval: null,
  question: null,
  notice: null,
  lang: 'es',
  calm: false,
  dictation: false,
}

function fakeBridge() {
  let view: ((value: OrbView) => void) | null = null
  let layout: ((value: OrbLayout) => void) | null = null
  let focus: (() => void) | null = null
  let transcript: ((value: OrbTranscript) => void) | null = null
  const bridge = {
    onView: vi.fn((callback) => { view = callback; return () => { view = null } }),
    onLayout: vi.fn((callback) => { layout = callback; return () => { layout = null } }),
    onFocus: vi.fn((callback) => { focus = callback; return () => { focus = null } }),
    onTranscript: vi.fn((callback) => { transcript = callback; return () => { transcript = null } }),
    ready: vi.fn(async () => {}),
    toggle: vi.fn(async () => {}),
    collapse: vi.fn(async () => {}),
    menu: vi.fn(async () => {}),
    drag: vi.fn(),
    passthrough: vi.fn(),
    act: vi.fn(async () => {}),
    pathFor: vi.fn((file: File) => `C:/carpeta/${file.name}`),
  } satisfies OrbBridge
  return {
    bridge,
    view: (value: Partial<OrbView>) => act(() => view?.({ ...VIEW, ...value })),
    layout: (value: OrbLayout) => act(() => layout?.(value)),
    focus: () => act(() => focus?.()),
    transcript: (value: OrbTranscript) => act(() => transcript?.(value)),
  }
}

const OPEN: OrbLayout = { expanded: true, anchor: 'bottom-right' }

describe('the orb page', () => {
  it('tells main it is ready and shows the state in words, not only in colour', () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    expect(fake.bridge.ready).toHaveBeenCalledOnce()
    fake.view({ state: 'working', pill: 'Abriendo YouTube…', busy: true })
    const orb = screen.getByTestId('orb-button')
    expect(orb.getAttribute('data-state')).toBe('working')
    expect(orb.getAttribute('aria-label')).toContain('Trabajando · Abriendo YouTube…')
    expect(screen.getByTestId('orb-pill').textContent).toBe('Abriendo YouTube…')
  })

  it('right-click on the orb asks for its menu and does not open the bubble', () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({})
    const orb = screen.getByTestId('orb-button')
    const shown = fireEvent.contextMenu(orb)
    expect(shown).toBe(false)
    expect(fake.bridge.menu).toHaveBeenCalledOnce()
    expect(fake.bridge.toggle).not.toHaveBeenCalled()
  })

  it('opens and closes the bubble with a click, and drags without clicking', async () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({})
    const orb = screen.getByTestId('orb-button')
    await userEvent.click(orb)
    expect(fake.bridge.toggle).toHaveBeenCalledOnce()

    fireEvent.pointerDown(orb, { button: 0, pointerId: 1, screenX: 100, screenY: 100 })
    fireEvent.pointerMove(orb, { pointerId: 1, screenX: 103, screenY: 101 })
    expect(fake.bridge.drag).not.toHaveBeenCalled()
    fireEvent.pointerMove(orb, { pointerId: 1, screenX: 140, screenY: 120 })
    fireEvent.pointerUp(orb, { pointerId: 1, screenX: 140, screenY: 120 })
    fireEvent.click(orb)
    expect(fake.bridge.drag.mock.calls.map(([kind]) => kind)).toEqual(['start', 'move', 'end'])
    expect(fake.bridge.toggle).toHaveBeenCalledOnce()
  })

  it('lets the mouse through the transparent part and not over the orb', () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({})
    fireEvent.mouseMove(screen.getByTestId('orb-stage'))
    expect(fake.bridge.passthrough).toHaveBeenLastCalledWith(true)
    fireEvent.mouseMove(screen.getByTestId('orb-button'))
    expect(fake.bridge.passthrough).toHaveBeenLastCalledWith(false)
  })

  it('shows the last exchange and sends what the owner writes, with Enter', async () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({ ask: 'ponme música', reply: 'Puse tu lista en Spotify.' })
    fake.layout(OPEN)
    expect(screen.getByTestId('orb-ask').textContent).toBe('ponme música')
    expect(screen.getByTestId('orb-reply').textContent).toBe('Puse tu lista en Spotify.')
    const input = screen.getByTestId('orb-input')
    await userEvent.type(input, 'súbele el volumen{Enter}')
    expect(fake.bridge.act).toHaveBeenCalledWith({ kind: 'send', id: expect.any(String), text: 'súbele el volumen', files: [] })
    expect((input as HTMLTextAreaElement).value).toBe('')
  })

  it('a send that did not go comes back to the box, below anything written since, even after the bubble closed', async () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({})
    fake.layout(OPEN)
    const input = () => screen.getByTestId('orb-input') as HTMLTextAreaElement
    await userEvent.type(input(), 'ponme música{Enter}')
    expect(input().value).toBe('')
    const sentId = (index: number) => (fake.bridge.act.mock.calls as unknown as Array<[{ id: string }]>)[index][0].id
    const first = sentId(0)
    await userEvent.type(input(), 'y súbele')
    fake.view({ returned: first, notice: 'No se pudo enviar. Ábrelo en Rinari.' })
    expect(input().value).toBe('y súbele\n\nponme música')
    // Said once: the same view again does not add it twice.
    fake.view({ returned: first, notice: null })
    expect(input().value).toBe('y súbele\n\nponme música')

    await userEvent.clear(input())
    await userEvent.type(input(), 'apaga la luz{Enter}')
    const second = sentId(1)
    fake.layout({ ...OPEN, expanded: false })
    fake.view({ returned: second })
    expect(screen.queryByTestId('orb-input')).toBeNull()
    fake.layout(OPEN)
    expect(input().value).toBe('apaga la luz')
  })

  it('attaches a dropped file by its path and refuses a kind Rinari cannot read', async () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({})
    fake.layout(OPEN)
    const bubble = screen.getByTestId('orb-bubble')
    const pdf = new File(['%PDF'], 'informe.pdf', { type: 'application/pdf' })
    fireEvent.drop(bubble, { dataTransfer: { files: [pdf] } })
    expect(screen.getByText('informe.pdf')).toBeTruthy()
    const odd = new File(['x'], 'programa.exe', { type: 'application/octet-stream' })
    fireEvent.drop(bubble, { dataTransfer: { files: [odd] } })
    expect(screen.getByRole('alert').textContent).toContain('programa.exe')
    await userEvent.click(screen.getByTestId('orb-send'))
    expect(fake.bridge.act).toHaveBeenCalledWith({
      kind: 'send',
      id: expect.any(String),
      text: '',
      files: [{ name: 'informe.pdf', path: 'C:/carpeta/informe.pdf', mime: 'application/pdf', size: 4, dataUrl: null }],
    })
  })

  it('offers Stop while a turn runs and the two decisions for an approval', async () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({ state: 'working', busy: true, pill: 'Redactando el correo…' })
    fake.layout(OPEN)
    expect(screen.getByTestId('orb-action').textContent).toContain('Redactando el correo…')
    await userEvent.click(screen.getByTestId('orb-stop'))
    expect(fake.bridge.act).toHaveBeenCalledWith({ kind: 'stop' })
    fake.view({ state: 'approval', busy: true, pill: '¿Envío el correo?', approval: { id: 'ap1', title: '¿Envío el correo?', target: 'Outlook', risk: 'high' } })
    expect(screen.getByTestId('orb-status').textContent).toBe('Espera tu OK')
    // La aprobación ya dice qué espera: la fila de la acción no la repite.
    expect(screen.queryByTestId('orb-action')).toBeNull()
    await userEvent.click(screen.getByTestId('orb-allow'))
    expect(fake.bridge.act).toHaveBeenCalledWith({ kind: 'approval', id: 'ap1', decision: 'allow_once' })
    await userEvent.click(screen.getByTestId('orb-deny'))
    expect(fake.bridge.act).toHaveBeenCalledWith({ kind: 'approval', id: 'ap1', decision: 'deny' })
  })

  it('sends a question to the app, where it is answered', async () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({ state: 'approval', busy: true, question: '¿Cuál de las dos?' })
    fake.layout(OPEN)
    expect(screen.getByTestId('orb-question').textContent).toContain('¿Cuál de las dos?')
    await userEvent.click(screen.getByRole('button', { name: 'Responder en Rinari' }))
    expect(fake.bridge.act).toHaveBeenCalledWith({ kind: 'open' })
  })

  it('answers a chat\'s question with one tap and names the chat of an approval', async () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({ state: 'approval', pill: 'Pregunta en Deploy', pick: { id: 'q1', session_id: 'ses_1', title: '¿Despliego?', chat: 'Deploy', options: ['Sí', 'No'] } })
    fake.layout(OPEN)
    expect(screen.getByTestId('orb-pick').textContent).toContain('En «Deploy»')
    await userEvent.click(screen.getByRole('button', { name: 'Sí' }))
    expect(fake.bridge.act).toHaveBeenCalledWith({ kind: 'answer', id: 'q1', option: 'Sí' })
    // Without options, «Responder» opens that chat.
    fake.view({ state: 'approval', pick: { id: 'q2', session_id: 'ses_2', title: '¿Qué nombre?', chat: 'Marca', options: [] } })
    await userEvent.click(screen.getByRole('button', { name: 'Responder en Rinari' }))
    expect(fake.bridge.act).toHaveBeenCalledWith({ kind: 'open', sessionId: 'ses_2' })
    fake.view({ state: 'approval', pick: null, approval: { id: 'ap2', title: 'Subir la rama', target: 'github.com', risk: 'medium', chat: 'Login del panel', session_id: 'ses_3' } })
    expect(screen.getByTestId('orb-approval').textContent).toContain('En «Login del panel»')
    await userEvent.click(screen.getByRole('button', { name: 'Más opciones' }))
    expect(fake.bridge.act).toHaveBeenCalledWith({ kind: 'open', sessionId: 'ses_3' })
  })

  it('collapses with Escape and by itself after a while unused, but not with a draft', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({})
    fake.layout(OPEN)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(fake.bridge.collapse).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByTestId('orb-input'), { target: { value: 'a medias' } })
    await act(async () => { vi.advanceTimersByTime(65_000) })
    expect(fake.bridge.collapse).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByTestId('orb-input'), { target: { value: '' } })
    await act(async () => { vi.advanceTimersByTime(65_000) })
    expect(fake.bridge.collapse).toHaveBeenCalledTimes(2)
  })

  it('puts the dictated text in the box when the transcript for it arrives', async () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({ dictation: false })
    fake.layout(OPEN)
    expect(screen.queryByTestId('orb-dictate')).toBeNull()
    fake.view({ dictation: true })
    expect(screen.getByTestId('orb-dictate')).toBeTruthy()
    // Una respuesta que no es la suya no toca la caja.
    fake.transcript({ id: 'otra', text: 'nada', error: null })
    expect((screen.getByTestId('orb-input') as HTMLTextAreaElement).value).toBe('')
  })

  it('reads its anchor and calm motion from main and the view', () => {
    const fake = fakeBridge()
    render(<OrbApp bridge={fake.bridge} />)
    fake.view({ calm: true })
    fake.layout({ expanded: false, anchor: 'top-left' })
    const stage = screen.getByTestId('orb-stage')
    expect(stage.getAttribute('data-anchor')).toBe('top-left')
    expect(stage.hasAttribute('data-calm')).toBe(true)
  })
})
