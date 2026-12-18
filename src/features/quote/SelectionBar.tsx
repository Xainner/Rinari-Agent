import { ArrowUp, Check, Copy, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { copyText } from '../../lib/clipboard'
import { useCalmMotion } from '../../lib/motion'
import { usePresenceStore } from '../../stores/presence'
import { placeBar, type BarRect } from './placeBar'
import { askRinariAbout, messageSelection, presenceTargetFor, quoteSelection, type MessageSelection } from './quote'

interface Boundary { anchorNode: Node | null; anchorOffset: number; focusNode: Node | null; focusOffset: number }
type Shown = MessageSelection & { boundary: Boundary }

/** A keyboard selection settles before the card shows (it would flicker while Shift+arrows extends it). */
const KEYBOARD_SETTLE_MS = 160
/** A scroll this soon after a wheel, a touch or a scroll key is the owner's: it hides the card. */
const USER_SCROLL_MS = 300
/** The exit animation (`.r-selcard[data-state=closed]`); a timer ends it, not `animationend`. */
const LEAVE_MS = 100
const COPIED_MS = 1600
/** The quoted text stays painted while the owner types in the card (the selection itself goes). */
const HIGHLIGHT = 'rinari-quote'
const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', ' ', 'ArrowUp', 'ArrowDown'])
const INTERACTIVE = 'input, textarea, select, button, a[href], [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

function boundaryOf(selection: Selection | null): Boundary | null {
  if (!selection) return null
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  return { anchorNode, anchorOffset, focusNode, focusOffset }
}

function sameBoundary(a: Boundary | null, b: Boundary | null): boolean {
  return Boolean(a && b && a.anchorNode === b.anchorNode && a.anchorOffset === b.anchorOffset && a.focusNode === b.focusNode && a.focusOffset === b.focusOffset)
}

/** The selection's line boxes inside the message (a triple click adds an empty box past its end). */
function selectionLines(range: Range, message: HTMLElement): BarRect[] {
  const box = message.getBoundingClientRect()
  const lines = typeof range.getClientRects === 'function'
    ? Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0 && rect.bottom > box.top && rect.top < box.bottom)
    : []
  if (lines.length) return lines
  const whole = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : box
  return [whole.width > 0 || whole.height > 0 ? whole : box]
}

/** The visible part of the transcript that holds the message: its scrolling box, or the chat. */
function visibleBounds(message: HTMLElement, scope: HTMLElement): { top: number; bottom: number } {
  let box: DOMRect = scope.getBoundingClientRect()
  for (let element = message.parentElement; element && element !== scope; element = element.parentElement) {
    const overflow = getComputedStyle(element).overflowY
    if ((overflow === 'auto' || overflow === 'scroll') && element.scrollHeight > element.clientHeight + 1) {
      box = element.getBoundingClientRect()
      break
    }
  }
  return { top: Math.max(0, box.top), bottom: Math.min(window.innerHeight, box.bottom) }
}

function paintQuoted(range: Range | null) {
  const registry = typeof CSS !== 'undefined' ? CSS.highlights : undefined
  if (!registry || typeof Highlight === 'undefined') return
  if (range) registry.set(HIGHLIGHT, new Highlight(range))
  else registry.delete(HIGHLIGHT)
}

/**
 * The card over text selected in a message, like Claude Code's: the quoted
 * line and «Responder a Rinari». Enter (or the arrow) leaves the quote as a
 * chip in the chat's composer, with the reply if one was written; «Copiar»
 * copies it, and «Preguntar a Rinari» takes it to the «Rinari» side panel
 * when that panel is offered for the chat. Mounted once per window; it reads
 * the selection, so a selection made with the keyboard shows it too (Tab
 * then reaches it).
 */
export default function SelectionBar() {
  const { t } = useI18n()
  const calm = useCalmMotion()
  const presenceEnabled = usePresenceStore((state) => state.enabled)
  const presenceId = usePresenceStore((state) => state.sessionId)
  const [shown, setShown] = useState<Shown | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [reply, setReply] = useState('')
  const barRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const shownRef = useRef<Shown | null>(null)
  const leavingRef = useRef(false)
  const calmRef = useRef(calm)
  calmRef.current = calm
  /** The selection the owner closed the card for: it stays closed until the selection changes. */
  const dismissedRef = useRef<Boundary | null>(null)
  const pointerHeldRef = useRef(false)
  const userScrollAtRef = useRef(0)
  const returnFocusRef = useRef<Element | null>(null)
  const settleTimer = useRef<number | undefined>(undefined)
  const leaveTimer = useRef<number | undefined>(undefined)
  const copiedTimer = useRef<number | undefined>(undefined)

  /** The owner is in the card (typing a reply): selection changes and the chat's own scrolls leave it alone. */
  const focusedInside = () => Boolean(barRef.current?.contains(document.activeElement))

  const commit = useCallback((next: Shown | null, isLeaving: boolean) => {
    shownRef.current = next
    leavingRef.current = isLeaving
    setShown(next)
    setLeaving(isLeaving)
  }, [])

  const hide = useCallback((dismiss = false) => {
    if (dismiss) dismissedRef.current = boundaryOf(window.getSelection())
    window.clearTimeout(settleTimer.current)
    const current = shownRef.current
    if (!current || leavingRef.current) return
    paintQuoted(null)
    // Focus inside the card goes back to where it came from, not to nowhere.
    if (barRef.current?.contains(document.activeElement)) {
      ;(document.activeElement as HTMLElement).blur()
      const back = returnFocusRef.current
      if (back instanceof HTMLElement && back !== document.body && back.isConnected) back.focus()
    }
    returnFocusRef.current = null
    if (calmRef.current) {
      commit(null, false)
      return
    }
    commit(current, true)
    window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => {
      if (leavingRef.current) commit(null, false)
    }, LEAVE_MS)
  }, [commit])

  /** Puts the card next to the selection, or hides it if the selection left the view. */
  const place = useCallback(() => {
    const current = shownRef.current
    const bar = barRef.current
    if (!current || !bar || leavingRef.current) return
    if (!current.message.isConnected) {
      hide()
      return
    }
    const spot = placeBar({
      lines: selectionLines(current.range, current.message),
      bounds: visibleBounds(current.message, current.scope),
      size: { width: bar.offsetWidth, height: bar.offsetHeight },
      viewportWidth: window.innerWidth,
    })
    if (!spot) {
      // While the owner types a reply, the card stays where it was.
      if (!focusedInside()) hide(true)
      return
    }
    bar.style.left = `${spot.x}px`
    bar.style.top = `${spot.y}px`
    bar.dataset.side = spot.side
  }, [hide])

  const evaluate = useCallback(() => {
    window.clearTimeout(settleTimer.current)
    if (focusedInside()) return
    const selection = window.getSelection()
    const found = messageSelection(selection)
    if (!found) {
      dismissedRef.current = null
      hide()
      return
    }
    const boundary = boundaryOf(selection)
    if (sameBoundary(dismissedRef.current, boundary)) return
    dismissedRef.current = null
    const current = shownRef.current
    if (current && !leavingRef.current && sameBoundary(current.boundary, boundary)) {
      place()
      return
    }
    window.clearTimeout(leaveTimer.current)
    window.clearTimeout(copiedTimer.current)
    setCopied(false)
    setReply('')
    commit({ ...found, boundary: boundary! }, false)
  }, [commit, hide, place])

  const canAsk = shown ? presenceTargetFor(shown.sessionId, { enabled: presenceEnabled, sessionId: presenceId }) !== null : false
  useLayoutEffect(() => {
    if (shown && !leaving) place()
  }, [shown, leaving, canAsk, place])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (barRef.current?.contains(event.target as Node)) return
      // A right click keeps it: the context menu offers «Citar» too.
      if (event.button > 0) return
      pointerHeldRef.current = true
      dismissedRef.current = null
      hide()
    }
    const onPointerUp = () => {
      if (!pointerHeldRef.current) return
      pointerHeldRef.current = false
      // The selection of a click, a double or a triple click is final after this event.
      window.clearTimeout(settleTimer.current)
      settleTimer.current = window.setTimeout(evaluate, 0)
    }
    const onSelectionChange = () => {
      if (pointerHeldRef.current || focusedInside()) return
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed) {
        dismissedRef.current = null
        hide()
        return
      }
      const current = shownRef.current
      if (current && !sameBoundary(current.boundary, boundaryOf(selection))) hide()
      window.clearTimeout(settleTimer.current)
      settleTimer.current = window.setTimeout(evaluate, KEYBOARD_SETTLE_MS)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const current = shownRef.current
      const inBar = barRef.current?.contains(event.target as Node) ?? false
      if (!inBar && SCROLL_KEYS.has(event.key) && !event.shiftKey) userScrollAtRef.current = Date.now()
      if (!current || leavingRef.current) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        hide(true)
        return
      }
      if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !inBar) {
        const active = document.activeElement
        const neutral = !active || active === document.body || (current.scope.contains(active) && !active.closest(INTERACTIVE))
        if (!neutral || !inputRef.current) return
        event.preventDefault()
        returnFocusRef.current = active
        inputRef.current.focus()
      }
    }
    // Focus that goes elsewhere (a dialog, a field, the composer) takes the card with it.
    const onFocusIn = (event: FocusEvent) => {
      const current = shownRef.current
      const target = event.target
      if (!current || leavingRef.current || !(target instanceof Element)) return
      if (barRef.current?.contains(target)) return
      if (current.scope.contains(target) && !target.closest(INTERACTIVE)) return
      hide(true)
    }
    const onUserScroll = () => { userScrollAtRef.current = Date.now() }
    const onScroll = (event: Event) => {
      const current = shownRef.current
      if (!current || leavingRef.current) return
      const target = event.target
      const moves = target === document || target === window || (target instanceof Node && target.contains(current.message))
      if (!moves) return
      // The owner scrolled: the card goes, unless they are writing in it. The
      // chat following an answer as it arrives only moves it.
      if (Date.now() - userScrollAtRef.current < USER_SCROLL_MS && !focusedInside()) hide(true)
      else place()
    }
    const onResize = () => place()
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onPointerUp, true)
    document.addEventListener('selectionchange', onSelectionChange)
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('focusin', onFocusIn, true)
    window.addEventListener('wheel', onUserScroll, { capture: true, passive: true })
    window.addEventListener('touchmove', onUserScroll, { capture: true, passive: true })
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerUp, true)
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('focusin', onFocusIn, true)
      window.removeEventListener('wheel', onUserScroll, true)
      window.removeEventListener('touchmove', onUserScroll, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
      window.clearTimeout(settleTimer.current)
      window.clearTimeout(leaveTimer.current)
      window.clearTimeout(copiedTimer.current)
      paintQuoted(null)
    }
  }, [evaluate, hide, place])

  if (!shown) return null

  const written = reply.trim()
  const quote = () => {
    quoteSelection(shown, written)
    hide(true)
  }
  const copy = () => {
    void copyText(shown.text).then((ok) => {
      if (!ok) {
        toast.error(t('selection.copyFailed'))
        return
      }
      setCopied(true)
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopied(false), COPIED_MS)
    })
  }
  const ask = () => {
    askRinariAbout(shown, written)
    hide(true)
  }
  const replyLabel = t('selection.reply', { name: shown.assistantName })
  const quoteLabel = written ? t('selection.quoteWithReply') : t('selection.quote')
  const copyLabel = copied ? t('markdown.copied') : t('edit.copy')

  return createPortal(
    <div
      ref={barRef}
      role="group"
      aria-label={t('selection.toolbar')}
      data-testid="selection-bar"
      className="r-selcard"
      data-state={leaving ? 'closed' : 'open'}
      data-calm={calm || undefined}
      // Pressing a button keeps the selection (or the reply being written); only the field takes focus.
      onMouseDown={(event) => { if (!(event.target as Element).closest('input')) event.preventDefault() }}
      onFocus={() => paintQuoted(shown.range)}
    >
      <p className="r-selcard-quote" aria-hidden="true">{shown.text.replace(/\s+/g, ' ').trim()}</p>
      <div className="r-selcard-row">
        <input
          ref={inputRef}
          className="r-selcard-input"
          value={reply}
          placeholder={replyLabel}
          aria-label={replyLabel}
          onChange={(event) => setReply(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              quote()
            }
          }}
        />
        <button type="button" className="r-selcard-icon" data-action="copy" aria-label={copyLabel} title={copyLabel} onClick={copy}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </button>
        {canAsk && (
          <button type="button" className="r-selcard-icon" data-action="ask" aria-label={t('selection.askRinari')} title={t('selection.askRinari')} onClick={ask}>
            <Sparkles aria-hidden="true" />
          </button>
        )}
        <button type="button" className="r-selcard-send" data-action="quote" data-ready={written ? '' : undefined} aria-label={quoteLabel} title={quoteLabel} onClick={quote}>
          <ArrowUp aria-hidden="true" />
        </button>
      </div>
    </div>,
    document.body,
  )
}
