// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { placeBar } from './placeBar'
import { cleanSelectedText, formatQuote, messageSelection, messageWithQuotes } from './quote'
import { splitQuotes } from './QuotedText'
import { resetQuotesForTests, useQuoteStore } from './quoteStore'

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

describe('formatQuote', () => {
  it('quotes every line and ends with an empty line', () => {
    expect(formatQuote('Primera línea\nSegunda línea')).toBe('> Primera línea\n> Segunda línea\n\n')
  })

  it('keeps blank lines inside the quote and drops the blank edges of the selection', () => {
    expect(formatQuote('\n\nUno\n\nDos   \n\n')).toBe('> Uno\n>\n> Dos\n\n')
  })

  it('reads Windows line breaks and non-breaking spaces as plain ones', () => {
    expect(formatQuote('a\r\nb\u00a0c')).toBe('> a\n> b c\n\n')
  })
})

describe('messageWithQuotes', () => {
  it('is what was typed when there is no quote', () => {
    expect(messageWithQuotes([], 'hola')).toBe('hola')
  })

  it('puts each quote, then its reply, before what was typed', () => {
    expect(messageWithQuotes([{ text: 'uno\ndos' }], 'Mira esto')).toBe('> uno\n> dos\n\nMira esto')
    expect(messageWithQuotes([{ text: 'uno', reply: '¿por qué?' }, { text: 'dos' }], 'y esto')).toBe('> uno\n\n¿por qué?\n\n> dos\n\ny esto')
  })

  it('can leave with only the quotes', () => {
    expect(messageWithQuotes([{ text: 'uno', reply: 'explícalo' }], '')).toBe('> uno\n\nexplícalo')
  })
})

describe('splitQuotes', () => {
  it('separates the quotes of a sent message from what the owner wrote', () => {
    expect(splitQuotes('> uno\n>\n> dos\n\n¿por qué?\n\n> tres\n\ny esto')).toEqual([
      { kind: 'quote', text: 'uno\n\ndos' },
      { kind: 'text', text: '¿por qué?' },
      { kind: 'quote', text: 'tres' },
      { kind: 'text', text: 'y esto' },
    ])
  })

  it('leaves a message without quotes as one piece', () => {
    expect(splitQuotes('hola\n\nadiós')).toEqual([{ kind: 'text', text: 'hola\n\nadiós' }])
  })
})

describe('the quotes of a draft', () => {
  it('are added, taken with the message and put back if it fails', () => {
    resetQuotesForTests()
    const store = useQuoteStore.getState()
    store.add('ses_a', { text: 'uno' })
    store.add('ses_a', { text: 'dos', reply: '  ¿seguro?  ' })
    expect(useQuoteStore.getState().byDraft.ses_a.map((quote) => [quote.text, quote.reply])).toEqual([['uno', undefined], ['dos', '¿seguro?']])
    const taken = useQuoteStore.getState().take('ses_a')
    expect(taken).toHaveLength(2)
    expect(useQuoteStore.getState().byDraft.ses_a).toBeUndefined()
    useQuoteStore.getState().add('ses_a', { text: 'tres' })
    useQuoteStore.getState().restore('ses_a', taken)
    expect(useQuoteStore.getState().byDraft.ses_a.map((quote) => quote.text)).toEqual(['uno', 'dos', 'tres'])
    useQuoteStore.getState().remove('ses_a', taken[0].id)
    expect(useQuoteStore.getState().byDraft.ses_a.map((quote) => quote.text)).toEqual(['dos', 'tres'])
    expect(JSON.parse(window.localStorage.getItem('rinari.composer.quotes.v1') ?? '{}').ses_a).toHaveLength(2)
  })
})

describe('cleanSelectedText', () => {
  it('trims trailing spaces of each line and the blank lines around', () => {
    expect(cleanSelectedText('\n  uno  \ndos\t\n\n')).toBe('  uno\ndos')
  })
})

function chat(html: string): HTMLElement {
  document.body.innerHTML = html
  return document.body
}

function select(startNode: Node, startOffset: number, endNode: Node, endOffset: number) {
  const range = document.createRange()
  range.setStart(startNode, startOffset)
  range.setEnd(endNode, endOffset)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  return selection
}

const text = (selector: string) => document.querySelector(selector)!.firstChild!

describe('messageSelection', () => {
  const layout = `
    <div data-chat-draft="ses_a" data-chat-session="ses_a">
      <div id="m1" data-quotable="">Uno dos tres</div>
      <div id="m2" data-quotable="">Cuatro cinco</div>
      <p id="work">Leyó 3 archivos</p>
      <button id="after">Copiar respuesta</button>
    </div>
    <div data-quotable="" id="loose">Fuera de un chat</div>
    <section id="settings">Ajustes</section>`

  it('finds the message, its chat and the selected text', () => {
    chat(layout)
    const found = messageSelection(select(text('#m1'), 4, text('#m1'), 12))
    expect(found).toMatchObject({ text: 'dos tres', draftKey: 'ses_a', sessionId: 'ses_a' })
    expect(found?.message.id).toBe('m1')
  })

  it('ignores a collapsed selection', () => {
    chat(layout)
    expect(messageSelection(select(text('#m1'), 3, text('#m1'), 3))).toBeNull()
  })

  it('ignores a selection across two messages', () => {
    chat(layout)
    expect(messageSelection(select(text('#m1'), 4, text('#m2'), 6))).toBeNull()
  })

  it('accepts a selection that ends just past the message with nothing selected there (triple click)', () => {
    chat(layout)
    const found = messageSelection(select(text('#m1'), 0, document.querySelector('#m2')!, 0))
    expect(found?.message.id).toBe('m1')
    expect(found?.text).toBe('Uno dos tres')
  })

  it('ignores a selection that runs from a message into the work around it', () => {
    chat(layout)
    expect(messageSelection(select(text('#m2'), 0, text('#work'), 4))).toBeNull()
  })

  it('ignores text outside messages and messages outside a chat', () => {
    chat(layout)
    expect(messageSelection(select(text('#work'), 0, text('#work'), 4))).toBeNull()
    expect(messageSelection(select(text('#settings'), 0, text('#settings'), 4))).toBeNull()
    expect(messageSelection(select(text('#loose'), 0, text('#loose'), 5))).toBeNull()
  })

  it('ignores an editable place inside a message', () => {
    chat(`<div data-chat-draft="ses_a"><div data-quotable=""><div id="edit" contenteditable="true">Editable</div></div></div>`)
    expect(messageSelection(select(text('#edit'), 0, text('#edit'), 4))).toBeNull()
  })
})

describe('placeBar', () => {
  const size = { width: 200, height: 34 }
  const bounds = { top: 50, bottom: 650 }

  it('goes above the first line of the selection, centred on it, without covering it', () => {
    const spot = placeBar({ lines: [{ top: 300, bottom: 320, left: 100, right: 400 }, { top: 320, bottom: 340, left: 40, right: 700 }], bounds, size, viewportWidth: 1200 })
    expect(spot).toEqual({ x: 150, y: 258, side: 'above' })
    expect(spot!.y + size.height).toBeLessThanOrEqual(300)
  })

  it('goes below the last line when there is no room above', () => {
    const spot = placeBar({ lines: [{ top: 60, bottom: 80, left: 100, right: 300 }, { top: 80, bottom: 100, left: 40, right: 140 }], bounds, size, viewportWidth: 1200 })
    expect(spot).toEqual({ x: 6, y: 108, side: 'below' })
    expect(spot!.y).toBeGreaterThanOrEqual(100)
  })

  it('stays inside the window', () => {
    const spot = placeBar({ lines: [{ top: 300, bottom: 320, left: 1150, right: 1190 }], bounds, size, viewportWidth: 1200 })
    expect(spot!.x).toBe(1200 - 200 - 6)
  })

  it('sits at the top edge only when the selection fills the visible area', () => {
    const spot = placeBar({ lines: [{ top: 0, bottom: 900, left: 100, right: 300 }], bounds, size, viewportWidth: 1200 })
    expect(spot?.side).toBe('inside')
    expect(spot?.y).toBe(56)
  })

  it('has no place for a selection scrolled out of sight', () => {
    expect(placeBar({ lines: [{ top: 700, bottom: 720, left: 0, right: 10 }], bounds, size, viewportWidth: 1200 })).toBeNull()
  })
})
