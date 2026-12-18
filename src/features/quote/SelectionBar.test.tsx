// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const { bridge } = installMockPlatform()
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DesktopContextMenu from '../../components/app-shell/DesktopContextMenu'
import MessageBubble from '../../components/MessageBubble'
import { ChatFileDropZone } from '../../components/composer/ChatFileDropZone'
import Composer from '../../components/composer/Composer'
import { I18nProvider } from '../../i18n'
import { useComposerStore } from '../../stores/composer'
import { usePresenceStore } from '../../stores/presence'
import { useSessionDockStore } from '../../stores/sessionDock'
import { useUIStore } from '../../stores/ui'
import { resetQuotesForTests, useQuoteStore } from './quoteStore'
import SelectionBar from './SelectionBar'

const CARD = { name: 'Citar el texto seleccionado' }
const findCard = () => screen.findByRole('group', CARD)
const queryCard = () => screen.queryByRole('group', CARD)

/** jsdom has no layout: a chat of 800×600 with its messages in view. */
function layoutBox(this: Element): DOMRect {
  if (this.matches('[data-quotable]')) return new DOMRect(40, 200, 600, 40)
  if (this.matches('[data-chat-draft]')) return new DOMRect(0, 0, 800, 600)
  return new DOMRect(0, 0, 0, 0)
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(layoutBox)
  window.localStorage.clear()
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
  usePresenceStore.setState({ enabled: false, sessionId: null })
  useUIStore.setState({ reduceMotion: false })
  resetQuotesForTests()
  bridge.copiedTexts.length = 0
  bridge.menus.length = 0
})

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  cleanup()
  vi.restoreAllMocks()
})

function composer(sessionId: string, onSend: (text: string) => Promise<boolean> = vi.fn(async () => true)) {
  return (
    <Composer
      placement="bottom"
      sessionId={sessionId}
      primary={false}
      acceptsGlobalFocus={false}
      onSend={onSend}
      isStreaming={false}
      onStop={vi.fn()}
      models={[]}
      activeAlias=""
      onUseModel={vi.fn()}
      onDiscoverModels={vi.fn()}
      onOpenProviders={vi.fn()}
      sessionMode="build"
      onModeChange={vi.fn()}
      reasoningEffort="off"
      onReasoningChange={vi.fn()}
      permissionProfile="workspace"
      effectivePermissionProfile="workspace"
      permissionProfilesV2
      onPermissionChange={vi.fn()}
      onSearchFiles={async () => ({ root: '/', files: [] })}
    />
  )
}

/** A chat like ChatView's: its root, a scrolling transcript with two messages and the work between them, and its composer. */
function Chat({ sessionId = 'ses_a', withComposer = true, onSend, assistantName }: { sessionId?: string; withComposer?: boolean; onSend?: (text: string) => Promise<boolean>; assistantName?: string }) {
  return (
    <ChatFileDropZone draftKey={sessionId} sessionId={sessionId} assistantName={assistantName}>
      <div data-testid="transcript" style={{ overflowY: 'auto' }}>
        <div data-testid="m1" data-quotable="">{'Primera línea\nSegunda línea'}</div>
        <p data-testid="work">Leyó 3 archivos</p>
        <div data-testid="m2" data-quotable="">Otro mensaje</div>
      </div>
      {withComposer && composer(sessionId, onSend)}
    </ChatFileDropZone>
  )
}

function renderWith(children: ReactNode) {
  return render(
    <I18nProvider lang="es">
      {children}
      <SelectionBar />
    </I18nProvider>,
  )
}

function selectText(node: Node, start: number, endNode: Node = node, end = (endNode.textContent ?? '').length) {
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(endNode, end)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
}

/** Select with the mouse: press, drag, release. */
function mouseSelect(testId: string, start = 0, end?: number) {
  const element = screen.getByTestId(testId)
  const node = element.firstChild!
  fireEvent.pointerDown(element, { button: 0 })
  selectText(node, start, node, end)
  fireEvent.pointerUp(element, { button: 0 })
}

const textarea = () => screen.getByRole('textbox', { name: 'Mensaje' }) as HTMLTextAreaElement
const replyField = () => screen.getByRole('textbox', { name: 'Responder a Rinari' }) as HTMLInputElement
const chips = () => screen.queryAllByTestId('composer-quote')

describe('the selection bar', () => {
  it('appears over text selected in a message, like Claude Code: the quoted line and «Responder a Rinari»', async () => {
    renderWith(<Chat />)
    mouseSelect('m1', 0, 8)
    const bar = await findCard()
    expect(bar.querySelector('.r-selcard-quote')?.textContent).toBe('Primera')
    expect(replyField().placeholder).toBe('Responder a Rinari')
    expect(screen.getByRole('button', { name: 'Citar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copiar' })).toBeTruthy()
    // Presencia is off: no «Preguntar a Rinari».
    expect(screen.queryByRole('button', { name: 'Preguntar a Rinari' })).toBeNull()
    // Above the selected line (the message starts at 200 px), never over it.
    expect(bar.dataset.side).toBe('above')
    expect(parseFloat(bar.style.top)).toBeLessThan(200)
    expect(bar.dataset.state).toBe('open')
  })

  it('names who answers in that chat', async () => {
    renderWith(<Chat assistantName="Investigadora" />)
    mouseSelect('m1', 0, 8)
    await findCard()
    expect(screen.getByRole('textbox', { name: 'Responder a Investigadora' })).toBeTruthy()
  })

  it('does not appear while the mouse is still selecting', async () => {
    renderWith(<Chat />)
    const element = screen.getByTestId('m1')
    fireEvent.pointerDown(element, { button: 0 })
    selectText(element.firstChild!, 0, element.firstChild!, 8)
    document.dispatchEvent(new Event('selectionchange'))
    await new Promise((resolve) => setTimeout(resolve, 220))
    expect(queryCard()).toBeNull()
    fireEvent.pointerUp(element, { button: 0 })
    await findCard()
  })

  it('appears for a keyboard selection too, and Tab reaches its field', async () => {
    renderWith(<Chat />)
    const node = screen.getByTestId('m2').firstChild!
    selectText(node, 0, node, 4)
    document.dispatchEvent(new Event('selectionchange'))
    await findCard()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(document.activeElement).toBe(replyField())
  })

  it('stays while the owner writes a reply, though the selection goes to the field', async () => {
    renderWith(<Chat />)
    mouseSelect('m1', 0, 8)
    await findCard()
    replyField().focus()
    window.getSelection()!.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
    fireEvent.wheel(screen.getByTestId('transcript'))
    fireEvent.scroll(screen.getByTestId('transcript'))
    await new Promise((resolve) => setTimeout(resolve, 220))
    expect(screen.getByTestId('selection-bar').dataset.state).toBe('open')
  })

  it('does not appear for a selection across two messages or outside messages', async () => {
    renderWith(<><Chat /><section data-testid="settings">Ajustes generales</section></>)
    const first = screen.getByTestId('m1').firstChild!
    const second = screen.getByTestId('m2').firstChild!
    for (const pick of [
      () => selectText(first, 3, second, 4),
      () => selectText(screen.getByTestId('work').firstChild!, 0, screen.getByTestId('work').firstChild!, 4),
      () => selectText(screen.getByTestId('settings').firstChild!, 0, screen.getByTestId('settings').firstChild!, 6),
    ]) {
      fireEvent.pointerDown(document.body, { button: 0 })
      pick()
      fireEvent.pointerUp(document.body, { button: 0 })
      document.dispatchEvent(new Event('selectionchange'))
      await new Promise((resolve) => setTimeout(resolve, 220))
      expect(queryCard()).toBeNull()
    }
  })

  it('hides on Escape and stays hidden for that selection', async () => {
    renderWith(<Chat />)
    mouseSelect('m1', 0, 8)
    await findCard()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.getByTestId('selection-bar').dataset.state).toBe('closed')
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())
    document.dispatchEvent(new Event('selectionchange'))
    await new Promise((resolve) => setTimeout(resolve, 220))
    expect(screen.queryByTestId('selection-bar')).toBeNull()
    // The selection is still there for Ctrl+C.
    expect(window.getSelection()?.toString()).toBe('Primera ')
  })

  it('hides on a click elsewhere and when the selection collapses', async () => {
    renderWith(<Chat />)
    mouseSelect('m1', 0, 8)
    await findCard()
    fireEvent.pointerDown(screen.getByTestId('work'), { button: 0 })
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())

    mouseSelect('m2', 0, 4)
    await findCard()
    window.getSelection()!.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())
  })

  it('hides when the owner scrolls the chat, not when the chat follows an answer', async () => {
    renderWith(<Chat />)
    mouseSelect('m1', 0, 8)
    await findCard()
    // The chat scrolling by itself (following the answer) only moves the bar.
    fireEvent.scroll(screen.getByTestId('transcript'))
    expect(screen.getByTestId('selection-bar').dataset.state).toBe('open')
    // A scroll elsewhere (a terminal in the side panel) does not touch it.
    fireEvent.wheel(document.body)
    const elsewhere = document.createElement('div')
    document.body.appendChild(elsewhere)
    fireEvent.scroll(elsewhere)
    expect(screen.getByTestId('selection-bar').dataset.state).toBe('open')
    // The owner's own scroll hides it.
    fireEvent.wheel(screen.getByTestId('transcript'))
    fireEvent.scroll(screen.getByTestId('transcript'))
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())
    elsewhere.remove()
  })

  it('enters and leaves without motion with «Reducir animaciones»', async () => {
    useUIStore.setState({ reduceMotion: true })
    renderWith(<Chat />)
    mouseSelect('m1', 0, 8)
    const bar = await findCard()
    expect(bar.hasAttribute('data-calm')).toBe(true)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByTestId('selection-bar')).toBeNull()
  })
})

describe('«Citar»', () => {
  it('leaves the quote as a chip above the box, focuses it and sends it with the next message', async () => {
    const onSend = vi.fn(async () => true)
    renderWith(<Chat onSend={onSend} />)
    useComposerStore.getState().setTextFor('ses_a', 'Mira esto:')
    mouseSelect('m1')
    await findCard()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Citar' }))
    // What was typed is untouched; the quote waits as a chip.
    expect(useComposerStore.getState().getDraft('ses_a').text).toBe('Mira esto:')
    expect(chips()).toHaveLength(1)
    expect(chips()[0].textContent).toContain('“Primera línea Segunda línea”')
    expect(chips()[0].textContent).not.toContain('Con respuesta')
    expect(chips()[0].getAttribute('title')).toBe('Primera línea\nSegunda línea')
    await waitFor(() => expect(document.activeElement).toBe(textarea()))
    await waitFor(() => expect(textarea().selectionStart).toBe('Mira esto:'.length))
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('> Primera línea\n> Segunda línea\n\nMira esto:', []))
    await waitFor(() => expect(chips()).toHaveLength(0))
  })

  it('with a reply written in the card: the chip says «Con respuesta» and the reply leaves after the quote', async () => {
    const onSend = vi.fn(async () => true)
    renderWith(<Chat onSend={onSend} />)
    mouseSelect('m2', 0, 4)
    await findCard()
    const user = userEvent.setup()
    await user.click(replyField())
    await user.keyboard('¿Qué significa?{Enter}')
    expect(chips()).toHaveLength(1)
    expect(chips()[0].textContent).toContain('Con respuesta')
    expect(chips()[0].getAttribute('title')).toBe('Otro\n\nTu respuesta: ¿Qué significa?')
    await waitFor(() => expect(document.activeElement).toBe(textarea()))
    // Only the quote: it can be sent as it is.
    fireEvent.click(screen.getByRole('button', { name: 'Enviar mensaje' }))
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('> Otro\n\n¿Qué significa?', []))
  })

  it('the cross takes a quote out', async () => {
    renderWith(<Chat />)
    mouseSelect('m1', 0, 7)
    await findCard()
    fireEvent.click(screen.getByRole('button', { name: 'Citar' }))
    expect(chips()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Quitar la cita' }))
    expect(chips()).toHaveLength(0)
    expect(useQuoteStore.getState().byDraft.ses_a).toBeUndefined()
  })

  it('a send that fails keeps the quote', async () => {
    const onSend = vi.fn(async () => false)
    renderWith(<Chat onSend={onSend} />)
    mouseSelect('m1', 0, 7)
    await findCard()
    fireEvent.click(screen.getByRole('button', { name: 'Citar' }))
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('> Primera', []))
    await waitFor(() => expect(chips()).toHaveLength(1))
  })

  it('goes to the composer of the chat the selection belongs to', async () => {
    renderWith(<><Chat sessionId="ses_a" /><Chat sessionId="ses_b" /></>)
    const second = screen.getAllByTestId('m2')[1]
    fireEvent.pointerDown(second, { button: 0 })
    selectText(second.firstChild!, 0, second.firstChild!, 4)
    fireEvent.pointerUp(second, { button: 0 })
    await findCard()
    fireEvent.click(screen.getByRole('button', { name: 'Citar' }))
    expect(useQuoteStore.getState().byDraft.ses_b?.map((quote) => quote.text)).toEqual(['Otro'])
    expect(useQuoteStore.getState().byDraft.ses_a).toBeUndefined()
    const boxes = screen.getAllByRole('textbox', { name: 'Mensaje' })
    await waitFor(() => expect(document.activeElement).toBe(boxes[1]))
  })
})

describe('«Copiar»', () => {
  it('copies the plain text and says so without moving the bar', async () => {
    renderWith(<Chat />)
    mouseSelect('m1')
    await findCard()
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }))
    await waitFor(() => expect(bridge.copiedTexts).toEqual(['Primera línea\nSegunda línea']))
    expect(await screen.findByRole('button', { name: 'Copiado' })).toBeTruthy()
    // Nothing goes to the composer.
    expect(chips()).toHaveLength(0)
  })
})

describe('«Preguntar a Rinari»', () => {
  it('is offered only when the «Rinari» side panel is, and never in her own chat', async () => {
    usePresenceStore.setState({ enabled: true, sessionId: 'ses_p' })
    const { unmount } = renderWith(<Chat sessionId="ses_p" withComposer={false} />)
    mouseSelect('m1', 0, 8)
    await findCard()
    expect(screen.queryByRole('button', { name: 'Preguntar a Rinari' })).toBeNull()
    unmount()
    window.getSelection()?.removeAllRanges()

    renderWith(<Chat sessionId="ses_a" withComposer={false} />)
    mouseSelect('m1', 0, 8)
    await findCard()
    expect(screen.getByRole('button', { name: 'Preguntar a Rinari' })).toBeTruthy()
    // Presencia turned off while it is open: the option goes away.
    act(() => usePresenceStore.setState({ enabled: false }))
    expect(screen.queryByRole('button', { name: 'Preguntar a Rinari' })).toBeNull()
  })

  it('opens the side panel and puts the quote in her box, focused once it mounts', async () => {
    usePresenceStore.setState({ enabled: true, sessionId: 'ses_p' })
    useComposerStore.getState().setTextFor('ses_p', '¿Qué opinas?')
    const { rerender } = renderWith(<Chat sessionId="ses_a" withComposer={false} />)
    mouseSelect('m1')
    await findCard()
    fireEvent.change(replyField(), { target: { value: 'revísalo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preguntar a Rinari' }))
    const layout = useSessionDockStore.getState().layoutFor('ses_a')
    expect(layout.visible).toBe(true)
    expect(layout.views).toContain('presence')
    expect(useQuoteStore.getState().byDraft.ses_p?.map((quote) => [quote.text, quote.reply])).toEqual([['Primera línea\nSegunda línea', 'revísalo']])
    expect(useQuoteStore.getState().byDraft.ses_a).toBeUndefined()
    const expected = '¿Qué opinas?'
    // The side panel mounts her conversation: its box takes the focus with the caret at the end.
    rerender(
      <I18nProvider lang="es">
        <Chat sessionId="ses_a" withComposer={false} />
        {composer('ses_p')}
        <SelectionBar />
      </I18nProvider>,
    )
    await waitFor(() => expect(document.activeElement).toBe(textarea()))
    await waitFor(() => expect(textarea().selectionStart).toBe(expected.length))
  })
})

describe('the context menu', () => {
  it('offers «Citar» next to «Copiar» for text selected in a message', async () => {
    renderWith(<><DesktopContextMenu /><Chat /></>)
    const message = screen.getByTestId('m1')
    selectText(message.firstChild!, 0, message.firstChild!, 7)
    fireEvent.contextMenu(message, { clientX: 10, clientY: 10 })
    await waitFor(() => expect(bridge.menus).toHaveLength(1))
    const items = bridge.menus[0].items
    expect(items.map((item) => ('text' in item ? item.text : ''))).toEqual(['Copiar', 'Citar'])
    const quote = items[1]
    if (quote.kind !== 'action') throw new Error('expected an action')
    act(() => quote.run())
    expect(chips().map((chip) => chip.getAttribute('title'))).toEqual(['Primera'])
    await waitFor(() => expect(document.activeElement).toBe(textarea()))
  })

  it('does not offer it for text outside messages', async () => {
    renderWith(<><DesktopContextMenu /><Chat /></>)
    const work = screen.getByTestId('work')
    selectText(work.firstChild!, 0, work.firstChild!, 4)
    fireEvent.contextMenu(work, { clientX: 10, clientY: 10 })
    await waitFor(() => expect(bridge.menus).toHaveLength(1))
    expect(bridge.menus[0].items.map((item) => ('text' in item ? item.text : ''))).toEqual(['Copiar'])
  })
})

describe('what a message lets quote', () => {
  it('marks the text of an answer and of the owner’s bubble, not the buttons under the answer', () => {
    const { container } = render(
      <I18nProvider lang="es">
        <MessageBubble message={{ id: 'a1', role: 'assistant', content: 'La respuesta', createdAt: 1 }} />
        <MessageBubble message={{ id: 'u1', role: 'user', content: 'Mi pregunta', createdAt: 1, origin: { kind: 'user' } }} />
      </I18nProvider>,
    )
    const quotable = Array.from(container.querySelectorAll('[data-quotable]'))
    expect(quotable.map((element) => element.textContent)).toEqual(['La respuesta', 'Mi pregunta'])
    expect(quotable[0].querySelector('button')).toBeNull()
  })

  it('draws the quotes of a sent message as quotes, not as «>» lines', () => {
    render(
      <I18nProvider lang="es">
        <MessageBubble message={{ id: 'u2', role: 'user', content: '> uno\n> dos\n\n¿por qué?', createdAt: 1, origin: { kind: 'user' } }} />
      </I18nProvider>,
    )
    const quote = screen.getByTestId('user-quote')
    expect(quote.tagName).toBe('BLOCKQUOTE')
    expect(quote.textContent).toBe('uno\ndos')
    expect(screen.getByTestId('user-message-bubble').textContent).toBe('uno\ndos¿por qué?')
  })
})
