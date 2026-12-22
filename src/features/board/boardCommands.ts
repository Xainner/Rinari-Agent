import { toast } from 'sonner'
import { translate } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { useBoardStore, type CollapsibleStatus } from '../../stores/board'
import { unreadTurnIds, useBoardAttentionStore } from '../../stores/boardAttention'
import { useBoardStatusStore } from '../../stores/boardStatus'
import { useUIStore } from '../../stores/ui'
import { useProfileStore } from '../profiles/profileStore'
import { switchToProfileOf } from '../profiles/useProfileWorkspace'
import { readAllUnread } from '../notifications/readMarks'
import { focusedPane, paneProfile, visiblePanes } from './profilePanes'

/**
 * Comandos del board con destino estable (los stores). Toolbar, menú, paleta y
 * atajos despachan estas mismas funciones; ninguna toca el Engine ni marca
 * lecturas como efecto secundario de colapsar o expandir. They only reach the
 * panes on screen (`visiblePanes`): another profile's keep their place, their
 * unread results and their focus.
 */

/** Once there are more panes than the owner asked to be told about. */
function warnPaneCount(): void {
  const { softLimit } = useBoardStore.getState()
  const n = visiblePanes().length
  if (softLimit > 0 && n > softLimit) toast.warning(translate(useUIStore.getState().lang, 'board.softLimit', { n }), { id: 'board-soft-limit' })
}

/**
 * A conversation goes to Boards, from wherever it is asked (the dialog, the
 * sidebar, a drop): it gets a pane, or you are taken to the one it already has
 * (`false`). One of another profile brings its board on screen first.
 */
export function openOnBoard(sessionId: string, options: { atIndex?: number } = {}): boolean {
  const board = useBoardStore.getState()
  const there = board.paneForSession(sessionId)
  const pane = there ?? board.addPane(sessionId, { focus: true, ...options })
  if (!visiblePanes().some((item) => item.paneId === pane.paneId)) {
    void switchToProfileOf(paneProfile(pane))
      .then(() => useBoardStore.getState().showPane(pane.paneId))
      .catch((error) => toast.error(commandMessage(error)))
  } else if (there) board.showPane(pane.paneId)
  else warnPaneCount()
  return !there
}

/** A new conversation in Boards: its draft pane, or the empty one that already waits for the same place. */
export function openDraftOnBoard(projectId: string | null): void {
  const before = useBoardStore.getState().panes
  const pane = useBoardStore.getState().addDraftPane(projectId, { focus: true })
  if (before.some((item) => item.paneId === pane.paneId)) useBoardStore.getState().showPane(pane.paneId)
  else warnPaneCount()
}

export function collapseFocusedPane(): boolean {
  const pane = focusedPane()
  if (!pane) return false
  useBoardStore.getState().setCollapsed(pane.paneId, true)
  return true
}

/**
 * `expandPane`: el enfocado si lo hay; con foco null, `lastExpandedPaneId`
 * válido o la primera tira. Así "colapsar todo" no bloquea el teclado.
 */
export function expandPaneShortcut(): boolean {
  const state = useBoardStore.getState()
  const panes = visiblePanes()
  const target = focusedPane()
    ?? panes.find((pane) => pane.paneId === state.lastExpandedPaneId)
    ?? panes.find((pane) => pane.collapsed)
  if (!target) return false
  state.expandPane(target.paneId, { focus: true })
  return true
}

export function collapseAllPanes(): void {
  useBoardStore.getState().collapseAll()
}

export function expandAllPanes(): void {
  useBoardStore.getState().expandAll()
}

/** Con tiras presentes, pulsar Ajustar siempre revela todo, incluso si el
 * modo ya estaba activo. Solo vuelve a manual cuando todos están visibles. */
export function toggleFitToView(): void {
  const state = useBoardStore.getState()
  if (!state.fitToView || state.focusMode || visiblePanes().some((pane) => pane.collapsed)) {
    state.expandAll()
    state.setFitToView(true)
  } else {
    state.setFitToView(false)
  }
}

/** What was on screen when something was asked: the answer covers only that. */
export interface AskedPanes {
  profileId: string | null
  paneIds: string[]
}

export function askedPanes(): AskedPanes {
  return { profileId: useProfileStore.getState().activeId, paneIds: visiblePanes().map((pane) => pane.paneId) }
}

/**
 * «Quitar todos», once confirmed: the panes that were there when it was asked
 * and are still on screen. With another profile on screen it removes nothing
 * and says so (`false`): that board is not the one the question was about.
 */
export function removeAskedPanes(asked: AskedPanes): boolean {
  if (useProfileStore.getState().activeId !== asked.profileId) return false
  const shown = new Set(visiblePanes().map((pane) => pane.paneId))
  useBoardStore.getState().removePanes(asked.paneIds.filter((paneId) => shown.has(paneId)))
  return true
}

/**
 * Instantánea del controlador con la forma mínima que acepta el store. What
 * nobody has said yet counts as pending: folding what is finished needs to know
 * that it is.
 */
export function collapsibleSnapshot(): Record<string, CollapsibleStatus> {
  const byPane = useBoardStatusStore.getState().byPane
  return Object.fromEntries(
    Object.entries(byPane).map(([paneId, status]) => [
      paneId,
      {
        kind: status.kind,
        pending: status.unread || status.pendingApprovals > 0 || status.pendingQuestions !== 0 || status.queued !== 0,
        availabilityReady: status.availability === 'ready',
      },
    ]),
  )
}

export type CollapseFinishedResult = { outcome: 'collapsed'; count: number } | { outcome: 'nothing' } | { outcome: 'focus-mode' }

export function collapseFinishedPanes(): CollapseFinishedResult {
  const state = useBoardStore.getState()
  if (state.focusMode) return { outcome: 'focus-mode' }
  const count = state.collapseFinished(collapsibleSnapshot())
  return count > 0 ? { outcome: 'collapsed', count } : { outcome: 'nothing' }
}

export function toggleFocusMode(): boolean {
  const state = useBoardStore.getState()
  state.setFocusMode(!state.focusMode)
  return useBoardStore.getState().focusMode
}

/** Captura los ids de resultados conocidos al pulsar; nunca turnos futuros. */
export function markAllBoardResultsRead(): number {
  const sessions = useBoardAttentionStore.getState().sessions
  const sessionIds = visiblePanes().map((pane) => pane.sessionId)
  const snapshot: Record<string, string[]> = {}
  let total = 0
  for (const sessionId of sessionIds) {
    if (snapshot[sessionId]) continue
    const ids = unreadTurnIds(sessions[sessionId])
    if (ids.length === 0) continue
    snapshot[sessionId] = ids
    total += ids.length
  }
  if (total > 0) useBoardAttentionStore.getState().markAllBoardResultsSeen(snapshot)
  readAllUnread(sessionIds)
  return total
}

export interface BoardAttentionTarget {
  sessionId: string
  turnId?: string
  requestId?: string
}

export const REVEAL_TURN_EVENT = 'rinari:reveal-turn'

let queuedReveal: { sessionId: string; turnId: string } | null = null

/**
 * Pedir que el transcript de Normal muestre un turno. Si esa sesión ya está
 * montada, el evento basta; si la app aún está cambiando de sesión (p. ej.
 * «Ir al turno» desde Flujos), la petición queda en cola y `ChatView` la
 * consume al montar esa sesión, con lo que no se pierde por la carrera.
 */
export function requestTurnReveal(detail: { sessionId: string; turnId: string }): void {
  queuedReveal = detail
  window.dispatchEvent(new CustomEvent(REVEAL_TURN_EVENT, { detail }))
}

/** Consumir (y vaciar) la petición en cola dirigida a `sessionId`, si la hay. */
export function takeQueuedTurnReveal(sessionId: string): string | null {
  if (!queuedReveal || queuedReveal.sessionId !== sessionId) return null
  const { turnId } = queuedReveal
  queuedReveal = null
  return turnId
}

/**
 * Acción tipada de un aviso interno: comprobar pertenencia, ir a Boards,
 * expandir/enfocar el panel y pedir al transcript que muestre el turno. La
 * lectura solo se aplica cuando el bloque queda visible (regla de §8.6), no
 * por pulsar el aviso. Devuelve `false` si la sesión ya no está en el board
 * que se ve.
 */
export function revealBoardAttention(target: BoardAttentionTarget, navigate: { goBoard: () => void }): boolean {
  const pane = visiblePanes().find((item) => item.sessionId === target.sessionId)
  if (!pane) return false
  navigate.goBoard()
  useBoardStore.getState().expandPane(pane.paneId, { focus: true })
  if (target.turnId) {
    const detail = { sessionId: target.sessionId, turnId: target.turnId, requestId: target.requestId }
    // Tras el repintado del panel (puede venir de una tira).
    window.setTimeout(() => window.dispatchEvent(new CustomEvent(REVEAL_TURN_EVENT, { detail })), 0)
  }
  return true
}
