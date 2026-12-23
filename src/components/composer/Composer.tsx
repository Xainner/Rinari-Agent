import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import { toast } from 'sonner'
import { selectOverlayDepth, useOverlayStore } from '../../stores/overlay'
import { EnvironmentChip } from '../../features/environments/EnvironmentChip'
import { engineOfSession } from '../../platform/environments'
import { ComposerStatus } from '../../features/activity/ComposerStatus'
import DictationButton from '../../features/dictation/DictationButton'
import CallButton from '../../features/conversation/CallButton'
import { useDictationPrefs } from '../../features/dictation/dictationPrefs'
import { useReducedMotion } from 'framer-motion'
import { createPortal } from 'react-dom'
import { ArrowUp, Check, FileText, Film, Image as ImageIcon, LoaderCircle, MoreHorizontal, Music, Pause, Play, Plus, RefreshCw, Search, Shield, Sparkles, Square, X } from 'lucide-react'
import { RINARI_MENTION, offersRinari, rinariMessage } from '../../features/presence/rinariMention'
import { platform } from '../../platform'
import { useI18n } from '../../i18n'
import { AttachmentPreview } from '../AttachmentPreview'
import { AttachmentPlayer, isPlayableAttachment } from '../AttachmentMedia'
import ImageViewer, { useImageViewer } from '../image-viewer/ImageViewer'
import { attachmentViewerImages, isImageAttachment } from '../image-viewer/attachmentImages'
import { useFileWorkspace } from '../../features/files/FileWorkspace'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { ReadingBadges, RecognizedPreview, coverageDetail } from '../AttachmentReading'

import { selectDraft, useComposerStore } from '../../stores/composer'
import { readModeFields, readModeOf, useImageReadPrefs, type ImageReadMode } from '../../stores/imageReadPrefs'
import { useUIStore } from '../../stores/ui'
import { engineApi, commandMessage, type ModelRefreshResult, type ModelSummary, type ProviderSummary } from '../../services/engine'
import type { AttachmentRef } from '../../types'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { supportsEffort, type ReasoningEffort } from '../../lib/reasoning'
import ModelPicker from './ModelPicker'
import { ProjectChip } from './ProjectChip'
import { MENTION_FILE_EVENT, TREE_FILE_MIME, type TreeFileRef } from '../../features/files/treeFile'
import EffortPicker from './EffortPicker'
import ContextRing from '../../features/context/ContextRing'
import { useComposerHeight } from './useComposerHeight'
import { useChatFileReceiver } from './ChatFileDropZone'
import { FOCUS_COMPOSER_EVENT, takePendingComposerFocus, type ComposerFocusDetail } from './focusComposer'
import ComposerQuotes from '../../features/quote/ComposerQuotes'
import { messageWithQuotes } from '../../features/quote/quote'
import { selectQuotes, useQuoteStore } from '../../features/quote/quoteStore'
import { matchSlashCommands, parseSlashCommand, planSlash, runsOnPick, slashQuery, type SlashPlan } from './slashCommands'
import { useSlashCommands } from './useSlashCommands'
import { SlashMenu, groupSlashCommands } from './SlashMenu'
import type { SlashCommand } from '../../services/engine'
import type { SendOptions } from '../../features/engine/useEngineSession'
import type { I18nKey } from '../../i18n'
import { FullAccessDialog } from '../../features/permissions/FullAccessDialog'
import { INLINE_MAX_BYTES, attachmentCategory, attachmentKind, contentKey, formatMiB, maxBytes, newAttachmentId } from './attachmentRules'

export type ComposerPlacement = 'centered' | 'bottom'

const permissionColors = {
  'read-only': 'var(--text-muted)',
  workspace: 'var(--access-workspace)',
  'full-access': 'var(--access-full)',
} as const

interface ComposerProps {
  placement: ComposerPlacement
  onSend: (text: string, attachments?: AttachmentRef[], options?: SendOptions) => Promise<boolean>
  /**
   * Comandos `/` de interfaz (nueva, compactar, cambios…). `/help` y
   * `/model` los resuelve el compositor; sin este manejador el resto no se ofrece.
   */
  onUiCommand?: (name: string, text: string) => boolean | Promise<boolean>
  onPrepareAttachments?: (attachments: AttachmentRef[]) => Promise<AttachmentRef[]>
  onCancelAttachmentPreparation?: (attachments: AttachmentRef[]) => Promise<void>
  sessionId?: string
  /**
   * Clave del borrador. Por defecto `sessionId` o `'draft'` antes de que exista
   * sesión. Cada instancia lee y escribe únicamente esta clave.
   */
  draftKey?: string
  /**
   * Instancia de la vista Normal: mantiene sincronizado el espejo legacy del
   * store (`switchSession`) para los consumidores que aún lo usan. Los
   * Composers de un board pasan `false`.
   */
  primary?: boolean
  /**
   * Único destinatario de `rinari:focus-composer` y del autofocus al cambiar
   * de disposición. En un board solo el panel enfocado lo recibe.
   */
  acceptsGlobalFocus?: boolean
  isStreaming: boolean
  onStop: () => void
  /**
   * Mientras Rinari trabaja, Enter le da el mensaje en el turno en curso (lo
   * lee al terminar el paso actual). Sin esta prop el compositor espera.
   */
  /** `now`: «Enviar ahora» (#31), corta el paso en curso. */
  onSteer?: (text: string, attachments?: AttachmentRef[], now?: boolean) => Promise<boolean>
  /** Tab mientras trabaja: el mensaje espera a que termine el turno. */
  onQueue?: (text: string, files?: AttachmentRef[]) => Promise<boolean>
  models: ModelSummary[]
  /** Catálogo de proveedores para resolver el logo por alias/endpoint. */
  providers?: ProviderSummary[]
  activeAlias: string | null
  activeModel?: ModelSummary | null
  onUseModel: (model: ModelSummary) => void
  onDiscoverModels: () => void
  onRefreshModels?: () => Promise<ModelRefreshResult>
  onOpenProviders: () => void
  sessionMode: string | null
  onModeChange: (mode: string) => void
  reasoningEffort: ReasoningEffort
  onReasoningChange: (effort: ReasoningEffort) => void
  permissionProfile: 'read-only' | 'workspace' | 'full-access'
  effectivePermissionProfile: 'read-only' | 'workspace' | 'full-access'
  permissionProfilesV2: boolean
  onPermissionChange: (profile: string) => void
  onSearchFiles: (query: string) => Promise<{ root: string; files: Array<{ path: string; relative_path: string; name: string }> }>
  /**
   * Proyecto de una conversación nueva, elegible antes del primer envío (#42).
   * Solo en un borrador; sin él no hay chip.
   */
  draftProject?: DraftDestination
  /** Quién responde, si no es Rinari (un agente de la Agency): los textos lo nombran. */
  assistantName?: string
  /**
   * `@Rinari` al principio (RC-11): el mensaje va a Presencia con este chat de
   * contexto, también mientras el chat trabaja. Sin esta prop no se ofrece.
   */
  onRinari?: (text: string, files: AttachmentRef[]) => Promise<boolean>
}

/** Dónde nacerá una conversación que aún no existe. */
export interface DraftDestination {
  projectId: string | null
  onChange: (projectId: string | null) => void
  /** Un panel de Boards tiene su propio entorno; sin él, el que dice Normal. */
  engine?: string
  onEngineChange?: (engine: string) => void
  /** Ya existe (su primer mensaje no salió): su destino ya no cambia. */
  locked?: boolean
}

const MODES = ['plan', 'build', 'review'] as const

/** Comandos `/` de interfaz que resuelve el propio compositor. */
const LOCAL_SLASH = new Set(['help', 'model'])
/** Plazo del segundo Escape que detiene el turno cuando hay texto escrito. */
const ESCAPE_AGAIN_MS = 1_500

/**
 * Escape es antes de lo que esté encima que del turno: un diálogo, la vista
 * previa de un panel o el panel lateral ampliado se cierran primero.
 */
function escapeWantedAbove(from: HTMLElement): boolean {
  if (selectOverlayDepth(useOverlayStore.getState()) > 0) return true
  if (document.querySelector('[role="dialog"][aria-modal="true"], [data-testid="pane-peek"]')) return true
  return Boolean(from.closest('.session-workspace[data-amp]'))
}
/** Comandos de interfaz del Engine que el escritorio ya no ofrece: su vista se quitó del panel (0.4.0). */
const DROPPED_SLASH = new Set(['tasks'])

/** Descripción localizada de los comandos integrados; el resto usa la del Engine. */
const SLASH_DESCRIPTION_KEYS: Record<string, I18nKey> = {
  child: 'slash.child',
  help: 'slash.help',
  new: 'slash.new',
  plan: 'slash.plan',
  build: 'slash.build',
  review: 'slash.review',
  test: 'slash.test',
  skill: 'slash.skill',
  learn: 'slash.learn',
  skills: 'slash.skills',
  compact: 'slash.compact',
  autocompact: 'slash.autocompact',
  context: 'slash.context',
  model: 'slash.model',
  diff: 'slash.diff',
  goal: 'slash.goal',
  init: 'slash.init',
  fork: 'slash.fork',
  rename: 'slash.rename',
}

/**
 * Composer: una sola unidad visual (textarea + toolbar con modelo).
 * El borrador vive en el store y sobrevive al cambio centered ↔ bottom.
 * Los adjuntos nativos y las referencias @ se conservan como rutas hasta que
 * el motor los valida para el turno.
 */
function Composer({
  placement,
  onSend,
  onUiCommand,
  onPrepareAttachments,
  onCancelAttachmentPreparation,
  sessionId,
  draftKey: explicitDraftKey,
  primary = true,
  acceptsGlobalFocus = true,
  isStreaming,
  onStop,
  onSteer,
  onQueue,
  models,
  providers,
  activeAlias,
  activeModel,
  onUseModel,
  onDiscoverModels,
  onRefreshModels,
  onOpenProviders,
  sessionMode,
  onModeChange,
  reasoningEffort,
  onReasoningChange,
  permissionProfile,
  effectivePermissionProfile,
  permissionProfilesV2,
  onPermissionChange,
  onSearchFiles,
  draftProject,
  assistantName,
  onRinari,
}: ComposerProps) {
  const { t } = useI18n()
  const draftKey = explicitDraftKey ?? (sessionId || 'draft')
  const draft = useComposerStore(selectDraft(draftKey))
  const text = draft.text
  // Pieces of messages quoted from the selection card, as chips above the box.
  const quotes = useQuoteStore(selectQuotes(draftKey))
  const appReduceMotion = useUIStore((s) => s.reduceMotion)
  const systemReducedMotion = useReducedMotion()
  // Indicador deslizante del modo: una sola pieza a nivel del grupo,
  // posicionada con medidas reales (sin layoutId). La medición absorbe
  // el padding del grupo porque los botones cuelgan de él.
  const reducePillMotion = appReduceMotion || Boolean(systemReducedMotion)
  const pillDuration = reducePillMotion ? 0 : 0.22
  // A legacy mode ("ask", from terminal sessions) runs as BUILD in the Engine;
  // showing no mode selected made it look broken.
  const rawMode = (sessionMode ?? 'build').toLowerCase()
  const currentMode = (MODES as readonly string[]).includes(rawMode) ? rawMode : 'build'
  // Modo pedido con clic en este grupo: solo ese cambio viaja. Un cambio
  // que llega solo (conversación nueva que corrige plan anterior a build,
  // sincronización del engine) se coloca sin animar: es el viaje fantasma.
  // Guardar el pedido en ref (no estado) evita un render extra que
  // cortaría la animación en pleno vuelo.
  const userModeRef = useRef<string | null>(null)
  const pillArmed = userModeRef.current === currentMode && pillDuration !== 0
  const modesGroupRef = useRef<HTMLDivElement>(null)
  const modeButtonRefs = useRef(new Map<string, HTMLButtonElement>())
  const pillRef = useRef<HTMLSpanElement>(null)
  // Colocación imperativa en layout effect, sin pasar por estado: la
  // escritura llega en el mismo commit y el navegador transiciona desde
  // lo ya pintado. Con estado React, la medición se aplicaría antes del
  // primer pintado del cambio y el viaje nunca se vería. Al montar, la
  // primera escritura ocurre antes del primer pintado: la pill aparece
  // ya colocada, sin viaje fantasma (conversación nueva).
  const placePill = useCallback(() => {
    const pill = pillRef.current
    const button = modeButtonRefs.current.get(currentMode)
    if (!pill || !button) return
    pill.style.width = button.offsetWidth + 'px'
    pill.style.transform = 'translateX(' + button.offsetLeft + 'px)'
  }, [currentMode])
  // Re-place on a mode or language change only: placePill reads layout, and
  // running it after every render forced a synchronous layout on each
  // streamed delta. Size changes (zoom, fonts, container) go through the
  // ResizeObserver below.
  useLayoutEffect(() => {
    placePill()
  }, [placePill, t])
  useEffect(() => {
    const group = modesGroupRef.current
    if (!group || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => placePill())
    observer.observe(group)
    return () => observer.disconnect()
  }, [placePill])
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // The latest send, for dictation's optional «send when done» (it runs after an await).
  const handleSendRef = useRef<() => Promise<void>>(async () => {})
  const preparationGenerationRef = useRef(new Map<string, number>())
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [attachmentOpen, setAttachmentOpen] = useState(false)
  const [permissionOpen, setPermissionOpen] = useState(false)
  // «Acceso completo» se confirma en un diálogo antes de pedirlo.
  const [confirmFullAccess, setConfirmFullAccess] = useState(false)
  // En un panel de Boards la confirmación sale sobre ese panel (plan-boards C14).
  const [fullAccessHost, setFullAccessHost] = useState<HTMLElement | null>(null)
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentRef | null>(null)
  // El audio o video adjunto que suena bajo los chips (#57), uno a la vez.
  const [playingId, setPlayingId] = useState<string | null>(null)
  // El menú «Enviar como…» abierto, por chip (también con clic derecho, #77).
  const [readMenuId, setReadMenuId] = useState<string | null>(null)
  // Un solo visor grande para las imágenes del composer (#77).
  const viewer = useImageViewer()
  const fileWorkspace = useFileWorkspace()
  // Dónde vive la conversación o, si aún no existe, dónde nacerá; sin él, el
  // entorno en uso. Un panel de Boards puede ser de otro que el de Normal.
  const engine = (sessionId ? engineOfSession(sessionId) : draftProject?.engine) ?? undefined
  const [previewUrl, setPreviewUrl] = useState<string | undefined>()
  const [previewText, setPreviewText] = useState<string | undefined>()
  const [previewLoading, setPreviewLoading] = useState(false)
  const [attachmentNotice, setAttachmentNotice] = useState<string | undefined>()
  const reasoningCapabilities = activeModel?.capabilities ?? models.find(model => model.alias === activeAlias)?.capabilities
  // Solo se vuelve a «Predeterminado» cuando se sabe que el modelo no admite
  // ese nivel: mientras sus capacidades cargan, o si no dice nada de ellas
  // (H-20), la elección se queda.
  useEffect(() => {
    const known = reasoningCapabilities && Object.keys(reasoningCapabilities).length > 0
    if (known && !supportsEffort(reasoningCapabilities, reasoningEffort)) onReasoningChange('off')
  }, [reasoningCapabilities, reasoningEffort, onReasoningChange])
  const attachments = draft.attachments
  const viewerImages = useMemo(() => attachmentViewerImages(attachments, fileWorkspace), [attachments, fileWorkspace])
  const playing = sessionId && playingId ? attachments.find((file) => file.id === playingId && file.uri) : undefined
  const addAttachmentFor = useComposerStore((s) => s.addAttachmentFor)
  const updateAttachmentFor = useComposerStore((s) => s.updateAttachmentFor)
  const removeAttachmentFor = useComposerStore((s) => s.removeAttachmentFor)
  const setTextFor = useComposerStore((s) => s.setTextFor)
  const updateAttachmentById = useComposerStore((s) => s.updateAttachmentById)
  const replaceAttachmentById = useComposerStore((s) => s.replaceAttachmentById)
  const removeAttachmentsById = useComposerStore((s) => s.removeAttachmentsById)
  const restoreSubmission = useComposerStore((s) => s.restoreSubmission)
  const switchDraftSession = useComposerStore((s) => s.switchSession)
  const setText = (value: string) => setTextFor(draftKey, value)
  const [fileMatches, setFileMatches] = useState<Array<{ path: string; relative_path: string; name: string }>>([])
  const mention = text.match(/(?:^|\s)@([^\s]*)$/)?.[1] ?? null
  // Comandos `/`: el catálogo llega del Engine al escribir la primera barra.
  const [engineCommands, loadCommands] = useSlashCommands(sessionId, engine)
  const wantsCommands = text.startsWith('/')
  useEffect(() => {
    if (wantsCommands) loadCommands()
  }, [wantsCommands, loadCommands])
  const slashCommands = engineCommands.filter((command) => !(command.kind === 'ui' && DROPPED_SLASH.has(command.name)) && (command.kind !== 'ui' || LOCAL_SLASH.has(command.name) || Boolean(onUiCommand)))
  const slashQ = slashQuery(text)
  // Sin tope: con solo «/» también deben verse las skills (van tras los comandos).
  const slashMatches = slashQ !== null ? groupSlashCommands(matchSlashCommands(slashQ, slashCommands, Number.POSITIVE_INFINITY)) : []
  const [slashHighlight, setSlashHighlight] = useState(0)
  // Las sugerencias (/, @) se abren encima del compositor, fuera de su caja.
  // Su contenedor hace scroll cuando el compositor crece, y eso las
  // recortaba: van en un portal, ancladas a la caja medida del compositor.
  const rootRef = useRef<HTMLDivElement>(null)
  const [menuBox, setMenuBox] = useState<{ left: number; width: number; bottom: number } | null>(null)
  useEffect(() => {
    setSlashHighlight(0)
  }, [slashQ])
  // «@», «@ri»… al principio: la primera sugerencia es Rinari (RC-11).
  const rinariOffer = Boolean(onRinari) && offersRinari(text)
  const menuOpen = slashMatches.length > 0 || fileMatches.length > 0 || rinariOffer
  const menuRef = useRef<HTMLDivElement>(null)
  // Con las flechas, la opción elegida no se salía de la lista visible.
  useEffect(() => {
    const selected = menuRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
    selected?.scrollIntoView?.({ block: 'nearest' })
  }, [slashHighlight, menuBox])
  useLayoutEffect(() => {
    if (!menuOpen) {
      setMenuBox(null)
      return
    }
    const measure = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect) return
      setMenuBox({ left: rect.left + 8, width: Math.max(0, rect.width - 16), bottom: window.innerHeight - rect.top + 8 })
    }
    measure()
    window.addEventListener('resize', measure)
    // Captura: el scroll del contenedor del compositor también mueve la caja.
    window.addEventListener('scroll', measure, true)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    if (rootRef.current) observer?.observe(rootRef.current)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      observer?.disconnect()
    }
  }, [menuOpen])
  const [modelSignal, setModelSignal] = useState(0)
  // «Cambiar modelo» desde un error del turno abre el selector de esta sesión.
  const pickerRequest = useUIStore((s) => s.modelPickerRequest)
  useEffect(() => {
    if (pickerRequest && sessionId && pickerRequest.sessionId === sessionId) setModelSignal((value) => value + 1)
  }, [pickerRequest, sessionId])
  const [visionRoute, setVisionRoute] = useState<{ key: string; available: boolean; reason: string; destination: string }>()
  const [visionRevision, setVisionRevision] = useState(0)
  useEffect(() => { const refresh = () => setVisionRevision(n => n + 1); window.addEventListener('rinari-vision-changed', refresh); return () => window.removeEventListener('rinari-vision-changed', refresh) }, [])
  const imageAttachments = attachments.filter((file) => file.kind === 'image' || file.mime_type?.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(file.name))
  const visualAttachments = attachments.filter((file) =>
    (file.images?.length ?? 0) > 0
    || (file.kind === 'pdf' && (file.visualPages?.length ?? 0) > 0)
    || (imageAttachments.includes(file) && (file.ocr !== true || file.keepImage === true)),
  )
  const visionModelId = activeModel?.id ?? models.find(model => model.alias === activeAlias)?.id
  const visionRouteKey = `${sessionId || 'draft'}:${visionModelId || activeAlias}`
  const visionUnavailable = visualAttachments.length > 0 && visionRoute?.key === visionRouteKey && !visionRoute.available

  useEffect(() => {
    let cancelled = false
    if (sessionId || visionModelId) void engineApi.sessionImageSupport(sessionId ?? null, visionModelId, engine).then(support => {
      if (!cancelled && support.model_id === visionModelId) setVisionRoute({ key: visionRouteKey, available: support.available, reason: support.reason, destination: `${support.destination_provider} / ${support.destination_model ?? support.destination_model_id}` })
    }).catch(error => { if (!cancelled) setVisionRoute({ key: visionRouteKey, available: false, reason: commandMessage(error), destination: '' }) })
    return () => { cancelled = true }
  }, [sessionId, activeAlias, attachments.length, visionRouteKey, visionModelId, visionRevision, engine])

  useEffect(() => {
    // Only the Normal instance moves the legacy mirror; a board pane must not
    // redirect wrappers that other components still call without a key.
    if (primary) switchDraftSession(draftKey)
  }, [draftKey, primary, switchDraftSession])

  useEffect(() => {
    if (mention === null) {
      setFileMatches([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void onSearchFiles(mention).then((result) => {
        if (!cancelled) setFileMatches(result.files.slice(0, 12))
      }).catch(() => {
        if (!cancelled) setFileMatches([])
      })
    }, 120)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [mention, onSearchFiles])

  /** Focus with the caret after the text: a quote was just appended to this draft. */
  const focusAtEnd = useCallback(() => {
    const box = textareaRef.current
    if (!box) return
    box.focus()
    // The appended text reaches the box on the next render.
    requestAnimationFrame(() => {
      const end = box.value.length
      box.focus()
      box.setSelectionRange(end, end)
      box.scrollTop = box.scrollHeight
    })
  }, [])

  useEffect(() => {
    if (takePendingComposerFocus(draftKey)) focusAtEnd()
  }, [draftKey, focusAtEnd])

  useEffect(() => {
    function focus(event: Event) {
      const detail = (event as CustomEvent<ComposerFocusDetail | undefined>).detail
      // A request for a draft (a quote) is claimed by one box of that draft,
      // the one in the chat of the selection when it says which.
      if (detail?.draftKey) {
        if (detail.claimed || detail.draftKey !== draftKey) return
        const root = rootRef.current
        if (detail.scope && (!root || !detail.scope.contains(root))) return
        detail.claimed = true
        focusAtEnd()
        return
      }
      // A typed request names its session and reaches that instance even when
      // it is not the one accepting global focus (e.g. the pane header menu
      // focusing its own composer). A legacy event without detail goes to
      // whichever instance currently accepts global focus.
      const wanted = detail?.sessionId
      if (wanted) {
        if (!sessionId || wanted !== sessionId) return
      } else if (!acceptsGlobalFocus) {
        return
      }
      textareaRef.current?.focus()
    }
    window.addEventListener(FOCUS_COMPOSER_EVENT, focus)
    return () => window.removeEventListener(FOCUS_COMPOSER_EVENT, focus)
  }, [acceptsGlobalFocus, sessionId, draftKey, focusAtEnd])

  useEffect(() => {
    if (!acceptsGlobalFocus) return
    // Pulsar el botón del panel lateral de un panel de Boards lo enfoca y abre
    // a la vez el cajón, que toma el foco: el composer no se lo quita.
    if (document.activeElement?.closest('.pane-dock-drawer')) return
    textareaRef.current?.focus()
  }, [placement, acceptsGlobalFocus])

  const { armSendReset, cancelSendReset } = useComposerHeight(textareaRef, text, draftKey, placement, reducePillMotion)

  const canSteer = isStreaming && Boolean(onSteer)
  /** Cuándo se pulsó el primer Escape con texto escrito (0: ninguno). */
  const escapeArmedAt = useRef(0)

  /**
   * Mensaje durante el turno: ahora (guiar) o al terminar (cola). Los adjuntos
   * listos van con el texto en los dos casos (#54; la cola, auditoría 2026-11 D3).
   */
  async function handleSteer(later: boolean, now = false) {
    // Sin esperar nada antes: un mensaje normal sale en este mismo tick.
    if (forRinari()) return sendToRinari()
    const submissionSessionKey = draftKey
    const draft = useComposerStore.getState().getDraft(submissionSessionKey)
    const content = draft.text
    const files = draft.attachments.filter((item) => item.status !== 'error' && item.status !== 'preparing')
    const quoteStore = useQuoteStore.getState()
    if (later ? !onQueue : !onSteer) return
    if ((!content.trim() && files.length === 0 && selectQuotes(submissionSessionKey)(quoteStore).length === 0) || isSubmitting) return
    armSendReset()
    setTextFor(submissionSessionKey, '')
    const quoted = quoteStore.take(submissionSessionKey)
    const message = messageWithQuotes(quoted, content.trim())
    textareaRef.current?.focus()
    setIsSubmitting(true)
    try {
      const delivered = later ? await onQueue!(message, files) : (now ? await onSteer!(message, files, true) : await onSteer!(message, files))
      if (!delivered) {
        setTextFor(submissionSessionKey, content)
        useQuoteStore.getState().restore(submissionSessionKey, quoted)
        cancelSendReset()
      } else if (files.length) {
        removeAttachmentsById(files.map((item) => item.id))
      }
    } catch {
      setTextFor(submissionSessionKey, content)
      useQuoteStore.getState().restore(submissionSessionKey, quoted)
      cancelSendReset()
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * What was dictated goes where the cursor is, with a space on each side
   * when it touches other words. It is never sent unless the owner turned
   * on «send when done» in Settings › Dictation.
   */
  function insertDictation(spoken: string) {
    const box = textareaRef.current
    const current = useComposerStore.getState().getDraft(draftKey).text
    const start = box && document.activeElement === box ? box.selectionStart : current.length
    const end = box && document.activeElement === box ? box.selectionEnd : current.length
    const before = current.slice(0, start)
    const after = current.slice(end)
    const lead = before && !/\s$/.test(before) ? ' ' : ''
    const trail = after && !/^\s/.test(after) ? ' ' : ''
    setTextFor(draftKey, before + lead + spoken + trail + after)
    const caret = (before + lead + spoken).length
    requestAnimationFrame(() => {
      box?.focus()
      box?.setSelectionRange(caret, caret)
    })
    if (useDictationPrefs.getState().sendOnFinish) void handleSendRef.current()
  }

  /** `@Rinari …`: a Presencia, con este chat de contexto, aunque el chat esté trabajando. */
  /** El borrador empieza por `@Rinari` y aquí se le puede escribir. */
  function forRinari(): boolean {
    return Boolean(onRinari) && rinariMessage(useComposerStore.getState().getDraft(draftKey).text) !== null
  }

  async function sendToRinari(): Promise<void> {
    if (!onRinari) return
    const submissionSessionKey = draftKey
    const store = useComposerStore.getState()
    const current = store.getDraft(submissionSessionKey)
    const content = current.text
    const rest = rinariMessage(content)
    if (rest === null) return
    const outgoing = current.attachments
    const quoteStore = useQuoteStore.getState()
    if (isSubmitting || outgoing.some((item) => item.status === 'preparing' || item.status === 'error')) return
    if (!rest && outgoing.length === 0 && selectQuotes(submissionSessionKey)(quoteStore).length === 0) return
    const attachmentIds = outgoing.map((item) => item.id)
    armSendReset()
    store.clearFor(submissionSessionKey)
    const quoted = quoteStore.take(submissionSessionKey)
    textareaRef.current?.focus()
    setIsSubmitting(true)
    try {
      const ok = await onRinari(messageWithQuotes(quoted, rest) || t('attach.reviewPrompt'), outgoing)
      if (ok) removeAttachmentsById(attachmentIds)
      else {
        restoreSubmission(submissionSessionKey, attachmentIds, content)
        useQuoteStore.getState().restore(submissionSessionKey, quoted)
        cancelSendReset()
      }
    } catch {
      restoreSubmission(submissionSessionKey, attachmentIds, content)
      useQuoteStore.getState().restore(submissionSessionKey, quoted)
      cancelSendReset()
    } finally {
      setIsSubmitting(false)
    }
  }

  function pickRinari() {
    setText(`${RINARI_MENTION} `)
    setFileMatches([])
    textareaRef.current?.focus()
  }

  async function handleSend() {
    if (forRinari()) return sendToRinari()
    // Capture identity and content before any await: focus or view changes
    // during the request must not redirect the outcome to another draft.
    const submissionSessionKey = draftKey
    const store = useComposerStore.getState()
    const current = store.getDraft(submissionSessionKey)
    const content = current.text
    const outgoing = current.attachments
    const attachmentIds = outgoing.map((item) => item.id)
    const quoteStore = useQuoteStore.getState()
    const hasQuotes = selectQuotes(submissionSessionKey)(quoteStore).length > 0
    if (isStreaming || isSubmitting || visionUnavailable || outgoing.some((item) => item.status === 'preparing' || item.status === 'error') || (!content.trim() && outgoing.length === 0 && !hasQuotes)) return
    // `/comando`: la interfaz lo resuelve aquí o viaja con el turno para que el
    // Engine lo expanda. Un texto que empieza por `/` sin ser comando (una
    // ruta) se envía tal cual.
    const slash = content.startsWith('/') ? parseSlashCommand(content, slashCommands) : null
    const plan = slash ? planSlash(slash.command, slash.text) : null
    if (plan && plan.kind !== 'send') {
      setTextFor(submissionSessionKey, '')
      const handled = await runLocalSlash(plan)
      if (!handled) setTextFor(submissionSessionKey, content)
      textareaRef.current?.focus()
      return
    }
    const sendOptions: SendOptions = plan?.kind === 'send' ? { command: { name: plan.name, text: plan.text } } : {}
    armSendReset()
    store.clearFor(submissionSessionKey)
    // A command travels as typed; the quotes wait for the next message.
    const quoted = sendOptions.command ? [] : quoteStore.take(submissionSessionKey)
    textareaRef.current?.focus()
    setIsSubmitting(true)
    try {
      const message = messageWithQuotes(quoted, content.trim()) || t('attach.reviewPrompt')
      const ok = await (sendOptions.command ? onSend(message, outgoing, sendOptions) : onSend(message, outgoing))
      if (ok) removeAttachmentsById(attachmentIds)
      if (!ok) {
        restoreSubmission(submissionSessionKey, attachmentIds, content)
        useQuoteStore.getState().restore(submissionSessionKey, quoted)
        cancelSendReset()
      }
    } catch {
      restoreSubmission(submissionSessionKey, attachmentIds, content)
      useQuoteStore.getState().restore(submissionSessionKey, quoted)
      cancelSendReset()
    } finally {
      setIsSubmitting(false)
    }
  }

  handleSendRef.current = handleSend

  async function runLocalSlash(plan: Exclude<SlashPlan, { kind: 'send' }>): Promise<boolean> {
    if (plan.kind === 'mode') {
      onModeChange(plan.mode)
      return true
    }
    if (plan.name === 'help') {
      setText('/')
      return true
    }
    if (plan.name === 'model') {
      const wanted = plan.text ? models.find((model) => model.alias === plan.text || model.id === plan.text) : undefined
      if (wanted) onUseModel(wanted)
      else setModelSignal((value) => value + 1)
      return true
    }
    if (!onUiCommand) return false
    try {
      return await onUiCommand(plan.name, plan.text)
    } catch {
      return false
    }
  }

  // Al completar un comando el cursor va al final: si se queda tras la «/»,
  // lo que se escriba enseguida cae en medio del nombre.
  const caretToEnd = useRef(false)
  useLayoutEffect(() => {
    if (!caretToEnd.current) return
    caretToEnd.current = false
    const box = textareaRef.current
    if (!box) return
    box.focus()
    box.setSelectionRange(box.value.length, box.value.length)
  }, [text])

  function completeSlash(command: SlashCommand) {
    caretToEnd.current = true
    setText(`/${command.name} `)
  }

  function pickSlash(command: SlashCommand) {
    if (!runsOnPick(command)) {
      completeSlash(command)
      return
    }
    setText(`/${command.name}`)
    void handleSend()
  }

  const canSend = !!text.trim() || attachments.length > 0 || quotes.length > 0

  async function prepareOne(item: AttachmentRef) {
    if (!onPrepareAttachments) {
      // Borrador sin sesión: se prepara al enviar; aquí solo cambia la elección.
      updateAttachmentById(item.id, { ...item, status: undefined, error: undefined })
      return
    }
    const generation = (preparationGenerationRef.current.get(item.id) ?? 0) + 1
    preparationGenerationRef.current.set(item.id, generation)
    const pending = { ...item, status: 'preparing' as const, error: undefined }
    updateAttachmentById(item.id, pending)
    try {
      const prepared = await onPrepareAttachments([pending])
      if (preparationGenerationRef.current.get(item.id) !== generation) return
      replaceAttachmentById(item.id, prepared)
    } catch (error) {
      if (preparationGenerationRef.current.get(item.id) !== generation) return
      updateAttachmentById(item.id, { status: 'error', error: error instanceof Error ? error.message : t('attach.prepareFailed') })
    }
  }

  function addAttachment(item: AttachmentRef) {
    const currentAttachments = useComposerStore.getState().getDraft(draftKey).attachments
    // Lo pegado sin ruta se compara por nombre **y** contenido: dos capturas
    // distintas se llaman las dos `image.png` (#18). Lo que tiene ruta, por
    // su ruta.
    const key = item.data_url ? contentKey(item.data_url) : null
    const duplicate = currentAttachments.some(current => key
      ? current.name === item.name && current.data_url !== undefined && contentKey(current.data_url) === key
      : !current.data_url && current.path === item.path)
    if (duplicate) {
      setAttachmentNotice(t('attach.duplicate', { name: item.name }))
      return
    }
    if (currentAttachments.length >= 8) {
      setAttachmentNotice(t('attach.limitCount'))
      return
    }
    setAttachmentNotice(undefined)
    // «Cómo enviar imágenes por defecto» (Ajustes → Visión, #77).
    const image = item.kind === 'image' || item.mime_type?.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(item.name)
    const defaultMode = useImageReadPrefs.getState().mode
    const chosen = image && item.ocr === undefined && defaultMode !== 'image' ? { ...item, ...readModeFields(defaultMode) } : item
    const pending = onPrepareAttachments
      ? { ...chosen, status: 'preparing' as const, error: undefined }
      : chosen
    addAttachmentFor(draftKey, pending)
    if (onPrepareAttachments) void prepareOne(pending)
  }

  /** Cómo va una imagen, elegido desde su chip (#77): ya no lo cambia el composer. */
  function setImageReadMode(file: AttachmentRef, mode: ImageReadMode) {
    const fields = readModeFields(mode)
    void prepareOne({ ...file, ...fields, ocrAuto: undefined, readChosen: true, derivedUri: fields.ocr ? file.derivedUri : undefined })
  }

  // Sin visión, la imagen va como texto reconocido sin preguntar, y el chip
  // lo marca; con un modelo que ve, vuelve a ir como imagen (#77). Lo que el
  // dueño eligió en el chip se respeta.
  const visionKnown = visionRoute?.key === visionRouteKey ? visionRoute.available : undefined
  useEffect(() => {
    if (visionKnown === undefined) return
    for (const file of imageAttachments) {
      if (file.readChosen || file.status === 'preparing') continue
      if (!visionKnown && !file.ocr) {
        void prepareOne({ ...file, ocr: true, keepImage: undefined, ocrAuto: true })
      } else if (visionKnown && file.ocrAuto) {
        void prepareOne({ ...file, ...readModeFields(useImageReadPrefs.getState().mode), ocrAuto: undefined, derivedUri: undefined })
      }
    }
    // Solo cuando cambia lo que se sabe del modelo o llegan imágenes nuevas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visionKnown, imageAttachments.map((file) => `${file.id}:${file.ocr ? 1 : 0}:${file.status ?? ''}`).join('|')])

  async function cancelAttachment(file: AttachmentRef) {
    // Invalidate local ownership before awaiting the engine so a completion
    // racing with cancellation cannot put the attachment back.
    preparationGenerationRef.current.set(file.id, (preparationGenerationRef.current.get(file.id) ?? 0) + 1)
    removeAttachmentsById([file.id])
    await onCancelAttachmentPreparation?.([file])
  }

  async function openAttachmentPreview(file: AttachmentRef) {
    setPreviewAttachment(file)
    setPreviewUrl(file.previewUrl)
    setPreviewText(undefined)
    if (file.previewUrl || !(file.derivedUri || file.uri)) return
    setPreviewLoading(true)
    try {
      const result = await engineApi.attachmentPreview(file.derivedUri || file.uri || '', 512 * 1024)
      if (typeof result.base64 === 'string' && typeof result.mime_type === 'string') {
        setPreviewUrl(`data:${result.mime_type};base64,${result.base64}`)
      } else if (typeof result.data_url === 'string') {
        setPreviewUrl(result.data_url)
      } else if (typeof result.text === 'string') {
        setPreviewText(result.text)
      }
    } catch {
      setPreviewText(t('attach.previewFailed'))
    } finally {
      setPreviewLoading(false)
    }
  }

  /** Lo que el Engine no aceptará se dice aquí, antes de enviar (#57). */
  function admissible(name: string, size: number, mime?: string) {
    const category = attachmentCategory(name, mime)
    if (!category) {
      setAttachmentNotice(t('attach.unsupported', { name }))
      return null
    }
    if (size > maxBytes(category)) {
      setAttachmentNotice(t('attach.tooLarge', { name, limit: formatMiB(maxBytes(category)) }))
      return null
    }
    return category
  }

  function addBrowserFile(file: File) {
    const category = admissible(file.name, file.size, file.type || undefined)
    if (!category) return
    const isImage = category === 'image'
    // Arrastrado desde el equipo: viaja por su ruta, no entero dentro del
    // mensaje, y el límite de 8 MiB por comando deja de importar (#57).
    const realPath = platform().files.pathFor(file)
    if (!realPath && file.size > INLINE_MAX_BYTES) {
      setAttachmentNotice(t('attach.inlineTooLarge', { name: file.name, limit: formatMiB(INLINE_MAX_BYTES) }))
      return
    }
    const base: AttachmentRef = {
      id: newAttachmentId(),
      path: realPath ?? file.name,
      name: file.name,
      mime_type: file.type || undefined,
      size: file.size,
      source: 'native',
      kind: attachmentKind(category),
      status: 'ready',
    }
    if (realPath && !isImage) {
      addAttachment(base)
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') return
      // Con ruta, el data URL de una imagen solo sirve de miniatura.
      addAttachment(realPath
        ? { ...base, previewUrl: reader.result }
        : { ...base, data_url: reader.result, previewUrl: isImage ? reader.result : undefined })
    }
    reader.readAsDataURL(file)
  }

  useChatFileReceiver(files => { for (const file of files) addBrowserFile(file) })

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    for (const file of Array.from(event.clipboardData.files)) addBrowserFile(file)
  }

  async function chooseFiles() {
    const paths = (await platform().dialog.openFiles({ multiple: true, directory: false, title: t('attach.attachFiles') })) ?? []
    for (const path of paths) {
      const name = path.split(/[/\\]/).pop() ?? path
      const category = attachmentCategory(name)
      if (!category) {
        setAttachmentNotice(t('attach.unsupported', { name }))
        continue
      }
      addAttachment({
        id: newAttachmentId(),
        path,
        name,
        source: 'native',
        kind: attachmentKind(category),
        status: 'ready',
      })
    }
  }

  function beginWorkspaceAttachment() {
    setAttachmentOpen(false)
    const next = text.match(/(?:^|\s)@[^\s]*$/) ? text : `${text}${text && !text.endsWith(' ') ? ' ' : ''}@`
    setText(next)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
    })
  }

  // Del árbol de Archivos (#98): arrastrado o con «Mencionar en el chat», entra como «@archivo».
  const [treeDrag, setTreeDrag] = useState(false)
  function mentionTreeFile(file: TreeFileRef) {
    if (sessionId && file.sessionId !== sessionId) return
    addAttachment({ id: newAttachmentId(), path: file.path, name: file.relative_path, source: 'workspace', kind: /\.(png|jpe?g|webp)$/i.test(file.path) ? 'image' : undefined, status: 'ready' })
    setText(`${text}${text && !/\s$/.test(text) ? ' ' : ''}@${file.relative_path} `)
    textareaRef.current?.focus()
  }
  useEffect(() => {
    const onMention = (event: Event) => {
      const file = (event as CustomEvent<TreeFileRef>).detail
      if (file && sessionId && file.sessionId === sessionId) mentionTreeFile(file)
    }
    window.addEventListener(MENTION_FILE_EVENT, onMention)
    return () => window.removeEventListener(MENTION_FILE_EVENT, onMention)
  })

  function chooseWorkspaceFile(file: { path: string; relative_path: string; name: string }) {
    addAttachment({ id: newAttachmentId(), path: file.path, name: file.relative_path, source: 'workspace', kind: /\.(png|jpe?g|webp)$/i.test(file.path) ? 'image' : undefined, status: 'ready' })
    setText(text.replace(/(?:^|\s)@[^\s]*$/, (match) => `${match.startsWith(' ') ? ' ' : ''}@${file.relative_path} `))
    setFileMatches([])
  }

  return (
    <div ref={rootRef} className="composer-root relative">
      {/* El proyecto de una conversación nueva va encima del composer (#42; decisión del dueño). */}
      {draftProject && !sessionId && (
        <div className="composer-context-row">
          <EnvironmentChip
            engine={draftProject.engine}
            disabled={isSubmitting || draftProject.locked}
            onChange={(engine) => {
              // Un proyecto es de un entorno: el elegido se suelta si es de otro.
              const chosen = draftProject.projectId ? engineOfSession(draftProject.projectId) : null
              if (chosen && chosen !== engine) draftProject.onChange(null)
              draftProject.onEngineChange?.(engine)
            }}
          />
          <ProjectChip projectId={draftProject.projectId} onChange={draftProject.onChange} engine={draftProject.engine} primary={primary} disabled={isSubmitting || draftProject.locked} />
        </div>
      )}
      <div
        onDrop={event => {
          event.preventDefault()
          setTreeDrag(false)
          // Un archivo arrastrado desde el árbol de Archivos (#98): como elegirlo con «@».
          if (!Array.from(event.dataTransfer.types ?? []).includes(TREE_FILE_MIME)) return
          const raw = event.dataTransfer.getData(TREE_FILE_MIME)
          if (raw) { try { mentionTreeFile(JSON.parse(raw) as TreeFileRef) } catch { /* not ours */ } }
        }}
        onDragOver={event => {
          event.preventDefault()
          if (Array.from(event.dataTransfer.types).includes(TREE_FILE_MIME)) { event.dataTransfer.dropEffect = 'copy'; setTreeDrag(true) }
        }}
        onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setTreeDrag(false) }}
        data-working={isStreaming || undefined}
        data-tree-drag={treeDrag || undefined}
        data-toast-avoid=""
        className="composer-surface rounded-[22px] border p-2.5 transition-colors"
      >
        {isStreaming && <span className="flow-ring" aria-hidden="true"><i /></span>}
        {/* Lo que hace Rinari y su lista de pasos, siempre a la vista (plan C). */}
        {sessionId && <ComposerStatus sessionId={sessionId} />}
        <ComposerQuotes draftKey={draftKey} />
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5 px-1">
            {attachments.map((file) => (
              <span
                key={`${file.path}:${file.name}`}
                // La ruta de visión, en el tooltip del chip en vez de una línea aparte (#77).
                title={visualAttachments.includes(file) && visionRoute?.key === visionRouteKey && visionRoute.available ? t('attach.visionRoute', { destination: visionRoute.destination }) : undefined}
                data-vision-route={visualAttachments.includes(file) && visionRoute?.key === visionRouteKey && visionRoute.available ? visionRoute.destination : undefined}
                className="inline-flex max-w-[320px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-muted)]"
                onContextMenu={imageAttachments.includes(file) ? (event) => { event.preventDefault(); setReadMenuId(file.id) } : undefined}
              >
                {isPlayableAttachment(file) ? (
                  <button type="button" disabled={!sessionId || !file.uri} onClick={() => setPlayingId((current) => (current === file.id ? null : file.id))} className="attach-chip-play" aria-pressed={playingId === file.id} aria-label={t(playingId === file.id ? 'attach.stop' : 'attach.play', { name: file.name })} title={t(playingId === file.id ? 'attach.stop' : 'attach.play', { name: file.name })}>
                    <span className="attach-chip-play-icon" aria-hidden="true">{playingId === file.id ? <Pause size={10} /> : <Play size={10} />}</span>
                    {file.kind === 'audio' ? <Music size={12} className="shrink-0" aria-hidden="true" /> : <Film size={12} className="shrink-0" aria-hidden="true" />}
                    <span className="truncate">{file.name}</span>
                  </button>
                ) : (
                  <button type="button" onClick={(event) => (isImageAttachment(file) ? viewer.show(viewerImages, Math.max(0, viewerImages.findIndex((image) => image.key === file.id)), event.currentTarget) : void openAttachmentPreview(file))} className="inline-flex min-w-0 items-center gap-1.5 rounded px-0.5 text-left hover:text-[var(--text)]" title={t('attach.openPreview')}>
                    {file.previewUrl ? <img src={file.previewUrl} alt="" className="size-7 rounded object-cover" /> : file.kind === 'image' ? <ImageIcon size={12} className="shrink-0" /> : <FileText size={12} className="shrink-0" />}
                    <span className="truncate">{file.name}</span>
                  </button>
                )}
                <ReadingBadges attachment={file} />
                {imageAttachments.includes(file) && (
                  // Cómo va esta imagen (#77): el menú del chip sustituye a la barra «Leer imágenes como».
                  <DropdownMenu open={readMenuId === file.id} onOpenChange={(open) => setReadMenuId(open ? file.id : null)}>
                    <DropdownMenuTrigger
                      className="attach-read-trigger"
                      data-testid="attach-read-menu"
                      aria-label={t('attach.read.menu', { name: file.name })}
                      title={t('attach.read.menu', { name: file.name })}
                    >
                      <MoreHorizontal size={12} aria-hidden="true" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-56">
                      <DropdownMenuLabel>{t('attach.read.label')}</DropdownMenuLabel>
                      <DropdownMenuRadioGroup value={readModeOf(file)} onValueChange={(value) => {
                        const mode = value as 'image' | 'text' | 'both'
                        if (readModeOf(file) !== mode || file.ocrAuto) setImageReadMode(file, mode)
                      }}>
                        {(['image', 'text', 'both'] as const).map((mode) => (
                          <DropdownMenuRadioItem key={mode} value={mode} disabled={file.status === 'preparing'} title={t(`attach.read.${mode}Hint`)}>
                            <span className="flex flex-col">
                              <span>{t(`attach.read.as.${mode}`)}</span>
                              <span className="text-[11px] text-[var(--text-subtle)]">{t(`attach.read.${mode}Hint`)}</span>
                            </span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {file.warning && <span title={file.warning} className="text-[var(--warning)]">⚠</span>}
                {file.kind === 'pdf' && <details className="relative"><summary className="cursor-pointer rounded px-1 text-[10px] text-[var(--text-subtle)] hover:text-[var(--text)]">PDF</summary><div className="absolute top-full right-0 z-40 mt-1 w-56 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-2 shadow-xl"><label className="block text-[10px] text-[var(--text-subtle)]">{t('attach.pdfPages')}<input disabled={file.status === 'preparing'} defaultValue={file.pageRange ?? ''} onChange={(event) => updateAttachmentFor(draftKey, file.id, { pageRange: event.target.value || undefined })} className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--bg-subtle)] px-1.5 py-1 font-mono text-[11px] text-[var(--text)] outline-none disabled:opacity-50" /></label><label className="mt-2 block text-[10px] text-[var(--text-subtle)]">{t('attach.pdfVisualPages')}<input disabled={file.status === 'preparing'} defaultValue={file.visualPages?.join(',') ?? ''} onChange={(event) => updateAttachmentFor(draftKey, file.id, { visualPages: event.target.value.split(',').map((value) => Number(value.trim())).filter((value) => Number.isInteger(value) && value > 0) })} className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--bg-subtle)] px-1.5 py-1 font-mono text-[11px] text-[var(--text)] outline-none disabled:opacity-50" /></label><button type="button" disabled={file.status === 'preparing'} onClick={() => void prepareOne(useComposerStore.getState().getDraft(draftKey).attachments.find((candidate) => candidate.id === file.id) ?? file)} className="mt-2 rounded border border-[var(--border)] px-2 py-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50">{t('attach.pdfPrepareAgain')}</button></div></details>}
                {file.status === 'preparing' && <><LoaderCircle size={12} className="animate-spin text-[var(--accent-2)]" /><button type="button" aria-label={t('attach.cancelPrepare', { name: file.name })} onClick={() => void cancelAttachment(file)} className="cursor-pointer rounded p-0.5 hover:bg-[var(--bg-hover)]"><Square size={10} /></button></>}
                {file.status === 'error' && <><span title={file.error} className="text-[var(--danger)]">{file.error || 'Error'}</span><button type="button" aria-label={t('attach.retry', { name: file.name })} onClick={() => void prepareOne(file)} className="cursor-pointer rounded p-0.5 hover:bg-[var(--bg-hover)]"><RefreshCw size={11} /></button></>}
                <button type="button" aria-label={t('attach.remove', { name: file.name })} onClick={() => removeAttachmentFor(draftKey, file.id)} className="cursor-pointer rounded p-0.5 hover:bg-[var(--bg-hover)]"><X size={11} /></button>
              </span>
            ))}
          </div>
        )}
        {playing && sessionId && <div className="mb-2 px-1"><AttachmentPlayer key={playing.id} sessionId={sessionId} attachment={playing} onClose={() => setPlayingId(null)} /></div>}
        {attachmentNotice && <div className="mb-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-2.5 py-2 text-[11px] text-[var(--danger)]">{attachmentNotice}</div>}
        {visionUnavailable && <div role="alert" className="mb-2 rounded-lg border border-[var(--warning)]/30 p-2 text-xs">{visionRoute?.reason}</div>}
        {menuOpen && menuBox && createPortal(
          <div
            ref={menuRef}
            data-testid="composer-suggestions"
            style={{ position: 'fixed', left: menuBox.left, width: menuBox.width, bottom: menuBox.bottom }}
            className="r-pop composer-suggestions z-50 max-h-80 overflow-auto rounded-[var(--r-lg)] p-1.5" data-state="open"
          >
            {slashMatches.length > 0 && (
              <SlashMenu commands={slashMatches} highlight={slashHighlight} onHighlight={setSlashHighlight} onPick={pickSlash} descriptions={SLASH_DESCRIPTION_KEYS} />
            )}
            {rinariOffer && (
              <button
                type="button"
                data-testid="composer-rinari"
                onClick={pickRinari}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              >
                <Sparkles size={13} className="text-[var(--accent-2)]" aria-hidden="true" />
                <span className="font-semibold text-[var(--text)]">Rinari</span>
                <span className="truncate text-[var(--text-subtle)]">{t('composer.rinari.hint')}</span>
              </button>
            )}
            {fileMatches.map((file) => (
              <button key={file.path} type="button" onClick={() => chooseWorkspaceFile(file)} className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                <FileText size={13} /><span className="truncate">{file.relative_path}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
        <textarea
          ref={textareaRef}
          value={text}
          rows={placement === 'centered' ? 2 : 1}
          aria-label={t('composer.message')}
          placeholder={canSteer
            ? (assistantName ? t('composer.placeholderSteerNamed', { name: assistantName }) : t('composer.placeholderSteer'))
            : isStreaming
              ? (assistantName ? t('composer.placeholderStreamingNamed', { name: assistantName }) : t('composer.placeholderStreaming'))
              : t('composer.placeholder')}
          onChange={(e) => {
            setText(e.target.value)
          }}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (slashMatches.length > 0 && !e.nativeEvent.isComposing) {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSlashHighlight((index) => (index + 1) % slashMatches.length); return }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSlashHighlight((index) => (index - 1 + slashMatches.length) % slashMatches.length); return }
              if (e.key === 'Tab') { e.preventDefault(); completeSlash(slashMatches[slashHighlight] ?? slashMatches[0]); return }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); pickSlash(slashMatches[slashHighlight] ?? slashMatches[0]); return }
              if (e.key === 'Escape') { e.preventDefault(); setText(''); return }
            }
            if (e.key === 'Escape' && isStreaming && !e.nativeEvent.isComposing && !e.defaultPrevented && !escapeWantedAbove(e.currentTarget)) {
              // Escape detiene el turno (auditoría 2026-11 D4). Con texto
              // escrito, hace falta un segundo Escape seguido: el borrador se
              // queda donde está.
              e.preventDefault()
              const now = Date.now()
              if (!text.trim() || now - escapeArmedAt.current < ESCAPE_AGAIN_MS) {
                escapeArmedAt.current = 0
                onStop()
              } else {
                escapeArmedAt.current = now
                toast(t('composer.escapeAgain'), { id: 'composer-escape-again', duration: ESCAPE_AGAIN_MS })
              }
              return
            }
            const sendWithEnter = useUIStore.getState().enterToSend
            const mod = e.ctrlKey || e.metaKey
            if (rinariOffer && e.key === 'Tab' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              pickRinari()
              return
            }
            if (canSteer && onQueue && e.key === 'Tab' && !e.shiftKey && (text.trim() || quotes.length > 0) && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void handleSteer(true)
              return
            }
            if (
              e.key === 'Enter' &&
              !e.nativeEvent.isComposing &&
              (sendWithEnter ? !e.shiftKey || (canSteer && mod) : mod)
            ) {
              e.preventDefault()
              // Mientras trabaja, Ctrl+Enter es «Enviar ahora» (#31); con «Enter
              // envía» apagado, Ctrl+Mayús+Enter.
              const now = canSteer && mod && (sendWithEnter || e.shiftKey)
              void (canSteer ? handleSteer(false, now) : handleSend())
            }
          }}
          className="composer-textarea block max-h-[240px] min-h-13 w-full resize-none border-0 bg-transparent text-[15px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-subtle)] focus:outline-none focus-visible:outline-none"
        />
        <div className="composer-toolbar">
          <div className="composer-tools">
          <DictationButton textareaRef={textareaRef} engine={engine} disabled={isSubmitting} onText={insertDictation} />
          <CallButton sessionId={sessionId} />
          <Popover open={attachmentOpen} onOpenChange={setAttachmentOpen}>
            <PopoverTrigger asChild>
              <button type="button" disabled={isStreaming} aria-label={t('attach.attachFiles')} title={t('attach.addToMessage')} className="composer-chip composer-chip-icon">
                <Plus size={16} />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-60 p-1.5">
              <p className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-[var(--text-subtle)] uppercase">{t('attach.addToMessage')}</p>
              <button type="button" onClick={() => { setAttachmentOpen(false); void chooseFiles() }} className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]">
                <FileText size={15} className="mt-0.5 shrink-0 text-[var(--text-muted)]" />
                <span><span className="block text-[13px] text-[var(--text)]">{t('attach.fromComputer')}</span><span className="block text-[11px] text-[var(--text-subtle)]">{t('attach.fromComputerHint')}</span></span>
              </button>
              <button type="button" onClick={beginWorkspaceAttachment} className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]">
                <Search size={15} className="mt-0.5 shrink-0 text-[var(--text-muted)]" />
                <span><span className="block text-[13px] text-[var(--text)]">{t('attach.fromProject')}</span><span className="block text-[11px] text-[var(--text-subtle)]">{t('attach.fromProjectHint')}</span></span>
              </button>
            </PopoverContent>
          </Popover>
          <Popover open={permissionOpen} onOpenChange={setPermissionOpen}>
            <PopoverTrigger asChild>
              <button type="button" disabled={isStreaming} title={t('perm.title')} className="composer-chip">
                <Shield size={13} style={{ color: permissionColors[sessionMode === 'plan' || sessionMode === 'review' ? permissionProfile : effectivePermissionProfile] }} />
                <span className="composer-chip-label">{sessionMode === 'plan' || sessionMode === 'review' ? (permissionProfile === 'full-access' ? t('perm.readFull') : permissionProfile === 'workspace' ? t('perm.readWorkspace') : t('perm.readOnly')) : effectivePermissionProfile === 'read-only' ? t('perm.readOnly') : effectivePermissionProfile === 'full-access' ? t('perm.fullAccess') : t('perm.workspace')}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-1.5">
              {currentMode !== 'build' && <p className="px-2.5 py-2 text-[11px] text-[var(--text-subtle)]">{t('perm.readModesNote')}</p>}
              {([
                ['read-only', t('perm.readOnly'), t('perm.readOnlyHint')],
                ['workspace', t('perm.workspace'), t('perm.workspaceHint')],
                ['full-access', t('perm.fullAccess'), t('perm.fullAccessHint')],
              ] as const).map(([value, label, description]) => (
                <button key={value} type="button" disabled={isStreaming || (value === 'full-access' && !permissionProfilesV2)} title={value === 'full-access' && !permissionProfilesV2 ? t('perm.fullAccessNeedsUpdate') : undefined} onClick={() => {
                  setPermissionOpen(false)
                  if (value === 'full-access' && permissionProfile !== 'full-access') {
                    setFullAccessHost(textareaRef.current?.closest<HTMLElement>('section[data-pane-id]') ?? null)
                    setConfirmFullAccess(true)
                  } else onPermissionChange(value)
                }} className="flex w-full cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
                  <span className="min-w-0 flex-1"><span className="block text-[13px]" style={{ color: permissionColors[value] }}>{label}</span><span className="block text-[11px] text-[var(--text-subtle)]">{sessionMode === 'plan' || sessionMode === 'review' ? t('perm.readModesHint') : description}</span></span>
                  {permissionProfile === value && <Check size={14} className="mt-0.5" style={{ color: permissionColors[value] }} />}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          <FullAccessDialog
            open={confirmFullAccess}
            container={fullAccessHost}
            onCancel={() => setConfirmFullAccess(false)}
            onConfirm={() => { setConfirmFullAccess(false); onPermissionChange('full-access') }}
          />
          </div>
          <div
            ref={modesGroupRef}
            role="group"
            aria-label={t('mode.change')}
            className="composer-modes relative inline-flex items-center rounded-full border p-0.5"
          >
            <span
              aria-hidden="true"
              data-testid="mode-pill"
              ref={pillRef}
              className="composer-mode-pill absolute top-0.5 bottom-0.5 left-0 rounded-full"
              style={{
                transition:
                  pillArmed
                    ? 'transform var(--dur-base) var(--ease-out), width var(--dur-base) var(--ease-out)'
                    : 'none',
              }}
            />
            {MODES.map((mode) => {
              const selected = currentMode === mode
              return (
                <button
                  key={mode}
                  type="button"
                  ref={(element) => {
                    if (element) modeButtonRefs.current.set(mode, element)
                    else modeButtonRefs.current.delete(mode)
                  }}
                  disabled={sessionMode === null || isStreaming}
                  onClick={() => {
                    userModeRef.current = mode
                    onModeChange(mode)
                  }}
                  aria-pressed={selected}
                  title={t(`mode.${mode}` as 'mode.plan')}
                  className={`relative rounded-full px-2.5 py-1 font-mono text-[10px] tracking-wide transition-colors disabled:opacity-40 ${
                    selected ? 'font-bold text-white' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <span className="relative">{t(`mode.${mode}` as 'mode.plan')}</span>
                </button>
              )
            })}
          </div>
          <div className="composer-model-controls">
          <ContextRing sessionId={sessionId} modelId={activeModel?.id ?? null} providerAlias={activeModel?.provider ?? models.find(model => model.alias === activeAlias)?.provider ?? null} />
          <ModelPicker
            models={models}
            providers={providers}
            activeAlias={activeAlias}
            activeModel={activeModel}
            onUseModel={onUseModel}
            onDiscoverModels={onDiscoverModels}
            onRefreshModels={onRefreshModels}
            onOpenProviders={onOpenProviders}
            disabled={isStreaming}
            openSignal={modelSignal}
          />
          <EffortPicker
            value={reasoningEffort}
            capabilities={activeModel?.capabilities ?? models.find(model => model.alias === activeAlias)?.capabilities}
            disabled={isStreaming}
            onChange={onReasoningChange}
          />

          {canSteer && (text.trim() || quotes.length > 0) ? (
            <button
              type="button"
              onClick={() => void handleSteer(false)}
              disabled={isSubmitting}
              aria-label={t('composer.steer')}
              title={t('composer.steer')}
              className="composer-send"
            >
              <ArrowUp size={17} aria-hidden="true" />
            </button>
          ) : isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label={t('composer.stop')}
              title={t('composer.stop')}
              className="composer-send is-stop"
            >
              <Square size={13} aria-hidden="true" fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={!canSend || isSubmitting || visionUnavailable || attachments.some((item) => item.status === 'preparing' || item.status === 'error')}
              aria-label={t('composer.send')}
              title={t('composer.send')}
              className="composer-send"
            >
              <ArrowUp size={17} aria-hidden="true" />
            </button>
          )}
          </div>
        </div>
      </div>
      <p className="mt-1.5 px-1 text-center text-[11px] text-[var(--text-subtle)]">
        {canSteer ? t(onQueue ? 'composer.steerHint' : 'composer.steerHintNow') : t('composer.hint')}
      </p>
      <ImageViewer {...viewer.props} />
      {previewAttachment && (
        <AttachmentPreview name={previewAttachment.name} open onOpenChange={(open) => { if (!open) setPreviewAttachment(null) }}>
          {previewLoading && <div className="flex items-center justify-center gap-2 py-10 text-sm text-[var(--text-muted)]"><LoaderCircle size={16} className="animate-spin" /> {t('attach.previewLoading')}</div>}
          {previewAttachment.coverage && <p className="mb-3 text-xs text-[var(--text-muted)]">{t('attach.coverage.pages', { read: previewAttachment.coverage.prepared_pages, total: previewAttachment.coverage.total_pages })} · {coverageDetail(previewAttachment.coverage, t)}</p>}
          {!previewLoading && previewAttachment.ocr && previewAttachment.kind === 'image' && previewAttachment.derivedUri && <RecognizedPreview attachment={previewAttachment} previewUrl={previewUrl} />}
          {!previewLoading && previewUrl && previewAttachment.kind === 'image' && !(previewAttachment.ocr && previewAttachment.derivedUri) && <img src={previewUrl} alt={previewAttachment.name} className="mx-auto max-h-[65vh] max-w-full rounded-lg object-contain" />}
          {!previewLoading && previewText !== undefined && <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--text-muted)]">{previewText}</pre>}
          {!previewLoading && !previewUrl && previewText === undefined && !(previewAttachment.ocr && previewAttachment.derivedUri) && <p className="py-10 text-center text-sm text-[var(--text-muted)]">{t('attach.previewUnavailable')}</p>}
        </AttachmentPreview>
      )}
    </div>
  )
}

/** Memoized: the chat around it re-renders on every streamed delta. */
export default memo(Composer)
