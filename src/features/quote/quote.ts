import { requestComposerFocusAtEnd } from '../../components/composer/focusComposer'
import { usePresenceStore } from '../../stores/presence'
import { useSessionDockStore } from '../../stores/sessionDock'
import { useQuoteStore, type DraftQuote } from './quoteStore'

/**
 * Quoting from a message (the selection bar and the context menu).
 *
 * A message marks the text that can be quoted with `data-quotable`: the
 * owner's bubble, a message sent during a turn, what Rinari writes while she
 * works and her answer, not their buttons. The chat around it (`ChatFileDropZone`) says which draft receives
 * the quote (`data-chat-draft`) and which conversation it is
 * (`data-chat-session`).
 */
export const QUOTABLE_SELECTOR = '[data-quotable]'
export const CHAT_SCOPE_SELECTOR = '[data-chat-draft]'
/** Editable places never show the bar, even if one ends up inside a message. */
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'

export interface MessageSelection {
  /** The selected text, as the owner sees it (line breaks kept). */
  text: string
  /** The message (its quotable text) the selection lives in. */
  message: HTMLElement
  /** The chat root: transcript and composer. */
  scope: HTMLElement
  /** The draft of that chat's composer. */
  draftKey: string
  /** The conversation, or '' before it exists. */
  sessionId: string
  /** Who answers in that chat: «Responder a …». */
  assistantName: string
  range: Range
}

function elementOf(node: Node | null): Element | null {
  if (!node) return null
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
}

/** Whether the part of `range` that falls outside `message` has no text (a triple click lands just past the end). */
function outsideIsBlank(range: Range, message: Element): boolean {
  const inner = document.createRange()
  inner.selectNodeContents(message)
  if (range.compareBoundaryPoints(Range.START_TO_START, inner) < 0) {
    const before = range.cloneRange()
    before.setEnd(inner.startContainer, inner.startOffset)
    if (before.toString().trim()) return false
  }
  if (range.compareBoundaryPoints(Range.END_TO_END, inner) > 0) {
    const after = range.cloneRange()
    after.setStart(inner.endContainer, inner.endOffset)
    if (after.toString().trim()) return false
  }
  return true
}

/** The selected text without the blank edges a selection drags along. */
export function cleanSelectedText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/^\n+|\n+$/g, '')
}

/**
 * The selection when it lies inside one message of a chat, or `null`: nothing
 * selected, two messages, or anything outside a message (the composer, an
 * editor, settings).
 */
export function messageSelection(selection: Selection | null): MessageSelection | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const start = elementOf(range.startContainer)
  const end = elementOf(range.endContainer)
  if (start?.closest(EDITABLE_SELECTOR) || end?.closest(EDITABLE_SELECTOR)) return null
  const startMessage = start?.closest<HTMLElement>(QUOTABLE_SELECTOR) ?? null
  const endMessage = end?.closest<HTMLElement>(QUOTABLE_SELECTOR) ?? null
  const message = startMessage ?? endMessage
  if (!message) return null
  if (startMessage !== endMessage && !outsideIsBlank(range, message)) return null
  const scope = message.closest<HTMLElement>(CHAT_SCOPE_SELECTOR)
  const draftKey = scope?.dataset.chatDraft
  if (!scope || !draftKey) return null
  const text = cleanSelectedText(selection.toString())
  if (!text.trim()) return null
  return {
    text,
    message,
    scope,
    draftKey,
    sessionId: scope.dataset.chatSession ?? '',
    assistantName: scope.dataset.chatAssistant || 'Rinari',
    // A copy: the selection's own range changes when the owner clicks into the card.
    range: range.cloneRange(),
  }
}

/** `text` as a Markdown quote: `> ` on every line, then an empty line. */
export function formatQuote(text: string): string {
  const lines = cleanSelectedText(text).split('\n').map((line) => (line.trim() ? `> ${line}` : '>'))
  return `${lines.join('\n')}\n\n`
}

/** The message that leaves the composer: each quote (and its reply), then what was typed. */
export function messageWithQuotes(quotes: readonly Pick<DraftQuote, 'text' | 'reply'>[], text: string): string {
  const quoted = quotes.map((quote) => `${formatQuote(quote.text)}${quote.reply?.trim() ? `${quote.reply.trim()}\n\n` : ''}`).join('')
  return `${quoted}${text}`.replace(/\s+$/, '')
}

/**
 * Adds the quote (and the reply written in the card) to a draft as a chip and
 * focuses its box with the caret after its text. `scope` picks the box of the
 * chat the selection came from.
 */
export function quoteIntoDraft(draftKey: string, text: string, options: { reply?: string; scope?: Element } = {}): void {
  useQuoteStore.getState().add(draftKey, { text, reply: options.reply })
  requestComposerFocusAtEnd(draftKey, options.scope)
}

/** «Citar»: into the composer of the chat the selection belongs to. */
export function quoteSelection(selection: Pick<MessageSelection, 'text' | 'draftKey' | 'scope'>, reply?: string): void {
  quoteIntoDraft(selection.draftKey, selection.text, { reply, scope: selection.scope })
}

/**
 * The Presencia conversation that «Preguntar a Rinari» writes to from this
 * chat, or `null` when its side panel is not offered there: Presencia off,
 * no conversation yet, or this chat is hers. Same rule as the panel's button.
 */
export function presenceTargetFor(
  sessionId: string,
  presence: { enabled: boolean; sessionId: string | null } = usePresenceStore.getState(),
): string | null {
  const { enabled, sessionId: presenceId } = presence
  if (!enabled || !presenceId || !sessionId || sessionId === presenceId) return null
  return presenceId
}

/** «Preguntar a Rinari»: the quote goes to the box of the «Rinari» side panel of this chat, opened if closed. */
export function askRinariAbout(selection: Pick<MessageSelection, 'text' | 'sessionId'>, reply?: string): boolean {
  const presenceId = presenceTargetFor(selection.sessionId)
  if (!presenceId) return false
  useSessionDockStore.getState().openView(selection.sessionId, 'presence')
  // Her box exists once the view is mounted; until then the request waits for it.
  quoteIntoDraft(presenceId, selection.text, { reply })
  return true
}
