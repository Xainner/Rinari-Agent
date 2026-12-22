/**
 * A notice as Windows reads it.
 *
 * Electron writes this XML by itself and puts the notice's id in its buttons,
 * but not in its body: a click on one whose object is gone (Rinari was closed,
 * or the notice was left in the system's list) does not say which notice it
 * was. Written here the body says it too, with the arguments Electron reads
 * back: `type`, `action` and `tag`.
 */

export interface NoticeText {
  title: string
  body: string
  /** The labels of its buttons, in order. */
  actions: string[]
  /** The box to answer in it, and the button that sends it. */
  reply?: { placeholder: string; label: string }
  silent: boolean
}

/** What XML 1.0 cannot carry, half an emoji included: one of them and Windows refuses the whole notice. */
const NOT_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu
const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

const xml = (text: string) => text.replace(NOT_XML, '').replace(/[&<>"]/g, (character) => ENTITIES[character])

export function noticeXml(id: string, notice: NoticeText): string {
  const button = (args: string, label: string, rest = '') =>
    `<action activationType="foreground" arguments="${xml(`${args}&tag=${id}`)}" content="${xml(label)}"${rest}/>`
  const actions = [
    ...(notice.reply ? [`<input id="reply" type="text" placeHolderContent="${xml(notice.reply.placeholder)}"/>`] : []),
    ...notice.actions.map((label, index) => button(`type=action&action=${index}`, label)),
    ...(notice.reply ? [button('type=reply', notice.reply.label, ' hint-inputId="reply"')] : []),
  ].join('')
  return [
    `<toast launch="${xml(`type=click&tag=${id}`)}">`,
    `<visual><binding template="ToastGeneric"><text>${xml(notice.title)}</text><text>${xml(notice.body)}</text></binding></visual>`,
    actions && `<actions>${actions}</actions>`,
    notice.silent && '<audio silent="true"/>',
    '</toast>',
  ].filter(Boolean).join('')
}

/** The notice an activation belongs to, read from its arguments; `null` if they do not say. */
export function noticeIdOf(args: string): string | null {
  return new URLSearchParams(args).get('tag') || null
}
