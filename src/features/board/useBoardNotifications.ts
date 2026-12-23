import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useI18n, type I18nKey } from '../../i18n'
import { getWindowAttention } from '../../hooks/useWindowAttention'
import { NOTIFICATION_GROUP_WINDOW_MS, decideChannels, type BoardEventKind } from '../../services/notificationPolicy'
import { notificationSupport, sendSystemNotification } from '../../services/notifications'
import { notificationText, type NotifyOutcome } from '../../services/notificationText'
import type { SystemPermission } from '../../services/notificationPolicy'
import { useBoardStore } from '../../stores/board'
import { useBoardAttentionStore, type TerminalOutcome } from '../../stores/boardAttention'
import { notificationPrefs } from '../../stores/notificationPrefs'
import { usePresenceStore } from '../../stores/presence'
import { useSessionDockStore } from '../../stores/sessionDock'
import { useUIStore } from '../../stores/ui'
import type { RuntimeStore } from '../engine/runtimeStore'
import type { TurnTimeline } from '../activity/types'
import { isPaused } from '../activity/stopText'
import { getPendingQuestions, subscribePendingQuestions } from '../questions/usePendingQuestions'
import { parsePlan } from '../plan/planModel'
import { revealBoardAttention } from './boardCommands'
import { focusedPane, visiblePanes } from './profilePanes'
import { onResumed } from '../resume/resumeStore'

interface PendingTerminal {
  sessionId: string
  turnId: string
  outcome: TerminalOutcome
}

export interface ConversationTarget {
  sessionId: string
  turnId?: string
  /** The permission or the question the notice is about. */
  requestId?: string
  /** The environment it lives in, when the notice says it. */
  engine?: string
}

export interface UseBoardNotificationsOptions {
  runtime: RuntimeStore
  /** Nombre de cualquier conversación (no solo las del board). */
  labelFor: (sessionId: string) => string | null
  /** Proyecto de la conversación, para el título de la notificación del sistema. */
  projectFor?: (sessionId: string) => string | null
  /** Sesión abierta en Normal; en Boards cuenta el panel enfocado y expandido. */
  activeSessionId: string
  systemPermission: SystemPermission
  /** Cambia cuando cambian las sesiones vigiladas: re-suscribe preguntas. */
  memberKey: string
  /** Sesiones cuyas preguntas se vigilan (las vivas); por defecto, las del board. */
  watchedSessionIds?: string[]
  /** Abre una conversación que no está en el board, en el turno pedido. */
  openConversation?: (target: ConversationTarget) => void
}

/** Cuánto antes de caducar se recuerda una aprobación sin contestar. */
const APPROVAL_EXPIRY_WARNING_MS = 5 * 60_000

const OUTCOME: Record<TerminalOutcome, NotifyOutcome> = { completed: 'done', failed: 'failed', stopped: 'stopped', cancelled: 'stopped' }

function finalText(turn: TurnTimeline | undefined): string | null {
  if (!turn) return null
  const final = [...turn.items].reverse().find((item) => item.type === 'model' && item.content && (item.outputKind === 'final' || !item.outputKind))
  return final && final.type === 'model' ? final.content ?? null : null
}

/**
 * Avisos de fin de turno y de «te necesita» para **todas** las conversaciones
 * (#33), no solo los paneles de Boards: un toast si estás en otra parte de la
 * app, una notificación del sistema si la ventana no está al frente (#64, con
 * el contenido si está permitido), y la campana los lista en vivo.
 *
 * Detección por **ids**, dedupe at-most-once (clave reclamada en el recibo
 * antes de avisar), agrupación de ráfagas (500 ms) y supresión cuando el
 * dueño ya atiende esa sesión. Historial, remount y reconexión no producen
 * avisos: lo que ya estaba sin leer al montar se reclama en silencio. Un
 * fallo al avisar jamás revierte el resultado.
 */
/**
 * La conversación de Rinari está a la vista en el panel lateral del chat que
 * tienes delante (plan 0.4.6 §11.1): su vista «Rinari» abierta, el panel
 * visible y sin otra vista ampliada encima. Lo que termina ahí ya lo estás
 * viendo, igual que el chat principal.
 */
export function presenceBeside(hostSessionId: string | null | undefined, sessionId: string): boolean {
  if (!hostSessionId || hostSessionId === sessionId) return false
  if (usePresenceStore.getState().sessionId !== sessionId) return false
  const layout = useSessionDockStore.getState().layoutFor(hostSessionId)
  if (!layout.visible || !layout.views.includes('presence')) return false
  return layout.amp === null || layout.amp === 'all' || layout.amp === 'presence'
}

export function useBoardNotifications(options: UseBoardNotificationsOptions): void {
  const { runtime, memberKey } = options
  const { t, lang } = useI18n()
  const latest = useRef(options)
  latest.current = options
  const batch = useRef<PendingTerminal[]>([])
  const timer = useRef<number | null>(null)
  const seenRequests = useRef(new Set<string>())
  const primed = useRef(false)

  useEffect(() => {
    // A pane of another profile is not on the board you see: its conversation is
    // named and opened like any other, which switches the profile first.
    const boardMember = (sessionId: string) => visiblePanes().some((pane) => pane.sessionId === sessionId)
    const targetVisible = (sessionId: string): boolean => {
      const ui = useUIStore.getState()
      const active = latest.current.activeSessionId
      if (ui.view === 'chat') return active === sessionId || presenceBeside(active, sessionId)
      if (ui.view !== 'board') return false
      const pane = focusedPane()
      return Boolean(pane && !pane.collapsed && (pane.sessionId === sessionId || presenceBeside(pane.sessionId, sessionId)))
    }
    const goBoard = () => useUIStore.getState().goBoard()
    // En Boards (o si no hay cómo abrirla en Normal) se abre su panel; si no, la conversación.
    const opensPane = (sessionId: string) => boardMember(sessionId) && (useUIStore.getState().view === 'board' || !latest.current.openConversation)
    const reveal = (target: ConversationTarget) => {
      if (opensPane(target.sessionId) && revealBoardAttention(target, { goBoard })) return
      if (latest.current.openConversation) latest.current.openConversation(target)
      else toast.info(t('board.toast.paneGone'))
    }
    const label = (sessionId: string) => latest.current.labelFor(sessionId) ?? t(boardMember(sessionId) ? 'board.peers.unknown' : 'notify.unknown')

    const channels = (kind: BoardEventKind, visible: boolean, canSend: boolean) => decideChannels({
      kind,
      prefs: notificationPrefs(),
      windowAttended: getWindowAttention().attended,
      targetVisible: visible,
      support: { ...notificationSupport, canSend },
      permission: latest.current.systemPermission,
    })
    const unread = (sessionId: string, turnId: string) => useBoardAttentionStore.getState().sessions[sessionId]?.turns[turnId]?.state === 'unread'
    /** Nobody read the result or answered the request since. */
    const stillWaits = (kind: BoardEventKind, { sessionId, turnId, requestId }: ConversationTarget): boolean => {
      if (kind === 'terminal') return !turnId || unread(sessionId, turnId)
      return runtime.getState().approvals.some((item) => item.approval_id === requestId && item.status !== 'resolving' && item.status !== 'expired')
        || getPendingQuestions(sessionId).some((item) => item.request_id === requestId)
    }

    // Asked of the system is not shown by it. When it does not say it put the
    // notice up, the app gives it, if there is still something to tell: the
    // same notice again, without that channel (`canSend`).
    const notify = (kind: BoardEventKind, target: ConversationTarget, outcome: NotifyOutcome, detail: string | null, canSend = notificationSupport.canSend) => {
      const { sessionId, turnId, requestId } = target
      const decision = channels(kind, targetVisible(sessionId), canSend)
      const name = label(sessionId)
      if (decision.system) {
        const text = notificationText({ outcome, conversation: name, project: latest.current.projectFor?.(sessionId) ?? null, detail }, lang, notificationPrefs().showContent)
        // «Abrir» (o «Revisar plan») y «Responder»; una aprobación se ve entera en la app, no se aprueba aquí.
        void sendSystemNotification({
          ...text,
          target: { sessionId, turnId, requestId },
          actions: [outcome === 'plan' ? { id: 'review-plan', label: t('notify.reviewPlan') } : { id: 'open', label: t('notify.open') }],
          ...(kind === 'terminal' ? { reply: { placeholder: t('notify.replyPlaceholder') } } : {}),
        }).then((shown) => { if (!shown && stillWaits(kind, target)) notify(kind, target, outcome, detail, false) })
      }
      if (decision.toast) {
        const plan = outcome === 'plan'
        const inBoard = boardMember(sessionId) && outcome !== 'resumed'
        const key: I18nKey = inBoard && !plan
          ? (outcome === 'failed' ? 'board.toast.failed' : outcome === 'stopped' ? 'board.toast.stopped' : outcome === 'needsYou' ? 'board.toast.needsYou' : 'board.toast.done')
          : (`notify.private.${outcome}` as I18nKey)
        toast(t(key, { label: name, name }), {
          id: `notify-${kind}-${turnId ?? sessionId}`,
          action: {
            label: plan ? t('notify.reviewPlan') : opensPane(sessionId) ? t('board.toast.goToPane') : t('notify.go'),
            onClick: () => reveal(target),
          },
        })
      }
    }

    const announce = (results: PendingTerminal[], canSend = notificationSupport.canSend) => {
      // Leído mientras tanto (aquí o en otra ventana, E5): ya no se avisa. And
      // each conversation is told once, with the last thing it finished.
      const items = [...new Map(results.filter((item) => unread(item.sessionId, item.turnId)).map((item) => [item.sessionId, item])).values()]
      if (items.length === 0) return
      if (items.length === 1) {
        const [item] = items
        const turn = runtime.getState().timelines[item.turnId]
        const text = finalText(turn)
        const plan = item.outcome === 'completed' && turn?.mode === 'plan' && notificationPrefs().planReady
        // Paró en un permiso que nadie contestó: no terminó, te espera (A7).
        const waits = item.outcome === 'stopped' && isPaused(turn?.stopReason)
        const outcome: NotifyOutcome = plan ? 'plan' : waits ? 'needsYou' : OUTCOME[item.outcome]
        const detail = plan
          ? (text ? parsePlan(text).title || null : null)
          : waits ? t('notify.approvalPaused') : item.outcome === 'completed' ? text : turn?.error ?? null
        notify('terminal', { sessionId: item.sessionId, turnId: item.turnId }, outcome, detail, canSend)
        return
      }
      const allInBoard = items.every((item) => boardMember(item.sessionId))
      const decision = channels('terminal', false, canSend)
      if (decision.system) {
        void sendSystemNotification({ title: t('notify.groupedTitle'), body: t('notify.grouped', { n: items.length }) })
          .then((shown) => { if (!shown) announce(items, false) })
      }
      if (!decision.toast) return
      toast(allInBoard ? t('board.toast.grouped', { n: items.length }) : t('notify.grouped', { n: items.length }), {
        id: `notify-grouped-${Date.now()}`,
        action: allInBoard
          ? { label: t('board.toast.viewPending'), onClick: goBoard }
          : { label: t('notify.go'), onClick: () => reveal({ sessionId: items[0].sessionId, turnId: items[0].turnId }) },
      })
    }

    const flush = () => {
      timer.current = null
      const results = batch.current
      batch.current = []
      announce(results)
    }

    // Turnos que avisan por su cuenta: las tareas programadas (ScheduleNotifier)
    // y las iteraciones de un objetivo que terminan bien (el dock del objetivo).
    const quietTurn = (turnId: string, outcome: TerminalOutcome) => {
      const origin = runtime.getState().timelines[turnId]?.origin
      if (origin?.kind === 'schedule') return true
      return origin?.source === 'goal' && outcome === 'completed'
    }

    const scanReceipts = () => {
      const sessions = useBoardAttentionStore.getState().sessions
      const silent = !primed.current
      for (const [sessionId, session] of Object.entries(sessions)) {
        for (const receipt of Object.values(session.turns)) {
          if (receipt.state !== 'unread' || receipt.notificationKey) continue
          const key = `terminal:${receipt.turnId}:${receipt.outcome}`
          if (!useBoardAttentionStore.getState().claimNotification(sessionId, receipt.turnId, key)) continue
          // Lo que ya estaba sin leer al montar no es un suceso nuevo.
          if (silent || quietTurn(receipt.turnId, receipt.outcome)) continue
          batch.current.push({ sessionId, turnId: receipt.turnId, outcome: receipt.outcome })
        }
      }
      primed.current = true
      if (batch.current.length > 0 && timer.current === null) {
        timer.current = window.setTimeout(flush, NOTIFICATION_GROUP_WINDOW_MS)
      }
    }

    const watched = () => latest.current.watchedSessionIds ?? useBoardStore.getState().panes.map((pane) => pane.sessionId)

    const scanInterventions = () => {
      const approvals = runtime.getState().approvals
      for (const approval of approvals) {
        if (!approval.session_id || approval.status === 'expired') continue
        const id = `approval:${approval.approval_id}`
        if (seenRequests.current.has(id)) continue
        seenRequests.current.add(id)
        const detail = approval.target || approval.description || null
        notify('intervention', { sessionId: approval.session_id, turnId: approval.turn_id || undefined, requestId: approval.approval_id }, 'needsYou', detail)
      }
      for (const sessionId of new Set(watched())) {
        for (const question of getPendingQuestions(sessionId)) {
          const id = `question:${question.request_id}`
          if (seenRequests.current.has(id)) continue
          seenRequests.current.add(id)
          const first = question.questions?.[0]?.title ?? null
          notify('intervention', { sessionId, turnId: question.turn_id || undefined, requestId: question.request_id }, 'needsYou', first)
        }
      }
    }

    // Una aprobación que nadie contesta caduca sola: cinco minutos antes se
    // avisa una vez más, con el mismo canal que «te necesita» (auditoría 2026-11 A7).
    const scanExpiring = () => {
      const now = Date.now()
      for (const approval of runtime.getState().approvals) {
        if (!approval.session_id || approval.status === 'expired' || approval.expires_at === undefined) continue
        const left = approval.expires_at - now
        if (left <= 0 || left > APPROVAL_EXPIRY_WARNING_MS) continue
        const id = `approval-expiring:${approval.approval_id}`
        if (seenRequests.current.has(id)) continue
        seenRequests.current.add(id)
        notify('intervention', { sessionId: approval.session_id, turnId: approval.turn_id || undefined, requestId: approval.approval_id }, 'needsYou', t('approval.expiringSoon', { m: Math.ceil(left / 60_000) }))
      }
    }
    const expiryTimer = window.setInterval(scanExpiring, 30_000)

    scanReceipts()
    scanInterventions()
    const stops = [
      () => window.clearInterval(expiryTimer),
      // Rinari continuó sola al restablecerse el límite (#24): mismo aviso, mismas reglas.
      onResumed((sessionId) => notify('terminal', { sessionId }, 'resumed', t('resume.continued'))),
      useBoardAttentionStore.subscribe(scanReceipts),
      runtime.subscribe(scanInterventions),
      useBoardStore.subscribe(() => { scanReceipts(); scanInterventions() }),
      ...[...new Set(watched())].map((sessionId) => subscribePendingQuestions(sessionId, scanInterventions)),
    ]
    return () => {
      for (const stop of stops) stop()
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
    }
  }, [runtime, memberKey, t, lang])
}
