/**
 * Petición de foco al Composer. Con `detail.sessionId` llega a la instancia de
 * esa sesión (Normal o panel) aunque no sea la que acepta foco global; sin
 * detalle, a la instancia que lo acepte (compatibilidad con atajos antiguos).
 */
export const FOCUS_COMPOSER_EVENT = 'rinari:focus-composer'

export interface ComposerFocusDetail {
  sessionId?: string
  /**
   * The draft whose box should take focus with the caret at the end of its
   * text (a quote was just appended). Only one Composer claims it.
   */
  draftKey?: string
  /** With `draftKey`: only a Composer inside this element (the chat of the selection) claims it. */
  scope?: Element
  /** Set by the Composer that took the request. */
  claimed?: boolean
}

export function requestComposerFocus(sessionId?: string): void {
  window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT, sessionId ? { detail: { sessionId } } : undefined))
}

/** A request nobody could take yet: its box is still mounting (a panel that just opened). */
const pendingAtEnd = new Map<string, number>()
const PENDING_MS = 5000

/**
 * Focuses the box of `draftKey` with the caret after its text. If no box of
 * that draft is mounted yet, the first one that mounts in the next seconds
 * takes the focus.
 */
export function requestComposerFocusAtEnd(draftKey: string, scope?: Element): void {
  const detail: ComposerFocusDetail = { draftKey, scope }
  window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT, { detail }))
  if (detail.claimed) pendingAtEnd.delete(draftKey)
  else pendingAtEnd.set(draftKey, Date.now())
}

/** For a Composer that just mounted: whether a request for its draft is waiting for it. */
export function takePendingComposerFocus(draftKey: string): boolean {
  const at = pendingAtEnd.get(draftKey)
  if (at === undefined) return false
  pendingAtEnd.delete(draftKey)
  return Date.now() - at <= PENDING_MS
}
