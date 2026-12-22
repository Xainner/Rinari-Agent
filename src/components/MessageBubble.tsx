import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { BellRing, Check, Copy, FileText, GitFork, Film, Flag, Hammer, Music, PencilLine, Image as ImageIcon, LoaderCircle, MessageSquareShare, CalendarClock, Play, Sparkles, SquareSlash, ClipboardList, ChevronRight } from 'lucide-react'
import type { ChatMessage } from '../types'
import { useI18n } from '../i18n'
import type { I18nKey } from '../i18n/es'
import { copyText } from '../lib/clipboard'
import { engineApi } from '../services/engine'
import { AttachmentPreview } from './AttachmentPreview'
import { AttachmentPlayer, isPlayableAttachment } from './AttachmentMedia'
import { useFileWorkspace } from '../features/files/FileWorkspace'
import { ReadingBadges, RecognizedPreview, coverageDetail } from './AttachmentReading'
import Markdown from './Markdown'
import ImageViewer, { useImageViewer } from './image-viewer/ImageViewer'
import { attachmentViewerImages, isImageAttachment } from './image-viewer/attachmentImages'
import { RinariAvatar } from '../features/rinari/RinariAvatar'
import { useOptionalEngineCommands, useOptionalEngineData } from '../features/engine/EngineContext'
import { useChildrenStore } from '../features/children/childrenStore'
import { scheduleTaskName } from '../features/schedules/scheduleModel'
import { SpokenText } from '../features/presence/SpokenText'
import { QuotedText } from '../features/quote/QuotedText'

/** An audio or a video the owner sent (#57): a chip that opens its player in the bubble. */
function PlayableAttachment({ attachment }: { attachment: NonNullable<ChatMessage['attachments']>[number] }) {
  const { t } = useI18n()
  const sessionId = useFileWorkspace()?.sessionId
  const [open, setOpen] = useState(false)
  if (open && sessionId) return <div className="w-full min-w-[16rem]"><AttachmentPlayer sessionId={sessionId} attachment={attachment} onClose={() => setOpen(false)} /></div>
  const label = t('attach.play', { name: attachment.name })
  return (
    <button type="button" disabled={!sessionId || !attachment.uri} onClick={() => setOpen(true)} className="attach-chip-play is-history" aria-label={label} title={label}>
      <span className="attach-chip-play-icon" aria-hidden="true"><Play size={10} /></span>
      {attachment.kind === 'audio' ? <Music size={13} aria-hidden="true" /> : <Film size={13} aria-hidden="true" />}
      <span className="truncate">{attachment.name}</span>
    </button>
  )
}

/** Los adjuntos del mensaje: las imágenes se recorren juntas en el visor grande (#77). */
function MessageAttachments({ attachments }: { attachments: NonNullable<ChatMessage['attachments']> }) {
  const files = useFileWorkspace()
  const viewer = useImageViewer()
  const images = useMemo(() => attachmentViewerImages(attachments, files), [attachments, files])
  return <>
    {attachments.map((attachment) => isPlayableAttachment(attachment)
      ? <PlayableAttachment key={attachment.id} attachment={attachment} />
      : <PreviewAttachment key={attachment.id} attachment={attachment} onView={isImageAttachment(attachment) ? (from) => viewer.show(images, Math.max(0, images.findIndex((image) => image.key === attachment.id)), from) : undefined} />)}
    <ImageViewer {...viewer.props} />
  </>
}

function PreviewAttachment({ attachment, onView }: { attachment: NonNullable<ChatMessage['attachments']>[number]; onView?: (from: HTMLElement) => void }) {
  const { t } = useI18n()
  const [previewUrl, setPreviewUrl] = useState(attachment.previewUrl)
  const [previewText, setPreviewText] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (previewUrl || attachment.kind !== 'image' || !attachment.uri) return
    let cancelled = false
    setLoading(true)
    void engineApi.attachmentPreview(attachment.uri, 512 * 1024).then((result) => {
      if (cancelled) return
      if (typeof result.data_url === 'string') setPreviewUrl(result.data_url)
      else if (typeof result.base64 === 'string' && typeof result.mime_type === 'string') setPreviewUrl(`data:${result.mime_type};base64,${result.base64}`)
    }).catch(() => undefined).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [attachment.kind, attachment.uri, previewUrl])

  // Una imagen leída con OCR deja ver el original y el texto reconocido.
  const recognized = Boolean(attachment.ocr && attachment.kind === 'image' && attachment.derivedUri)

  async function showPreview() {
    setOpen(true)
    if (recognized || previewUrl || previewText !== undefined || !attachment.uri) return
    setLoading(true)
    try {
      const result = await engineApi.attachmentPreview(attachment.derivedUri || attachment.uri, 512 * 1024)
      if (typeof result.text === 'string') setPreviewText(result.text)
      if (typeof result.data_url === 'string') setPreviewUrl(result.data_url)
      else if (typeof result.base64 === 'string' && typeof result.mime_type === 'string') setPreviewUrl(`data:${result.mime_type};base64,${result.base64}`)
    } catch {
      setPreviewText(t('attach.previewFailed'))
    } finally {
      setLoading(false)
    }
  }

  return <>
    <button type="button" onClick={(event) => (onView ? onView(event.currentTarget) : void showPreview())} className="inline-flex max-w-56 items-center gap-1.5 rounded-lg border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]" title={t('attach.openPreview')}>
      {previewUrl ? <img src={previewUrl} alt={attachment.name} className="size-8 rounded object-cover" /> : attachment.kind === 'image' ? <ImageIcon size={13} /> : <FileText size={13} />}
      <span className="truncate">{attachment.name}</span>
      <ReadingBadges attachment={attachment} />
      {loading && <LoaderCircle size={11} className="animate-spin" />}
    </button>
    <AttachmentPreview name={attachment.name} open={open} onOpenChange={setOpen}>
      {attachment.coverage && <p className="mb-3 text-xs text-[var(--text-muted)]">{t('attach.coverage.pages', { read: attachment.coverage.prepared_pages, total: attachment.coverage.total_pages })} · {coverageDetail(attachment.coverage, t)}</p>}
      {recognized ? <RecognizedPreview attachment={attachment} previewUrl={previewUrl} /> : <>
      {loading && <div className="flex justify-center py-8"><LoaderCircle size={16} className="animate-spin" /></div>}
      {!loading && previewUrl && <img src={previewUrl} alt={attachment.name} className="mx-auto max-h-[65vh] max-w-full rounded-lg object-contain" />}
      {!loading && previewText !== undefined && <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--text-muted)]">{previewText}</pre>}
      {!loading && !previewUrl && previewText === undefined && <p className="py-8 text-center text-sm text-[var(--text-muted)]">{t('attach.previewUnavailable')}</p>}
      </>}
    </AttachmentPreview>
  </>
}

/**
 * Burbuja de mensaje: usuario alineado a la derecha, Rinari con Markdown.
 * Edición/regeneración/export llegan con historial de sesión (Fase 4).
 */
interface MessageBubbleProps {
  message: ChatMessage
  /** Lo que copia «Copiar respuesta» si no es el texto tal cual (la respuesta con lo que queda). */
  copyContent?: string
  /** «Bifurcar»: sigue en una copia de la conversación hasta esta respuesta (0.4.6). */
  onFork?: () => void
  /** En la escena de Presencia, una respuesta corta se dice como subtítulo. */
  spoken?: { animate: boolean }
}

function MessageBubble({ message, copyContent, onFork, spoken }: MessageBubbleProps) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [forking, setForking] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!message.pending) return
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [message.pending])

  if (message.role === 'user' && message.origin?.kind === 'peer') {
    return <PeerBubble message={message} />
  }

  // Rinari Agency: what the Engine hands a post or an agent (an @mention from
  // the office, an errand, a team's delivery) is not something the owner wrote.
  if (message.role === 'user' && AGENCY_ORIGINS.has(String(message.origin?.kind ?? ''))) {
    return <AgencyBubble message={message} />
  }

  // Implementar o ajustar un plan tampoco es algo que el dueño escribió (#55).
  if (message.role === 'user' && (message.origin?.source === 'plan_implement' || message.origin?.source === 'plan_adjust')) {
    return <PlanSeparator kind={message.origin.source === 'plan_adjust' ? 'adjust' : 'implement'} title={message.origin.plan_title ?? null} comment={message.origin.comment ?? null} />
  }

  // A child session's brief, from the conversation that opened it (plan-sesiones-hijas 5.5),
  // and what the mother wrote later, also into a running turn (`parent`).
  if (message.role === 'user' && (message.origin?.source === 'child_brief' || message.origin?.source === 'parent_message' || message.origin?.source === 'parent')) {
    return <BriefBubble message={message} />
  }
  // The mother's report turn: which children reported back.
  if (message.role === 'user' && message.origin?.source === 'child_report') {
    const origin = message.origin as { children?: unknown; reports?: unknown }
    return <ChildReportSeparator names={message.content} childIds={origin.children} reports={origin.reports} />
  }
  // Presencia's hands (plan 0.4.6 §9.2): what she wrote in this chat on the
  // owner's behalf, and in her conversation the reports of the chats she watched.
  if (message.role === 'user' && message.origin?.source === 'presence') {
    const origin = message.origin as { presence_session_id?: unknown }
    return <PresenceMessageLine presenceId={typeof origin.presence_session_id === 'string' ? origin.presence_session_id : null} text={message.content} />
  }
  if (message.role === 'user' && message.origin?.source === 'chat_report') {
    const origin = message.origin as { chats?: unknown; reports?: unknown }
    return <ChatReportLines chats={origin.chats} reports={origin.reports} />
  }

  // Errands between environments (Entornos, E6a): what another of the owner's
  // environments asked this conversation to do, and the reports of the errands
  // this conversation sent. Neither is something the owner wrote here.
  if (message.role === 'user' && message.origin?.kind === 'environment') {
    return <ErrandBubble message={message} />
  }
  if (message.role === 'user' && message.origin?.source === 'errand_report') {
    return <ErrandReportLines errands={message.origin.errands} reports={message.origin.reports} environments={message.origin.environments} files={message.origin.report_files} />
  }

  // Una corrida de una tarea programada tampoco: una línea con su nombre y la
  // instrucción plegada, no una burbuja del dueño por cada corrida (22-oct).
  if (message.role === 'user' && message.origin?.kind === 'schedule') {
    return <ScheduledRun message={message} />
  }

  // Work that finished after its turn woke the conversation (Ideas-2): not the
  // owner's words either, a separator that says what ended.
  const woke = message.role === 'user' ? wakeKey(message.origin) : null
  if (woke) {
    return <WakeSeparator labelKey={woke} name={message.origin?.source_label ?? ''} />
  }

  // A turn the goal started is not something the owner wrote: a separator.
  if (message.role === 'user' && message.origin?.source === 'goal') {
    return <GoalSeparator iteration={message.origin.iteration ?? null} />
  }

  if (message.role === 'user') {
    // Solo el mensaje recién enviado entra con la transición de envío; el
    // historial (scroll, recarga) aparece en su sitio.
    const fresh = typeof message.createdAt === 'number' && Date.now() - message.createdAt < 1500
    const quoted = message.origin?.kind === 'user' ? message.origin.quoted_source : null
    const command = message.origin?.kind === 'user' && typeof message.origin.command === 'string' ? message.origin.command : null
    const text = command ? withoutCommand(message.content, command) : message.content
    const quotedSession = quoted && typeof quoted.session_id === 'string' ? quoted.session_id : null
    const via = viaLabel(message.origin?.via, t)
    return (
      <div data-testid="user-message-row" className="group/user flex w-full min-w-0 flex-col items-end gap-1">
        {quotedSession && <ForwardedBadge sessionId={quotedSession} />}
        {via && <span className="user-via" data-testid="user-message-via">{t('message.via', { where: via })}</span>}
        <div className="flex w-full min-w-0 items-center justify-end gap-2">
        <div data-testid="user-message-bubble" data-quotable="" className={`user-bubble w-fit min-w-0 max-w-[85%] px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-[var(--text)]${fresh ? ' is-fresh' : ''}`}>
          {message.attachments && message.attachments.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5">
            <MessageAttachments attachments={message.attachments} />
          </div>}
          {command && <><CommandChip name={command} kind={message.origin?.command_kind ?? 'command'} />{text && <br />}</>}
          <QuotedText text={text} />
        </div>
        </div>
      </div>
    )
  }

  if (message.pending) {
    return (
      <div role="status" aria-live="polite" className="rinari-working min-h-10">
        <RinariAvatar state="thinking" size={38} />
        <div className="flex flex-col">
          <span className="activity-text-shimmer">{t('reasoning.thinking')}</span>
          <span className="mt-1 text-[10.5px] leading-none tabular-nums text-[var(--text-subtle)]">
            {t('reasoning.time', { s: elapsed })}
          </span>
        </div>
      </div>
    )
  }

  async function copy() {
    if (await copyText(copyContent ?? message.content)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    }
  }

  return (
    <div className="group relative">
      {/* What can be quoted from the selection bar: the text, not the buttons below it. */}
      <div data-quotable="">
        {spoken ? <SpokenText text={message.content} animate={spoken.animate} /> : <Markdown>{message.content || '…'}</Markdown>}
      </div>
      <button
        type="button"
        onClick={copy}
        aria-label={t('bubble.copy')}
        title={t('bubble.copy')}
        className="mt-1 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-[var(--text-subtle)] opacity-0 transition-[opacity,background-color,color] duration-[var(--dur-fast)] group-hover:opacity-100 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:opacity-100"
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied ? t('markdown.copied') : t('bubble.copy')}
      </button>
      {onFork && (
        <button
          type="button"
          data-testid="answer-fork"
          disabled={forking}
          onClick={() => {
            setForking(true)
            Promise.resolve(onFork()).finally(() => setForking(false))
          }}
          aria-label={t('bubble.fork')}
          title={t('bubble.forkHint')}
          className="mt-1 ml-1 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-[var(--text-subtle)] opacity-0 transition-[opacity,background-color,color] duration-[var(--dur-fast)] group-hover:opacity-100 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:opacity-100 disabled:opacity-50"
        >
          <GitFork size={13} aria-hidden="true" />
          {t('bubble.fork')}
        </button>
      )}
    </div>
  )
}

/**
 * De qué ventana vino un mensaje que no se escribió aquí (plan «Entornos»,
 * sección 9): «desde Telegram». Un mensaje de esta app no lo dice.
 */
function viaLabel(via: { window?: string; label?: string } | null | undefined, t: ReturnType<typeof useI18n>['t']): string | null {
  if (!via?.window || via.window === 'desktop') return null
  if (via.label) return via.label
  const key = `message.viaWindow.${via.window}` as I18nKey
  return VIA_WINDOWS.has(via.window) ? t(key) : via.window
}

const VIA_WINDOWS = new Set(['mobile', 'web', 'telegram', 'whatsapp', 'discord'])

/**
 * Mensaje recibido del agente de otro panel (historial: la mensajería entre
 * paneles se retiró en 0.4.0). Va a la izquierda, con marco propio y
 * atribución, para distinguirlo de un prompt del usuario.
 */
function PeerBubble({ message }: { message: ChatMessage }) {
  const { t } = useI18n()
  const origin = message.origin!
  const sourceId = origin.source_session_id ?? null
  const label = origin.source_label || sourceId || t('board.peers.unknown')
  return (
    <div className="flex w-full min-w-0 justify-start" data-testid="peer-bubble">
      <div className="w-fit min-w-0 max-w-[85%] [overflow-wrap:anywhere] rounded-2xl rounded-bl-md border border-[var(--accent-2)]/40 bg-[var(--accent-2)]/10 px-4 py-2.5 text-[15px] leading-relaxed text-[var(--text)]">
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-2)]">
          <MessageSquareShare size={13} aria-hidden="true" />
          <span className="truncate">{t('board.peers.incoming', { label })}</span>
          {typeof origin.hop === 'number' && origin.hop > 1 && (
            <span className="rounded-full bg-[var(--accent-2)]/15 px-1.5 py-0.5 font-mono text-[10px] normal-case" title={t('board.peers.hopHint')}>
              {t('board.peers.hop', { n: origin.hop })}
            </span>
          )}
        </div>
        <div className="whitespace-pre-wrap">{message.content}</div>
        <p className="mt-1.5 text-[10px] text-[var(--text-subtle)]">{t('board.peers.untrusted')}</p>
      </div>
    </div>
  )
}

const AGENCY_ORIGINS = new Set(['agency_office', 'agency_errand', 'agency_delivery'])

/**
 * Lo que la Agency le pasa a un agente: una mención en la oficina, un recado
 * o la entrega de otro equipo. Va a la izquierda, con su procedencia y sin
 * las acciones del dueño (exportar, abrir un hijo): el dueño no lo escribió.
 */
function AgencyBubble({ message }: { message: ChatMessage }) {
  const { t } = useI18n()
  const origin = message.origin ?? { kind: 'user' }
  const from = origin.from_label || null
  const key: I18nKey = origin.kind === 'agency_errand'
    ? (from ? 'agency.bubble.errandFrom' : 'agency.bubble.errand')
    : origin.kind === 'agency_delivery'
      ? (from ? 'agency.bubble.deliveryFrom' : 'agency.bubble.delivery')
      : (from ? 'agency.bubble.officeFrom' : 'agency.bubble.office')
  return (
    <div className="flex w-full min-w-0 justify-start" data-testid="agency-bubble" data-origin={origin.kind}>
      <div className="agency-bubble">
        <div className="agency-bubble-head">
          <ClipboardList size={13} aria-hidden="true" />
          <span className="truncate">{t(key, { name: from ?? '' })}</span>
        </div>
        <details className="agency-bubble-body">
          <summary>{t('agency.bubble.show')}</summary>
          <div className="whitespace-pre-wrap">{message.content}</div>
        </details>
      </div>
    </div>
  )
}

/** El usuario reenvió a mano un texto de otro panel: se marca la cita, sin techo. */
/** El prompt lo envió una tarea programada, no el usuario en ese momento. */
/**
 * El comando o la skill con que empezó el mensaje, como etiqueta en vez del
 * «/nombre» crudo. El texto que escribiste después queda debajo.
 */
function CommandChip({ name, kind }: { name: string; kind: string }) {
  const { t } = useI18n()
  const skill = kind === 'skill'
  const Icon = skill ? Sparkles : SquareSlash
  return (
    <span
      data-testid="command-chip"
      title={t(skill ? 'message.skillUsed' : 'message.commandUsed', { name })}
      className="mb-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--accent)]/35 bg-[var(--accent)]/15 px-2.5 py-0.5 text-xs font-medium text-[var(--accent-2)]"
    >
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{name}</span>
      <span className="sr-only">{t(skill ? 'message.skillUsed' : 'message.commandUsed', { name })}</span>
    </span>
  )
}

/** Quita el «/nombre» del principio: la etiqueta ya lo dice. */
export function withoutCommand(content: string, name: string): string {
  const prefix = `/${name}`
  if (!content.startsWith(prefix)) return content
  const rest = content.slice(prefix.length)
  return rest === '' || /^\s/.test(rest) ? rest.trimStart() : content
}

/** El mensaje lo mandó una tarea; con su nombre si corre en su conversación («Repetir aquí»). */
function ScheduledRun({ message }: { message: ChatMessage }) {
  const { t } = useI18n()
  const name = scheduleTaskName(message.origin)
  return (
    <details data-testid="scheduled-run" className="scheduled-run">
      <summary className="goal-separator">
        <span><CalendarClock size={11} aria-hidden="true" />{name ? t('schedules.fromTaskNamed', { name }) : t('schedules.fromTask')}</span>
      </summary>
      <div className="scheduled-run-prompt">{message.content}</div>
    </details>
  )
}

function ForwardedBadge({ sessionId }: { sessionId: string }) {
  const { t } = useI18n()
  const label = sessionId
  return (
    <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-subtle)]">
      <MessageSquareShare size={11} aria-hidden="true" />
      {t('board.peers.forwardedFrom', { label })}
    </span>
  )
}

function PlanSeparator({ kind, title, comment }: { kind: 'implement' | 'adjust'; title: string | null; comment: string | null }) {
  const { t } = useI18n()
  const text = kind === 'adjust'
    ? (comment ? t('plan.separator.adjust', { comment }) : t('plan.separator.adjustPlain'))
    : (title ? t('plan.separator.implement', { title }) : t('plan.separator.implementPlain'))
  return (
    <div data-testid="plan-separator" data-kind={kind} className="goal-separator plan-separator" role="separator">
      <span title={text}>{kind === 'adjust' ? <PencilLine size={11} aria-hidden="true" /> : <Hammer size={11} aria-hidden="true" />}<span className="plan-separator-text">{text}</span></span>
    </div>
  )
}

function useSessionTitle(sessionId: string | null): string | null {
  const data = useOptionalEngineData()
  return sessionId ? data?.sessionsById[sessionId]?.title ?? null : null
}

/** What the mother sent the child (its brief or a later message), folded like Claude Code's «Mensaje recibido de …». */
function BriefBubble({ message }: { message: ChatMessage }) {
  const motherId = (message.origin as { parent_session_id?: string } | undefined)?.parent_session_id ?? null
  if (message.origin?.source !== 'child_brief') return <MotherMessageLine motherId={motherId} text={message.content} />
  return (
    <div data-testid="child-brief" className="child-report-lines">
      <ReceivedLine label="children.briefFrom" sessionId={motherId} fallback="children.fromMotherPlain" text={message.content} />
    </div>
  )
}

/** «Mensaje recibido de <madre> ›»: a later message from the mother, also one read mid-turn. */
export function MotherMessageLine({ motherId, text }: { motherId: string | null; text: string }) {
  return (
    <div data-testid="mother-message" className="child-report-lines">
      <ReceivedLine label="children.messageFrom" sessionId={motherId} fallback="children.fromMotherPlain" text={text} />
    </div>
  )
}

/**
 * The children that reported back, one quiet line each, like Claude Code's
 * «Mensaje recibido de …»: the title opens the child, the chevron unfolds
 * what it said.
 */
export function ChildReportSeparator({ names, childIds, reports }: { names: string; childIds: unknown; reports?: unknown }) {
  const { t } = useI18n()
  const ids = Array.isArray(childIds) ? childIds.filter((id): id is string => typeof id === 'string') : []
  if (ids.length === 0) {
    return (
      <div data-testid="child-report-separator" className="goal-separator" role="separator">
        <span><ClipboardList size={11} aria-hidden="true" />{t('children.reportSeparator', { names })}</span>
      </div>
    )
  }
  return (
    <div data-testid="child-report-separator" className="child-report-lines">
      {ids.map((id) => <ChildReportLine key={id} childId={id} said={reportOf(reports, id)} />)}
    </div>
  )
}

/** Lo que dijo esa hija en ese informe (#100); los viejos no lo guardan. */
function reportOf(reports: unknown, id: string): string | undefined {
  if (!reports || typeof reports !== 'object') return undefined
  const text = (reports as Record<string, unknown>)[id]
  return typeof text === 'string' && text ? text : undefined
}

function ChildReportLine({ childId, said }: { childId: string; said?: string }) {
  const child = useChildrenStore((state) => {
    for (const list of Object.values(state.byParent)) {
      const found = list.find((item) => item.child_session_id === childId)
      if (found) return found
    }
    return undefined
  })
  return <ReceivedLine label="children.reportFrom" sessionId={childId} fallbackTitle={child?.title} fallback="children.untitled" text={said ?? (child?.report?.text || child?.report?.summary || '')} />
}

/** «Mensaje recibido de Rinari ›»: Presencia wrote it here (plan 0.4.6 §9.2); the name opens her conversation. */
export function PresenceMessageLine({ presenceId, text }: { presenceId: string | null; text: string }) {
  return (
    <div data-testid="presence-message" className="child-report-lines">
      <ReceivedLine label="children.messageFrom" sessionId={presenceId} fallback="presence.sidebar" text={text} />
    </div>
  )
}

/**
 * The chats Presencia watched that finished, one quiet line each: «Informe
 * recibido de <chat> ›». The title opens the chat, the chevron what it said.
 */
export function ChatReportLines({ chats, reports }: { chats: unknown; reports?: unknown }) {
  const ids = Array.isArray(chats) ? chats.filter((id): id is string => typeof id === 'string') : []
  return (
    <div data-testid="chat-report" className="child-report-lines">
      {ids.map((id) => <ReceivedLine key={id} label="children.reportFrom" sessionId={id} fallback="children.untitled" text={reportOf(reports, id) ?? ''} />)}
    </div>
  )
}

/**
 * An errand another environment sent here: «Encargo de <environment> ›», the
 * chevron unfolds what it asked and, when it came with them, the owner's words.
 */
function ErrandBubble({ message }: { message: ChatMessage }) {
  const { t } = useI18n()
  const origin = message.origin as { environment?: { name?: unknown } | null; request?: unknown; owner_message?: unknown; direct?: { tool?: unknown } | null } | undefined
  const name = typeof origin?.environment?.name === 'string' ? origin.environment.name : ''
  // Rinari en un servidor usó una herramienta aquí (idea-presencia §7.2): se dice cuál.
  const tool = typeof origin?.direct?.tool === 'string' ? origin.direct.tool : null
  const request = tool ? t('errands.directUsed', { tool: tool.replace(/`/g, "'") }) : typeof origin?.request === 'string' && origin.request ? origin.request : message.content
  const owner = typeof origin?.owner_message === 'string' ? origin.owner_message.trim() : ''
  const text = owner ? `${request}\n\n> ${t('errands.ownerSaid')} ${owner.replace(/\n+/g, ' ')}` : request
  return (
    <div data-testid={tool ? 'direct-received' : 'errand-received'} className="child-report-lines">
      <ReceivedLine label={tool ? 'errands.directFrom' : 'errands.from'} sessionId={null} fallbackTitle={name} fallback="errands.otherEnvironment" text={text} />
    </div>
  )
}

/**
 * The errands this conversation sent that reported back, one quiet line each:
 * «Informe del encargo en <environment> ›», the chevron unfolds what it said.
 * The errand ran in another environment, so its conversation does not open here.
 */
export function ErrandReportLines({ errands, reports, environments, files }: { errands: unknown; reports?: unknown; environments?: unknown; files?: unknown }) {
  const { t } = useI18n()
  const ids = Array.isArray(errands) ? errands.filter((id): id is string => typeof id === 'string') : []
  const places = environments && typeof environments === 'object' ? environments as Record<string, unknown> : {}
  const changed = files && typeof files === 'object' ? files as Record<string, unknown> : {}
  // The files it changed there live in that environment: listed, not opened from here.
  const withFiles = (id: string): string => {
    const said = reportOf(reports, id) ?? ''
    const paths = Array.isArray(changed[id]) ? (changed[id] as unknown[]).filter((path): path is string => typeof path === 'string') : []
    if (paths.length === 0) return said
    const list = paths.map((path) => `- \`${path.replace(/`/g, "'")}\``).join('\n')
    return `${said}${said ? '\n\n' : ''}${t('errands.filesThere')}\n\n${list}`
  }
  return (
    <div data-testid="errand-report" className="child-report-lines">
      {ids.map((id) => (
        <ReceivedLine
          key={id}
          label="errands.reportFrom"
          sessionId={null}
          fallbackTitle={typeof places[id] === 'string' ? places[id] as string : undefined}
          fallback="errands.otherEnvironment"
          text={withFiles(id)}
        />
      ))}
    </div>
  )
}

/** «<label> <session> ›»: the title opens that conversation, the chevron unfolds the text. */
function ReceivedLine({ label, sessionId, fallbackTitle, fallback, text }: { label: I18nKey; sessionId: string | null; fallbackTitle?: string; fallback: I18nKey; text: string }) {
  const { t } = useI18n()
  const commands = useOptionalEngineCommands()
  const title = useSessionTitle(sessionId) || fallbackTitle || t(fallback)
  const [open, setOpen] = useState(false)
  // El texto se despliega y se repliega con movimiento: al plegar sigue un
  // instante montado mientras se cierra.
  const [closing, setClosing] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  const toggle = () => {
    window.clearTimeout(closeTimer.current)
    if (!open) {
      setClosing(false)
      setOpen(true)
      return
    }
    setOpen(false)
    setClosing(true)
    closeTimer.current = window.setTimeout(() => setClosing(false), 180)
  }
  return (
    <div className="child-report-line" data-open={open || undefined}>
      <p className="child-report-head">
        <span>{t(label)}</span>
        {sessionId
          ? <button type="button" className="child-report-title" onClick={() => void commands?.selectSession(sessionId)}>{title}</button>
          : <span className="child-report-title">{title}</span>}
        {text && (
          <button type="button" className="child-report-toggle" aria-expanded={open} aria-label={t(open ? 'children.reportHide' : 'children.reportShow')} title={t(open ? 'children.reportHide' : 'children.reportShow')} onClick={toggle}>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        )}
      </p>
      {(open || closing) && text && (
        <div className="child-report-fold" data-closing={closing || undefined} aria-hidden={closing || undefined}>
          <div><div className="child-report-body"><Markdown>{text}</Markdown></div></div>
        </div>
      )}
    </div>
  )
}

const WAKE_KEYS: Record<string, I18nKey> = {
  process_exit: 'wake.process',
  job_done: 'wake.jobDone',
  job_timeout: 'wake.jobTimeout',
  job_failed: 'wake.jobFailed',
}

// Engine 0.4.6: `outcome` tells what the watch waited for showing up from the
// job ending, and a job that says it failed from a status nobody could read.
const WAKE_OUTCOMES: Record<string, I18nKey> = {
  condition_met: 'wake.jobConditionMet',
  reported_failure: 'wake.jobReportedFailure',
}

function wakeKey(origin: ChatMessage['origin']): I18nKey | null {
  const key = origin?.source ? WAKE_KEYS[origin.source] : undefined
  return key ? WAKE_OUTCOMES[origin?.outcome ?? ''] ?? key : null
}

function WakeSeparator({ labelKey, name }: { labelKey: I18nKey; name: string }) {
  const { t } = useI18n()
  return (
    <div data-testid="wake-separator" className="goal-separator" role="separator">
      <span><BellRing size={11} aria-hidden="true" />{t(labelKey, { name })}</span>
    </div>
  )
}

function GoalSeparator({ iteration }: { iteration: number | null }) {
  const { t } = useI18n()
  return (
    <div data-testid="goal-separator" className="goal-separator" role="separator">
      <span><Flag size={11} aria-hidden="true" />{iteration === 1 ? t('goal.separatorStart') : iteration ? t('goal.separator', { n: iteration }) : t('goal.separatorPlain')}</span>
    </div>
  )
}

export default memo(MessageBubble)
