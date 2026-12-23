import { UsageReportCard } from '../features/usage/UsageReportCard'
import { useUsageReports } from '../features/usage/usageReport'
import { ActivityImageProvider } from '../features/activity/ImageActivity'
import type { SendOptions } from '../features/engine/useEngineSession'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Virtualizer, type VirtualizerHandle } from 'virtua'
import { ArrowUp, LoaderCircle } from 'lucide-react'
import type { AttachmentRef, ChatMessage } from '../types'
import type { ModelRefreshResult, ModelSummary, ProviderSummary } from '../services/engine'
import type { TurnTimeline } from '../features/activity/types'
import { buildChatStream } from '../features/activity/buildChatStream'
import { projectActivity, turnIsActive } from '../features/activity/activityPresentation'
import { newestTurn } from '../features/engine/sessionSelectors'
import TurnTimelineView from '../features/activity/TurnTimelineView'
import { ActivityLayoutContext, type ActivityLayout } from '../features/activity/activityLayout'
import { useI18n } from '../i18n'
import { useUIStore } from '../stores/ui'
import Composer, { type DraftDestination } from './composer/Composer'
import { ChatFileDropZone } from './composer/ChatFileDropZone'
import HomeWelcome, { type HomePersona } from '../features/home/HomeWelcome'
import type { HomeContext } from '../features/home/suggestions'
import Questions from '../features/questions/Questions'
import type { AskedQuestion } from '../features/questions/askedQuestion'
import { useKnownPendingQuestions } from '../features/questions/usePendingQuestions'
import ProcessesDock from '../features/processes/ProcessesDock'
import OrphanProcesses from '../features/processes/OrphanProcesses'
import { FileTurnContext } from '../features/files/FileWorkspace'
import MessageBubble from './MessageBubble'
import { REVEAL_TURN_EVENT, pendingReveal, requestTurnReveal, settleReveal, type RevealTarget } from '../features/board/boardCommands'
import { readScrollAnchor, saveScrollAnchor, type ScrollAnchor } from '../features/engine/scrollAnchors'
import ScrollToBottom from './chat/ScrollToBottom'
import { unreadResultCount, useBoardAttentionStore } from '../stores/boardAttention'
import type { HistoryPhase } from '../features/engine/useSessionList'
import { GoalDock } from '../features/goal/GoalDock'
import { useGoalStore } from '../features/goal/goalStore'
import { ChildDecisions, OpenedSessions, childrenByTurn, useSessionChildren } from '../features/children/ChildrenDock'
import { StickyNote } from '../features/followups/StickyNote'
import { useStableCallback } from '../lib/stableCallback'
import { PresenceHero, PresenceOrb } from '../features/presence/PresenceOrb'
import { PresenceRowContext, type PresenceRowPlace } from '../features/presence/presenceRow'

const NO_CHILDREN: never[] = []

/** How long a turn that is drawn may take to show what was asked for. */
const REVEAL_MS = 1_000
/** How long its row may take to be drawn: a very long conversation on a slow computer. */
const DRAW_MS = 30_000

export type ConversationPresentation = 'loading' | 'error' | 'empty' | 'conversation'

/**
 * `active`: hay un turno en curso o un objetivo vivo. Cuenta como
 * conversación aunque todavía no haya filas (H-18): al empezar un `/goal`
 * la bienvenida no se queda mezclada con el objetivo y la tarjeta del turno.
 */
export function conversationPresentation(
  historyPhase: HistoryPhase,
  streamLength: number,
  active = false,
): ConversationPresentation {
  if (historyPhase === 'unloaded' || historyPhase === 'loading') return 'loading'
  if (historyPhase === 'error') return 'error'
  return streamLength === 0 && !active ? 'empty' : 'conversation'
}

interface ChatViewProps {
  homeContext?: Omit<HomeContext, 'attachmentCount'>
  messages: ChatMessage[]
  sessionId: string
  isStreaming: boolean
  engineReady: boolean
  onSend: (text: string, attachments?: AttachmentRef[], options?: SendOptions) => Promise<boolean>
  /** Comandos `/` de interfaz (nueva, compactar, cambios…). Sin él, esos comandos no se ofrecen. */
  onUiCommand?: (name: string, text: string) => boolean | Promise<boolean>
  onPrepareAttachments?: (attachments: AttachmentRef[]) => Promise<AttachmentRef[]>
  onCancelAttachmentPreparation?: (attachments: AttachmentRef[]) => Promise<void>
  onStop: () => void
  /** El Engine anuncia `turn_steering_v1`: escribir mientras trabaja la guía. */
  onSteer?: (text: string, attachments?: AttachmentRef[], now?: boolean) => Promise<boolean>
  onQueue?: (text: string, files?: AttachmentRef[]) => Promise<boolean>
  /** Mensajes que esperan al final del turno, sobre el compositor. */
  queue?: ReactNode
  /** Quién responde en esta conversación, si no es Rinari (un agente de la Agency). */
  assistantName?: string
  onImplementPlan?: () => Promise<boolean>
  onOpenProviders: () => void
  models: ModelSummary[]
  /** Catálogo de proveedores: el composer resuelve el logo por alias/endpoint. */
  providers: ProviderSummary[]
  activeAlias: string | null
  activeModel?: ModelSummary | null
  onUseModel: (model: ModelSummary) => void
  onDiscoverModels: () => void
  onRefreshModels?: () => Promise<ModelRefreshResult>
  timelines: Record<string, TurnTimeline>
  onResolveApproval: (id: string, decision: string) => void
  historyNote: { total: number; hasMore: boolean } | null
  /** «Cargar anteriores» (#70): la página previa de la conversación. */
  onLoadEarlier?: () => Promise<void> | void
  sessionMode: string | null
  onModeChange: (mode: string) => void
  reasoningEffort: import('../lib/reasoning').ReasoningEffort
  onReasoningChange: (effort: import('../lib/reasoning').ReasoningEffort) => void
  permissionProfile: 'read-only' | 'workspace' | 'full-access'
  effectivePermissionProfile: 'read-only' | 'workspace' | 'full-access'
  permissionProfilesV2: boolean
  onPermissionChange: (profile: string) => void
  onSearchFiles: (query: string) => Promise<{ root: string; files: Array<{ path: string; relative_path: string; name: string }> }>
  processesOpenSignal?: number
  /**
   * Los procesos viven en el panel Terminal (pestaña «Rinari»): no se pinta
   * la barra sobre el compositor. Sin terminal integrada, la barra sigue.
   */
  processesInPanel?: boolean
  historyPhase?: HistoryPhase
  onRetryHistory?: () => void
  /** Instancia Normal del Composer (espejo legacy del borrador). Los paneles pasan `false`. */
  composerPrimary?: boolean
  /** Solo el panel enfocado recibe foco global/autofocus. */
  composerAcceptsGlobalFocus?: boolean
  /** `pane`: home reducido dentro de un panel del board. */
  homeVariant?: 'home' | 'pane'
  /** Una conversación vacía de un agente de la Agency: su arte y su saludo en vez de los de Rinari. */
  homePersona?: HomePersona
  /**
   * La conversación de Presencia: su orbe va justo antes del intercambio de
   * ahora, lo que dice ella sale como subtítulo y lo anterior se aleja.
   */
  presence?: boolean
  /** `@Rinari` desde la caja de este chat (RC-11): va a Presencia con el chat de contexto. */
  onRinari?: (text: string, files: AttachmentRef[]) => Promise<boolean>
  /**
   * Abre la superficie de cambios de la sesión para un turno con changeset
   * (acción de la fila de metadatos). El contenido del turno nunca se
   * duplica: Normal y Boards comparten `TurnResult`/`TurnMeta`.
   */
  onReviewChanges?: (timeline: TurnTimeline) => void
  /** Clave del borrador del composer cuando aún no hay sesión (conversación nueva). */
  composerDraftKey?: string
  /** Proyecto elegible de la conversación nueva (#42); solo sin sesión. */
  draftProject?: DraftDestination
}

function ChatView({
  homeContext = { projectName: null, changedFiles: null },
  messages,
  sessionId,
  isStreaming,
  engineReady,
  onSend: onSendProp,
  onUiCommand: onUiCommandProp,
  onPrepareAttachments: onPrepareAttachmentsProp,
  onCancelAttachmentPreparation: onCancelAttachmentPreparationProp,
  onStop: onStopProp,
  onSteer: onSteerProp,
  onQueue: onQueueProp,
  queue,
  assistantName,
  onImplementPlan,
  onOpenProviders: onOpenProvidersProp,
  models,
  providers,
  activeAlias,
  activeModel,
  onUseModel: onUseModelProp,
  onDiscoverModels: onDiscoverModelsProp,
  onRefreshModels: onRefreshModelsProp,
  timelines,
  onResolveApproval: onResolveApprovalProp,
  historyNote,
  onLoadEarlier,
  sessionMode,
  onModeChange: onModeChangeProp,
  reasoningEffort,
  onReasoningChange: onReasoningChangeProp,
  permissionProfile,
  effectivePermissionProfile,
  permissionProfilesV2,
  onPermissionChange: onPermissionChangeProp,
  onSearchFiles: onSearchFilesProp,
  processesOpenSignal = 0,
  processesInPanel = false,
  historyPhase = 'loaded',
  onRetryHistory,
  composerPrimary = true,
  composerAcceptsGlobalFocus = true,
  homeVariant = 'home',
  homePersona,
  presence = false,
  onRinari,
  onReviewChanges: onReviewChangesProp,
  composerDraftKey,
  draftProject: draftProjectProp,
}: ChatViewProps) {
  const { t } = useI18n()
  // Callers re-render on every streamed delta and pass inline closures; stable
  // handlers let the composer and the finished turns skip those renders.
  const onSend = useStableCallback(onSendProp)
  const onUiCommand = useStableCallback(onUiCommandProp)
  const onPrepareAttachments = useStableCallback(onPrepareAttachmentsProp)
  const onCancelAttachmentPreparation = useStableCallback(onCancelAttachmentPreparationProp)
  const onStop = useStableCallback(onStopProp)
  const onSteer = useStableCallback(onSteerProp)
  const onQueue = useStableCallback(onQueueProp)
  const onOpenProviders = useStableCallback(onOpenProvidersProp)
  const onUseModel = useStableCallback(onUseModelProp)
  const onDiscoverModels = useStableCallback(onDiscoverModelsProp)
  const onRefreshModels = useStableCallback(onRefreshModelsProp)
  const onResolveApproval = useStableCallback(onResolveApprovalProp)
  const onModeChange = useStableCallback(onModeChangeProp)
  const onReasoningChange = useStableCallback(onReasoningChangeProp)
  const onPermissionChange = useStableCallback(onPermissionChangeProp)
  const onSearchFiles = useStableCallback(onSearchFilesProp)
  const onReviewChanges = useStableCallback(onReviewChangesProp)
  const draftProjectChange = useStableCallback(draftProjectProp?.onChange)
  const draftEngineChange = useStableCallback(draftProjectProp?.onEngineChange)
  const { projectId: draftProjectId, engine: draftEngine, locked: draftLocked } = draftProjectProp ?? {}
  const draftProject = useMemo(
    () => (draftProjectChange
      ? { projectId: draftProjectId ?? null, onChange: draftProjectChange, engine: draftEngine, onEngineChange: draftEngineChange, locked: draftLocked }
      : undefined),
    [draftProjectId, draftProjectChange, draftEngine, draftEngineChange, draftLocked],
  )
  const autoFollow = useUIStore((s) => s.autoFollow)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  // Con un ancla de lectura guardada, el primer render ya arranca «sin seguir
  // el final»: así ningún efecto lleva abajo antes de restaurar la fila.
  const followRef = useRef(readScrollAnchor(sessionId)?.follow !== false)
  const virtRef = useRef<VirtualizerHandle>(null)
  const [atBottom, setAtBottom] = useState(() => readScrollAnchor(sessionId)?.follow !== false)
  const [planStarting, setPlanStarting] = useState(false)
  const planStartingRef = useRef(false)
  const [dismissedPlans, setDismissedPlans] = useState<Set<string>>(() => new Set())
  const latestTurn = newestTurn(timelines, (turn) => turn.sessionId === sessionId) ?? undefined
  const pendingPlan = sessionMode === 'plan' && latestTurn?.mode === 'plan' && latestTurn.status === 'completed' && latestTurn.items.some(item => item.type === 'model' && item.outputKind === 'final' && item.content) && !dismissedPlans.has(latestTurn.turnId) && !isStreaming
  const reports = useUsageReports((state) => state.bySession[sessionId])
  useEffect(() => { if (sessionId) void useUsageReports.getState().load(sessionId) }, [sessionId])
  const stream = useMemo(
    () => buildChatStream(messages, timelines, sessionId, reports),
    [messages, timelines, sessionId, reports],
  )
  // Presencia: desde el último turno (o el último mensaje tuyo) es «ahora».
  const presenceNow = useMemo(() => {
    if (!presence) return -1
    for (let index = stream.length - 1; index >= 0; index -= 1) {
      const row = stream[index]
      if (row.kind === 'timeline' || (row.kind === 'message' && row.message.role === 'user')) return index
    }
    return -1
  }, [presence, stream])
  const sessionChildren = useSessionChildren(sessionId)
  const openedByTurn = useMemo(
    () => childrenByTurn(
      sessionChildren,
      Object.values(timelines).filter((turn) => turn.sessionId === sessionId),
    ),
    [sessionChildren, timelines, sessionId],
  )
  // One element per turn while its opened sessions stay the same: a new
  // element on every render would defeat the turn row's memo. The grouping is
  // rebuilt on each delta, so the cache compares the children themselves.
  const openedCache = useRef(new Map<string, { children: readonly unknown[]; element: ReactNode }>())
  const openedFor = (turnId: string): ReactNode => {
    const children = openedByTurn.get(turnId) ?? NO_CHILDREN
    const cached = openedCache.current.get(turnId)
    if (cached && cached.children.length === children.length && cached.children.every((child, index) => child === children[index])) return cached.element
    const element = <OpenedSessions children={children} />
    openedCache.current.set(turnId, { children, element })
    return element
  }
  const reviewFor = useMemo(() => {
    const cache = new WeakMap<TurnTimeline, () => void>()
    return (timeline: TurnTimeline) => {
      if (!onReviewChanges) return undefined
      let review = cache.get(timeline)
      if (!review) {
        review = () => onReviewChanges(timeline)
        cache.set(timeline, review)
      }
      return review
    }
  }, [onReviewChanges])
  const activeTimeline = Object.values(timelines).some((turn) => turn.sessionId === sessionId && ['running', 'approval', 'cancelling'].includes(turn.status))
  const goalActive = useGoalStore((state) => {
    const goal = state.bySession[sessionId]?.goal
    return Boolean(goal && goal.state !== 'cleared')
  })
  const presentation = conversationPresentation(historyPhase, stream.length, sessionId !== '' && (activeTimeline || isStreaming || goalActive))
  // Una aprobación esperando se nota también en «Ir al final» (#89).
  const waitingOnYou = Object.values(timelines).some((turn) => turn.sessionId === sessionId && turn.status === 'approval')
  // Un resultado sin leer más abajo convierte «Ir al final» en «↓ Nuevo resultado» (#62).
  const unreadResults = useBoardAttentionStore((state) => unreadResultCount(state.sessions[sessionId]))

  // Ancla de lectura: fila superior visible y desplazamiento dentro de ella,
  // o «seguir el final». Se actualiza en cada scroll del usuario y se guarda
  // por sesión al desmontar o cambiar de sesión (colapsar un panel, volver a
  // Normal…), para restaurarla al volver sin timeouts arbitrarios.
  const anchorRef = useRef<ScrollAnchor>({ follow: true })
  const restoreRef = useRef<ScrollAnchor | null>(null)
  const streamRef = useRef(stream)
  streamRef.current = stream

  const snapshotAnchor = useCallback((): ScrollAnchor => {
    const el = scrollRef.current
    const virt = virtRef.current
    if (!el || el.scrollHeight - el.scrollTop - el.clientHeight < 80) return { follow: true }
    if (!virt) return anchorRef.current
    const index = virt.findItemIndex(virt.scrollOffset)
    const row = streamRef.current[index]
    if (!row) return { follow: true }
    return { follow: false, rowId: row.id, offset: Math.max(0, virt.scrollOffset - virt.getItemOffset(index)) }
  }, [])

  // Tras un salto pedido (enviar o guiar) y mientras llega esa respuesta, solo
  // un gesto de la persona apaga «seguir el final». Los `scroll` que provoca
  // el virtualizador al medir y recolocar filas no cuentan: antes uno de ellos
  // podía caer antes del salto y dejar el panel a medio camino. Termina con
  // el gesto o cuando la respuesta acaba y el panel está abajo.
  const jumpRef = useRef(false)
  const streamingRef = useRef(isStreaming)
  streamingRef.current = isStreaming
  // Solo un gesto de la persona (rueda, toque, tecla, clic o la barra
  // sostenida) apaga «seguir el final» (plan 0.4.0 #88 y #20). Un `scroll`
  // que llega después de que el contenido creció no es un gesto: antes
  // bastaba con que la respuesta final creciera más de 80 px entre el scroll
  // del programa y su evento para que el chat dejara de seguir solo.
  const gestureAtRef = useRef(0)
  const pointerHeldRef = useRef(false)
  const userScrolls = () => { jumpRef.current = false; gestureAtRef.current = performance.now() }
  const pointerDown = () => { userScrolls(); pointerHeldRef.current = true }
  useEffect(() => {
    const release = () => { pointerHeldRef.current = false }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  }, [])
  // Lo que va antes de la lista dentro del scroll («+N mensajes anteriores»,
  // solo en conversaciones largas): Virtua necesita su alto en `startMargin`
  // para saber dónde está el final. Sin él, seguir el final dejaba la última
  // fila corta por ese alto, tapada por el composer.
  const earlierRef = useRef<HTMLDivElement>(null)
  const [startMargin, setStartMargin] = useState(0)
  const hasEarlier = Boolean(historyNote?.hasMore)
  useLayoutEffect(() => {
    const earlier = earlierRef.current
    if (!hasEarlier || !earlier) {
      setStartMargin(0)
      return
    }
    const measure = () => {
      const content = contentRef.current
      const scroller = scrollRef.current
      if (!content || !scroller) return
      const top = content.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      setStartMargin(Math.max(0, Math.round(top)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(earlier)
    return () => observer.disconnect()
  }, [hasEarlier, presentation, sessionId])
  const autoFollowRef = useRef(autoFollow)
  autoFollowRef.current = autoFollow
  // Un solo mecanismo para ir al final (#58): como mucho una vez por cuadro,
  // nunca con cada token ni dentro del ResizeObserver, que solo lo pide.
  const followFrameRef = useRef(0)
  const scheduleFollow = useCallback(() => {
    if (followFrameRef.current) return
    followFrameRef.current = requestAnimationFrame(() => {
      followFrameRef.current = 0
      const scroller = scrollRef.current
      if (!scroller || restoreRef.current || !followRef.current || !autoFollowRef.current) return
      // Already at the very end (the last row is on screen): nothing to scroll.
      // Each scroll write costs a layout, and this runs on most frames of a turn.
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 1) return
      const last = streamRef.current.length - 1
      if (last >= 0) virtRef.current?.scrollToIndex(last, { align: 'end' })
      // El fondo real, también con la nota «+N mensajes anteriores» arriba.
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 1) scroller.scrollTop = scroller.scrollHeight
    })
  }, [])
  useEffect(() => () => cancelAnimationFrame(followFrameRef.current), [])
  useEffect(() => {
    if (!isStreaming) jumpRef.current = false
  }, [isStreaming])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    const bottom = gap < 80
    const gesture = pointerHeldRef.current || performance.now() - gestureAtRef.current < 300
    if (gap > 1 && followRef.current && !gesture) {
      // Creció el contenido o movió el programa: se sigue hasta el fondo
      // exacto. Con los 80 px de «abajo» como corte, un salto de la lista que
      // quedaba corto por menos de eso dejaba el final tapado y ya no seguía.
      scheduleFollow()
      if (!bottom) return
    }
    if (jumpRef.current && !bottom) return
    if (jumpRef.current && !streamingRef.current) jumpRef.current = false
    setAtBottom(bottom)
    followRef.current = bottom
    anchorRef.current = snapshotAnchor()
  }, [snapshotAnchor, scheduleFollow])

  const activityLayout = useMemo<ActivityLayout>(() => ({
    fold(ghost, delta, calm) {
      const scroll = scrollRef.current
      if (!scroll) return false
      // Following the end: the space closes under the reader, who stays at the end.
      if (followRef.current) return !calm
      const view = scroll.getBoundingClientRect()
      const box = ghost.getBoundingClientRect()
      // Below the reader nothing visible moves.
      if (box.top >= view.bottom) return false
      // Above the reader: the space goes at once and the scroll keeps the
      // place, so the text being read does not move.
      if (box.bottom <= view.top) {
        ghost.remove()
        scroll.scrollTop -= delta
        handleScroll()
        return false
      }
      return !calm
    },
    begin(anchor, manual = true) {
      const scroll = scrollRef.current
      if (!scroll || (!manual && followRef.current)) return () => {}
      const viewport = scroll.getBoundingClientRect()
      const top = anchor.getBoundingClientRect().top
      // Updates above/below the viewport must not pull the reader to this turn.
      if (!manual && (anchor.getBoundingClientRect().bottom < viewport.top || top > viewport.bottom)) return () => {}
      // Abierta o cerrada a mano estando al final: el lector sigue ahí.
      const atEnd = manual && followRef.current
      followRef.current = false
      jumpRef.current = false
      setAtBottom(false)
      const offset = Math.max(viewport.top, Math.min(top, viewport.bottom - 40))
      return () => {
        const restore = () => {
          if (!anchor.isConnected || scrollRef.current !== scroll) return
          scroll.scrollTop += anchor.getBoundingClientRect().top - offset
          handleScroll()
        }
        // Abierta a mano (#16): si el contenido se sale por abajo, el chat baja lo
        // justo para mostrarlo, sin subir la cabecera más allá de un margen. Al
        // cerrar, o con la tarjeta ya a la vista, no se mueve nada. Vale para una
        // herramienta (`details`) y para un grupo o la tarjeta del turno.
        // Desde el final, el chat vuelve al final y lo sigue (lo que hay encima
        // del composer encoge el chat y el seguimiento lo vuelve a bajar), salvo
        // que lo abierto no quepa: entonces baja hasta dejar la cabecera arriba.
        const reveal = () => {
          const box = anchor.closest('details') ?? anchor.closest<HTMLElement>('[data-activity-disclosure]')
          if (!manual || !box || !anchor.isConnected || scrollRef.current !== scroll) return
          const open = box instanceof HTMLDetailsElement ? box.open : anchor.getAttribute('aria-expanded') === 'true'
          const view = scroll.getBoundingClientRect()
          const room = anchor.getBoundingClientRect().top - (view.top + 16)
          const toEnd = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop
          if (atEnd && (!open || toEnd <= room)) {
            followRef.current = true
            anchorRef.current = { follow: true }
            setAtBottom(true)
            scroll.scrollTop = scroll.scrollHeight
            return
          }
          if (!open) return
          const overflow = atEnd ? toEnd : box.getBoundingClientRect().bottom - (view.bottom - 12)
          const by = Math.min(overflow, room)
          if (by <= 1) return
          const calm = document.documentElement.dataset.motion === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
          scroll.scrollTo({ top: scroll.scrollTop + by, behavior: calm ? 'auto' : 'smooth' })
        }
        restore()
        requestAnimationFrame(() => { restore(); reveal() })
      }
    },
  }), [sessionId, handleScroll])

  // Al montar o cambiar de sesión: sin ancla guardada (o con «seguir el
  // final») el scroll va al fondo antes de pintar, sin destello; con ancla de
  // lectura se restaura cuando las filas existan. Al salir, se guarda la
  // última ancla conocida de la sesión que se deja.
  useLayoutEffect(() => {
    jumpRef.current = false
    const saved = readScrollAnchor(sessionId)
    if (!saved || saved.follow) {
      followRef.current = true
      setAtBottom(true)
      anchorRef.current = { follow: true }
      restoreRef.current = null
      const scroller = scrollRef.current
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    } else {
      followRef.current = false
      setAtBottom(false)
      anchorRef.current = saved
      restoreRef.current = saved
    }
    return () => {
      saveScrollAnchor(sessionId, anchorRef.current)
    }
  }, [sessionId])

  useLayoutEffect(() => {
    const pending = restoreRef.current
    if (!pending || pending.follow) return
    const index = stream.findIndex((row) => row.id === pending.rowId)
    if (index >= 0) {
      restoreRef.current = null
      // virtua reintenta hasta medir la fila: no hace falta esperar a ciegas.
      virtRef.current?.scrollToIndex(index, { align: 'start', offset: pending.offset })
      return
    }
    // La fila ya no existe en un transcript cargado: no hay a qué volver.
    if (stream.length > 0 && historyPhase === 'loaded') {
      restoreRef.current = null
      followRef.current = true
      setAtBottom(true)
      anchorRef.current = { follow: true }
      virtRef.current?.scrollToIndex(stream.length - 1, { align: 'end' })
    }
  }, [stream, historyPhase])

  // Going to a turn, a permission or a question of this conversation (a
  // notice, the bell, «Responder», Flows). What was asked for stays pending
  // until it is on screen: its rows may still be loading, its questions not be
  // known, or the turn be in an earlier page. Showing a result does not mark it
  // read: that only happens when its block is seen.
  const questions = useKnownPendingQuestions(sessionId)
  const [askedQuestion, setAskedQuestion] = useState<AskedQuestion | null>(null)
  const askedForRef = useRef<RevealTarget | null>(null)
  const revealingRef = useRef<RevealTarget | null>(null)
  const askedPageRef = useRef<ChatViewProps['historyNote']>(null)
  // Cuenta las navegaciones explícitas: un envío que termina después de una
  // de ellas no se lleva al lector a otro sitio.
  const navigationRef = useRef(0)
  /** Brings a row on screen and, inside it, the open request or the result, until it stays put. */
  const bringRow = useCallback((target: RevealTarget, index: number, turnId: string, approvalId: string | null) => {
    revealingRef.current = target
    navigationRef.current += 1
    jumpRef.current = false
    restoreRef.current = null
    const find = () => [...(contentRef.current?.querySelectorAll<HTMLElement>(approvalId ? '[data-approval-id]' : '[data-testid="turn-result"]') ?? [])]
      .find((el) => (approvalId ? el.dataset.approvalId === approvalId : el.dataset.turnId === turnId))
    // A request that is already drawn is reached from here, without a jump to the start of its turn.
    if (!approvalId || !find()) {
      followRef.current = false
      setAtBottom(false)
      virtRef.current?.scrollToIndex(index, { align: 'start' })
    }
    const started = performance.now()
    let still = 0
    // When the turn's row first appeared: before that there is nothing to judge.
    let drawn: number | null = null
    const rowDrawn = () => [...(contentRef.current?.querySelectorAll<HTMLElement>('[data-turn-id]') ?? [])].some((el) => el.dataset.turnId === turnId)
    const step = () => {
      const scroll = scrollRef.current
      if (!scroll || pendingReveal(target.sessionId) !== target) {
        // This view is gone, or something else was asked for: whoever shows the conversation next goes on.
        if (revealingRef.current === target) revealingRef.current = null
        return
      }
      const found = find()
      const taken = gestureAtRef.current > started
      if (drawn === null && (found || rowDrawn())) drawn = performance.now()
      if (found && !taken) {
        const box = found.getBoundingClientRect()
        const view = scroll.getBoundingClientRect()
        const before = scroll.scrollTop
        if (!approvalId || box.top < view.top || box.bottom > view.bottom) {
          followRef.current = false
          scroll.scrollTop += box.top - view.top
        }
        still = scroll.scrollTop === before ? still + 1 : 0
      }
      if (!taken && still < 2 && performance.now() - (drawn ?? started) < (drawn === null ? DRAW_MS : REVEAL_MS)) {
        requestAnimationFrame(step)
        return
      }
      anchorRef.current = snapshotAnchor()
      if (approvalId && !taken) found?.focus({ preventScroll: true })
      settleReveal(target.sessionId, target)
    }
    requestAnimationFrame(step)
  }, [snapshotAnchor])
  const reveal = useStableCallback(() => {
    const target = sessionId ? pendingReveal(sessionId) : null
    if (!target || revealingRef.current === target) return
    // While its history is coming nothing is drawn, neither its turns nor its questions.
    if (presentation === 'loading' || presentation === 'error') return
    const rowOf = (turnId: string) => stream.findIndex((row) => row.kind === 'timeline' ? row.timeline.turnId === turnId : row.kind === 'message' && row.message.turnId === turnId)
    const wanted = (id: string, turnId?: string | null) => (target.requestId ? id === target.requestId : target.waiting === true || (target.turnId !== undefined && turnId === target.turnId))
    const live = Object.values(timelines).filter((turn) => turn.sessionId === sessionId && turnIsActive(turn.status))
    // What waits for an answer goes first: the permission, then the question.
    for (const turn of live) {
      const open = projectActivity(turn).approvals.find(({ item }) => wanted(item.approvalId, turn.turnId))
      const index = open ? rowOf(turn.turnId) : -1
      if (open && index >= 0) return bringRow(target, index, turn.turnId, open.item.approvalId)
    }
    const question = questions?.find((item) => wanted(item.request_id, item.turn_id))
    if (question) {
      if (askedForRef.current === target) return
      askedForRef.current = target
      setAskedQuestion({ requestId: question.request_id, onShown: () => settleReveal(sessionId, target) })
      return
    }
    // Its questions are still being asked for: whether that one waits is not known.
    if ((target.requestId !== undefined || target.waiting === true) && engineReady && questions === null) return
    if (target.turnId !== undefined) {
      const index = rowOf(target.turnId)
      if (index >= 0) return bringRow(target, index, target.turnId, null)
      if (historyNote?.hasMore && onLoadEarlier) {
        // One page at a time, and not again for one that did not come.
        if (engineReady && askedPageRef.current !== historyNote) {
          askedPageRef.current = historyNote
          void onLoadEarlier()
        }
        return
      }
    }
    // Nothing waits any more and there is no such turn: the reader stays where they are.
    settleReveal(sessionId, target)
  })
  useEffect(() => {
    function onReveal(event: Event) {
      const target = (event as CustomEvent<RevealTarget>).detail
      if (!target || target.sessionId !== sessionId) return
      // Asked with the event alone (the agents panel): it is kept like the others.
      if (pendingReveal(sessionId) !== target) requestTurnReveal(target)
      else reveal()
    }
    window.addEventListener(REVEAL_TURN_EVENT, onReveal)
    return () => window.removeEventListener(REVEAL_TURN_EVENT, onReveal)
  }, [sessionId, reveal])
  // Each of these can bring what was missing.
  useEffect(() => reveal(), [sessionId, stream, questions, presentation, historyNote, engineReady, reveal])

  useEffect(() => {
    const content = contentRef.current
    const scroller = scrollRef.current
    if (!content || !scroller) return
    let frame = 0
    const observer = new ResizeObserver(() => {
      // Solo marca: el movimiento lo hace scheduleFollow, una vez por cuadro.
      if (restoreRef.current) return
      if (autoFollow && followRef.current) {
        scheduleFollow()
        return
      }
      // Folding activity can remove all overflow without firing `scroll`.
      // Measure even while reading above or when auto-follow is disabled.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(handleScroll)
    })
    observer.observe(scroller)
    // Mientras Rinari escribe, el contenido no se observa: Virtua mide sus
    // filas (más hondas) y eso cambia el alto del contenido (más arriba)
    // dentro del mismo ciclo, y el navegador avisaba «ResizeObserver loop
    // completed with undelivered notifications» (#58). En su lugar, una
    // lectura de la altura por cuadro.
    let watch = 0
    if (activeTimeline) {
      let height = scroller.scrollHeight
      const tick = () => {
        const next = scroller.scrollHeight
        if (next !== height) {
          height = next
          if (!restoreRef.current && autoFollow && followRef.current) scheduleFollow()
          else handleScroll()
        }
        watch = requestAnimationFrame(tick)
      }
      watch = requestAnimationFrame(tick)
    } else {
      observer.observe(content)
    }
    return () => { observer.disconnect(); cancelAnimationFrame(frame); cancelAnimationFrame(watch) }
  }, [autoFollow, presentation, sessionId, handleScroll, scheduleFollow, activeTimeline])

  useEffect(() => {
    // Autoscroll inteligente: solo sigue si el usuario ya estaba abajo
    // y la preferencia está activa; nunca mientras se restaura un ancla.
    if (autoFollow && atBottom && stream.length > 0 && !restoreRef.current) scheduleFollow()
  }, [stream, isStreaming, atBottom, autoFollow, scheduleFollow])

  // Enviar (o guiar) es una intención nueva: aunque se estuviera leyendo
  // arriba, se va al final en cuanto el Engine acepta el mensaje. Con
  // «seguir el final» desactivado es un salto único: los efectos de
  // seguimiento siguen condicionados a la preferencia. Un envío fallido, el
  // cambio de sesión durante la espera o una navegación explícita posterior
  // no mueven nada.
  const sessionRef = useRef(sessionId)
  sessionRef.current = sessionId
  // Ir al fondo real: el salto de Virtua usa alturas estimadas y el último
  // turno puede medir distinto (o seguir creciendo), así que se confirma unos
  // cuadros hasta que el fondo queda quieto. Un gesto del usuario lo corta.
  const endFrameRef = useRef(0)
  const jumpToEnd = useCallback(() => {
    cancelAnimationFrame(endFrameRef.current)
    let frames = 0
    let still = 0
    const step = () => {
      const scroller = scrollRef.current
      const last = streamRef.current.length - 1
      // Dejó de seguir (abrió algo a mano, «Ir al resultado», subió a leer): no se le lleva.
      if (!scroller || last < 0 || !followRef.current) return
      if (frames > 0 && (pointerHeldRef.current || performance.now() - gestureAtRef.current < 300)) return
      if (frames === 0) virtRef.current?.scrollToIndex(last, { align: 'end' })
      else if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 1) {
        scroller.scrollTop = scroller.scrollHeight
        still = 0
      } else still += 1
      frames += 1
      if (still < 2 && frames < 30) endFrameRef.current = requestAnimationFrame(step)
    }
    endFrameRef.current = requestAnimationFrame(step)
  }, [])
  useEffect(() => () => cancelAnimationFrame(endFrameRef.current), [])
  // Al quedar lista la conversación siguiendo el final, se confirma el fondo
  // unos cuadros (como al enviar). Hace falta cuando la vista se vuelve a
  // montar con el historial ya en memoria: en la Agency, cada vez que se pasa
  // de la oficina a un puesto o a un chat directo. El primer salto de Virtua
  // usa alturas estimadas y, sin confirmar, el chat puede quedar por encima
  // del último mensaje. Una ancla de lectura o un «Ir al
  // resultado» mandan; un gesto de la persona lo corta.
  const settledRef = useRef('')
  useEffect(() => {
    if (presentation !== 'conversation' || settledRef.current === sessionId) return
    settledRef.current = sessionId
    if (followRef.current && !restoreRef.current && autoFollowRef.current) jumpToEnd()
  }, [presentation, sessionId, jumpToEnd])
  const goToEnd = useCallback(() => {
    jumpRef.current = true
    followRef.current = true
    setAtBottom(true)
    anchorRef.current = { follow: true }
    restoreRef.current = null
    settleReveal(sessionRef.current)
    jumpToEnd()
  }, [jumpToEnd])
  const afterOwnMessage = useCallback(async (accepted: Promise<boolean>): Promise<boolean> => {
    const origin = sessionRef.current
    const navigation = navigationRef.current
    const ok = await accepted
    if (ok && sessionRef.current === origin && navigationRef.current === navigation) goToEnd()
    return ok
  }, [goToEnd])
  const send = useCallback(
    (text: string, attachments?: AttachmentRef[], options?: SendOptions) => afterOwnMessage(onSend(text, attachments, options)),
    [afterOwnMessage, onSend],
  )
  const steer = useMemo(
    () => onSteer && ((text: string, attachments?: AttachmentRef[], now?: boolean) => afterOwnMessage(onSteer(text, attachments, now))),
    [afterOwnMessage, onSteer],
  )

  const composer = (
    <Composer
      placement={presentation === 'empty' ? 'centered' : 'bottom'}
      onSend={send}
      onUiCommand={onUiCommand}
      onPrepareAttachments={onPrepareAttachments}
      onCancelAttachmentPreparation={onCancelAttachmentPreparation}
      sessionId={sessionId}
      draftKey={sessionId ? undefined : composerDraftKey}
      draftProject={sessionId ? undefined : draftProject}
      primary={composerPrimary}
      acceptsGlobalFocus={composerAcceptsGlobalFocus}
      isStreaming={isStreaming}
      onStop={onStop}
      onSteer={steer}
      onQueue={onQueue}
      models={models}
      providers={providers}
      activeAlias={activeAlias}
      activeModel={activeModel}
      onUseModel={onUseModel}
      onDiscoverModels={onDiscoverModels}
      onRefreshModels={onRefreshModels}
      sessionMode={sessionMode}
      onModeChange={onModeChange}
      reasoningEffort={reasoningEffort}
      onReasoningChange={onReasoningChange}
      onOpenProviders={onOpenProviders}
      permissionProfile={permissionProfile}
      effectivePermissionProfile={effectivePermissionProfile}
      permissionProfilesV2={permissionProfilesV2}
      onPermissionChange={onPermissionChange}
      onSearchFiles={onSearchFiles}
      assistantName={assistantName}
      onRinari={sessionId ? onRinari : undefined}
    />
  )

  return (
    <ActivityImageProvider key={sessionId}><ChatFileDropZone draftKey={sessionId || composerDraftKey || 'draft'} sessionId={sessionId} assistantName={assistantName} enabled={presentation === 'empty' || presentation === 'conversation'}>
    <HomeWelcome key={sessionId} sessionId={sessionId} draftKey={composerDraftKey} context={homeContext} engineReady={engineReady} conversationActive={presentation !== 'empty'} variant={homeVariant} persona={homePersona} hero={presence ? <PresenceHero /> : undefined} transcript={presentation === 'conversation' ? (
        <div key={sessionId + ':ready'} className="conversation-enter flex min-h-full flex-col">
          <div ref={scrollRef} className={`min-h-0 flex-1 overflow-y-auto${presence ? ' presence-scroll' : ''}`} onScroll={handleScroll} onWheel={userScrolls} onTouchStart={userScrolls} onPointerDown={pointerDown} onKeyDown={userScrolls}>
            {historyNote?.hasMore && (
              <div ref={earlierRef}><LoadEarlier total={historyNote.total} onLoad={onLoadEarlier} /></div>
            )}
            <div ref={contentRef}>
            <ActivityLayoutContext.Provider value={activityLayout}>
            <Virtualizer ref={virtRef} scrollRef={scrollRef} data={stream} bufferSize={800} startMargin={startMargin}>
              {(row, index) => {
                const place: PresenceRowPlace = presenceNow < 0 ? null : index >= presenceNow ? 'now' : 'past'
                return (
                <div
                  key={row.id}
                  data-presence-row={place ?? undefined}
                  className={`mx-auto max-w-3xl px-4 ${index === 0 ? 'pt-6' : 'pt-3'} pb-3`}
                >
                  {place && index === presenceNow && <PresenceOrb first={index === 0} />}
                  <PresenceRowContext.Provider value={place}>
                  <FileTurnContext.Provider value={row.kind === 'timeline' ? row.timeline.turnId : row.kind === 'message' ? row.message.turnId : undefined}>
                  {row.kind === 'report' ? (
                    <UsageReportCard report={row.report} sessionId={sessionId} />
                  ) : row.kind === 'timeline' ? (
                    <TurnTimelineView
                      timeline={row.timeline}
                      user={row.user}
                      onResolveApproval={onResolveApproval}
                      onReviewChanges={reviewFor(row.timeline)}
                      opened={openedFor(row.timeline.turnId)}
                      planActions={pendingPlan && row.timeline.turnId === latestTurn.turnId && onImplementPlan ? <><span className="plan-card-question">{t('plan.implementQuestion')}</span><button type="button" disabled={planStarting} onClick={() => setDismissedPlans(current => new Set(current).add(latestTurn.turnId))} className="btn btn-quiet btn-sm">{t('plan.notNow')}</button><button type="button" disabled={planStarting} className="btn btn-primary btn-sm" onClick={async () => { if (planStartingRef.current) return; planStartingRef.current = true; setPlanStarting(true); try { await onImplementPlan() } finally { planStartingRef.current = false; setPlanStarting(false) } }}>{planStarting ? t('plan.starting') : t('plan.implement')}</button></> : undefined}
                    />
                  ) : <MessageBubble message={row.message} />}
                  </FileTurnContext.Provider>
                  </PresenceRowContext.Provider>
                </div>
                )
              }}
            </Virtualizer>
            </ActivityLayoutContext.Provider>
            </div>
          </div>
          <ScrollToBottom
            visible={!atBottom && stream.length > 0}
            working={activeTimeline}
            needsYou={waitingOnYou}
            newResult={unreadResults > 0}
            onClick={() => {
              settleReveal(sessionId)
              followRef.current = true
              anchorRef.current = { follow: true }
              setAtBottom(true)
              if (stream.length > 0) jumpToEnd()
            }}
          />
          {sessionId !== '' && <StickyNote key={`note:${sessionId}`} sessionId={sessionId} compact={homeVariant === 'pane'} />}
        </div>
    ) : presentation === 'loading' ? (
        <div key={sessionId + ':loading'} aria-busy="true" data-testid="chat-loading" className="flex min-h-full flex-col">
          {[72, 100, 86, 94].map((width, group) => (
            <div key={group} className="mx-auto w-full max-w-3xl space-y-2 px-4 pt-6">
              <div className="h-3 rounded bg-[var(--bg-active)] motion-safe:animate-pulse" style={{ width: width + '%' }} />
              <div className="h-3 rounded bg-[var(--bg-active)] motion-safe:animate-pulse" style={{ width: Math.max(40, width - 25) + '%' }} />
            </div>
          ))}
        </div>
    ) : presentation === 'error' ? (
        <div role="alert" data-testid="chat-history-error" className="m-auto flex max-w-md flex-col items-center gap-3 px-6 text-center">
          <p className="text-sm text-[var(--text-muted)]">{t('history.loadFailed')}</p>
          <button type="button" onClick={onRetryHistory} className="btn btn-primary">
            {t('history.retry')}
          </button>
        </div>
    ) : undefined}>
      {!processesInPanel && (presentation === 'empty' || presentation === 'conversation') && sessionId !== '' && (
        <>
          <OrphanProcesses key={`orphans:${sessionId}`} sessionId={sessionId} onlySession />
          <ProcessesDock key={`processes:${sessionId}`} sessionId={sessionId} openSignal={processesOpenSignal} />
        </>
      )}
      {(presentation === 'empty' || presentation === 'conversation') && (
        <>
          {sessionId !== '' && <GoalDock key={`goal:${sessionId}`} sessionId={sessionId} onHint={(text) => void onSend(text)} />}
          {sessionId !== '' && <ChildDecisions key={`children:${sessionId}`} sessionId={sessionId} />}
          <Questions key={`questions:${sessionId}`} sessionId={sessionId} asked={askedQuestion} />
          {queue}
          {composer}
        </>
      )}
    </HomeWelcome>
    </ChatFileDropZone></ActivityImageProvider>
  )
}

/** Memoizado: cada instancia solo repinta cuando cambian sus props (su sesión). */
export default memo(ChatView)

/**
 * «Cargar anteriores» (#70): una conversación larga abre con su última página;
 * lo anterior llega al pedirlo. Sin acción (vistas antiguas), queda la nota.
 */
function LoadEarlier({ total, onLoad }: { total: number; onLoad?: () => Promise<void> | void }) {
  const { t } = useI18n()
  const [loading, setLoading] = useState(false)
  if (!onLoad) {
    return <p className="history-earlier"><span className="history-earlier-note">{t('history.hasMore', { n: total })}</span></p>
  }
  return (
    <div className="history-earlier">
      <button
        type="button"
        data-testid="history-load-earlier"
        className="history-earlier-button"
        data-loading={loading || undefined}
        disabled={loading}
        onClick={() => {
          setLoading(true)
          void Promise.resolve(onLoad()).finally(() => setLoading(false))
        }}
      >
        {loading ? <LoaderCircle size={12} className="motion-safe:animate-spin" aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />}
        {loading ? t('history.loadingEarlier') : t('history.loadEarlier')}
      </button>
    </div>
  )
}
