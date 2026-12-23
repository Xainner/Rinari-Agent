// @vitest-environment jsdom
// The notice as Windows gets it: well formed whatever its text is, and with
// its id in its body, its buttons and its answer.
import { expect, it } from 'vitest'

import { noticeIdOf, noticeXml } from './noticeXml'

/** What is read of the parsed notice: the host's project has no DOM types. */
interface Tag {
  getAttribute(name: string): string | null
  readonly textContent: string | null
  readonly outerHTML: string
  readonly firstElementChild: Tag | null
}
interface Parsed {
  readonly documentElement: Tag
  querySelector(selector: string): Tag | null
  querySelectorAll(selector: string): Iterable<Tag>
}
const { DOMParser } = globalThis as unknown as { DOMParser: new () => { parseFromString(xml: string, type: string): Parsed } }

const parse = (xml: string) => {
  const document = new DOMParser().parseFromString(xml, 'text/xml')
  expect(document.querySelector('parsererror')).toBeNull()
  return document
}

it('a click on its body, on a button or on its answer says which notice it was', () => {
  const document = parse(noticeXml('id-1', { title: 'Logo', body: 'Ready', actions: ['Abrir', 'Revisar plan'], reply: { placeholder: 'Responder a Rinari', label: 'Responder' }, silent: true }))
  const toast = document.documentElement
  expect(toast.getAttribute('launch')).toBe('type=click&tag=id-1')
  const buttons = [...document.querySelectorAll('action')]
  expect(buttons.map((button) => [button.getAttribute('content'), button.getAttribute('arguments')])).toEqual([
    ['Abrir', 'type=action&action=0&tag=id-1'],
    ['Revisar plan', 'type=action&action=1&tag=id-1'],
    ['Responder', 'type=reply&tag=id-1'],
  ])
  for (const args of [toast.getAttribute('launch'), ...buttons.map((button) => button.getAttribute('arguments'))]) expect(noticeIdOf(args as string)).toBe('id-1')
  // The answer is written in its box, which comes first.
  expect(document.querySelector('actions')?.firstElementChild?.outerHTML).toBe('<input id="reply" type="text" placeHolderContent="Responder a Rinari"/>')
  expect(buttons[2].getAttribute('hint-inputId')).toBe('reply')
  expect(document.querySelector('audio')?.getAttribute('silent')).toBe('true')
})

it('any text is only text, also what XML cannot carry', () => {
  const title = '</text><action content="x"/> & «ñ» 😀'
  const document = parse(noticeXml('id-2', { title: `${title}\u0000\ud83d`, body: 'two\nlines', actions: ['"A" <b>'], silent: false }))
  expect([...document.querySelectorAll('text')].map((text) => text.textContent)).toEqual([title, 'two\nlines'])
  expect([...document.querySelectorAll('action')]).toHaveLength(1)
  expect(document.querySelector('action')?.getAttribute('content')).toBe('"A" <b>')
  expect(document.querySelector('audio')).toBeNull()
})

it('without buttons it asks for none, and arguments without an id name no notice', () => {
  expect(parse(noticeXml('id-3', { title: 'a', body: 'b', actions: [], silent: false })).querySelector('actions')).toBeNull()
  expect(noticeIdOf('')).toBeNull()
  expect(noticeIdOf('type=click')).toBeNull()
})
