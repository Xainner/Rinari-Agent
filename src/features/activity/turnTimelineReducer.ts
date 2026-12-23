import type { ChatMessage, PendingApproval, TurnStopReason } from '../../types'
import { mergeTokenUsage, newestUsage, legacyTokenUsage } from './tokenUsage'
import type { EngineEventMsg, MessageOrigin, TimelineTurn, TurnChangedFile } from '../../services/engine'
import type { ApprovalTimelineItem, ModelChange, ModelLabel, SkillSimilar, TimelineItem, TimelineStatus, ToolTimelineItem, ToolPresentation, TurnTimeline, TurnTimelineState, PresentedFile, LeftItem } from './types'

// Releen la lista de sesiones. Todo final de turno cuenta (también fallido o
// cancelado), y `session.renamed` trae el título automático en cuanto el
// Engine lo guarda, a mitad de turno o en uno posterior.
export const TRIGGERS_SESSION_REFRESH = new Set([
  'turn.started',
  'turn.completed',
  'turn.stopped',
  'turn.failed',
  'turn.cancelled',
  'session.mode.changed',
  'session.model.changed',
  'session.renamed',
  // A child session was born or changed: the sidebar nests it.
  'session.child.updated',
  // La confianza de un proyecto cambió en el turno (#38): la barra lateral la muestra.
  'project.trust.changed',
])

export type TimelineAction =
  | { type: 'engine/event'; event: EngineEventMsg; now: number }
  | { type: 'message/sent'; sessionId: string; message: ChatMessage }
  | { type: 'turn/ack'; turnId: string; sessionId: string; now: number }
  | { type: 'turn/cancelling'; turnId: string }
  /** It could not be asked to stop: it goes on, and so does what it was waiting for. */
  | { type: 'turn/uncancelled'; turnId: string }
  | { type: 'steer/sent'; sessionId: string; turnId: string; steerId: string; content: string; now: number; interrupted?: boolean }
  | { type: 'busy/set'; sessionId: string; busy: boolean }
  | { type: 'history/loaded'; sessionId: string; messages: ChatMessage[] }
  /** «Cargar anteriores» (#70): una página más vieja delante de lo cargado. */
  | { type: 'history/prepended'; sessionId: string; messages: ChatMessage[] }
  | { type: 'timeline/loaded'; sessionId: string; turns: TimelineTurn[] }
  | { type: 'snapshot/restored'; snapshot: unknown; now: number }
  /** Aprobaciones que ya esperaban al conectar (`approval.list`): cuentan como «te espera». */
  | { type: 'approvals/restored'; approvals: unknown[] }
  /** Requests that list no longer has: nobody waits for their answer any more. */
  | { type: 'approvals/gone'; approvalIds: readonly string[] }
  | { type: 'approval/resolving'; approvalId: string }
  | { type: 'approval/pending'; approvalId: string }

export function createInitialTimelineState(): TurnTimelineState {
  return { threads: {}, timelines: {}, busySessions: new Set(), approvals: [] }
}

function parseTime(value: unknown, fallback: number): number {
  if (typeof value === 'number') return value > 10_000_000_000 ? value : value * 1000
  const parsed = Date.parse(String(value ?? ''))
  return Number.isNaN(parsed) ? fallback : parsed
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Los orígenes que cambian cómo se ve la burbuja del turno en vivo (la Agency: el texto no es del dueño). */
const LIVE_ORIGINS = new Set(['peer', 'user', 'automation', 'schedule', 'agency_office', 'agency_errand', 'agency_delivery', 'environment'])

function originOf(value: unknown): MessageOrigin | undefined {
  if (!value || typeof value !== 'object') return undefined
  const kind = (value as { kind?: unknown }).kind
  if (typeof kind !== 'string' || !LIVE_ORIGINS.has(kind)) return undefined
  return value as MessageOrigin
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

const BUSY_STATUSES = ['running', 'approval', 'cancelling']

/**
 * Whether the session stays busy once `turnId` is `timeline`. A delta of a
 * running turn answers at once; only a turn that stops running in a busy
 * session looks at the session's other turns (it used to copy and scan every
 * turn of every session on each delta).
 */
function sessionStaysBusy(timelines: Record<string, TurnTimeline>, busySessions: Set<string>, sessionId: string, turnId: string, timeline: TurnTimeline): boolean {
  if (BUSY_STATUSES.includes(timeline.status)) return true
  if (!busySessions.has(sessionId)) return false
  for (const [id, turn] of Object.entries(timelines)) {
    if (id !== turnId && turn.sessionId === sessionId && BUSY_STATUSES.includes(turn.status)) return true
  }
  return false
}

function busyCopy(current: Set<string>, sessionId: string, busy: boolean): Set<string> {
  // Same membership → same Set: selectors on busySessions must not repaint per token.
  if (current.has(sessionId) === busy) return current
  const next = new Set(current)
  if (busy) next.add(sessionId)
  else next.delete(sessionId)
  return next
}

/** Una fecha ISO del Engine en ms, o nada si no viene o no se entiende. */
function expiryOf(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value) return undefined
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function approvalFields(
  payload: Record<string, unknown>,
  status: ApprovalTimelineItem['status'],
  prior?: ApprovalTimelineItem,
): Omit<ApprovalTimelineItem, 'id' | 'activitySeq' | 'occurredAt'> {
  return {
    type: 'approval',
    approvalId: text(payload.approval_id),
    status,
    capability: text(payload.capability) || text(payload.tool) || prior?.capability || '',
    target: text(payload.target) || prior?.target,
    risk: text(payload.risk) || prior?.risk || 'medium',
    description: text(payload.description) || prior?.description || '',
    decision: text(payload.decision) || prior?.decision,
    choices: Array.isArray(payload.choices)
      ? payload.choices.filter((choice): choice is string => typeof choice === 'string')
      : prior?.choices,
    ruleId: text(payload.rule_id) || prior?.ruleId,
    reusable: typeof payload.reusable === 'boolean' ? payload.reusable : prior?.reusable,
    grantScope: payload.grant_scope === 'project' || payload.grant_scope === 'chats' || payload.grant_scope === 'mcp_tool' ? payload.grant_scope : prior?.grantScope,
    grantTarget: text(payload.grant_target) || prior?.grantTarget,
    exact: payload.binding_mode === 'exact' || prior?.exact || undefined,
    reason: text(payload.reason) || prior?.reason,
    expiresAt: expiryOf(payload.expires_at) ?? prior?.expiresAt,
    ...(payload.paused === true || prior?.paused ? { paused: true } : {}),
  }
}

/** A request waiting for the owner, with its card: from its event, or from the Engine's list. */
function pendingApproval(payload: Record<string, unknown>): PendingApproval {
  const fields = approvalFields(payload, 'pending')
  return {
    approval_id: fields.approvalId,
    session_id: text(payload.session_id),
    turn_id: text(payload.turn_id),
    capability: fields.capability,
    target: fields.target || null,
    risk: fields.risk,
    description: fields.description,
    status: 'pending',
    ...(fields.expiresAt !== undefined ? { expires_at: fields.expiresAt } : {}),
    card: { id: `approval:${fields.approvalId}`, activitySeq: 0, occurredAt: 0, ...fields },
  }
}

const settledRequest = (item: TimelineItem): item is ApprovalTimelineItem => item.type === 'approval' && item.status !== 'pending' && item.status !== 'resolving'

/** Without these requests; a turn that only waited for them goes on. */
function withoutApprovals(state: TurnTimelineState, gone: ReadonlySet<string>): TurnTimelineState {
  const approvals = state.approvals.filter((item) => !gone.has(item.approval_id))
  if (approvals.length === state.approvals.length) return state
  let timelines = state.timelines
  for (const { turn_id: turnId } of state.approvals.filter((item) => gone.has(item.approval_id))) {
    const turn = turnId ? timelines[turnId] : undefined
    if (turn?.status !== 'approval' || approvals.some((item) => item.turn_id === turnId)) continue
    timelines = { ...timelines, [turn.turnId]: { ...turn, status: 'running' } }
  }
  return { ...state, timelines, approvals }
}

/** The request being answered (or open again), also inside a subagent; without an id, every open one. The same list if there is none. */
function withApprovalStatus(items: TimelineItem[], approvalId: string | null, status: 'pending' | 'resolving'): TimelineItem[] {
  let changed = false
  const next = items.map((item): TimelineItem => {
    // One that was settled meanwhile (in another window) does not open again.
    if (item.type === 'approval' && (approvalId === null || item.approvalId === approvalId) && item.status !== status && (item.status === 'pending' || item.status === 'resolving')) {
      changed = true
      return { ...item, status }
    }
    if (item.type !== 'agent' || !item.items) return item
    const inner = withApprovalStatus(item.items, approvalId, status)
    if (inner === item.items) return item
    changed = true
    return { ...item, items: inner }
  })
  return changed ? next : items
}

function defaultTimeline(turnId: string, sessionId: string, now: number): TurnTimeline {
  return {
    turnId,
    sessionId,
    status: 'running',
    startedAt: now,
    userMessage: '',
    items: [],
  }
}

/** Un hash corto y estable de un texto (FNV-1a), para ids sin clave propia. */
function shortHash(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

function itemId(event: string, payload: Record<string, unknown>): string {
  if (event.startsWith('memory.candidate.')) return `memory:candidate:${payload.candidate_id}`
  if (event === 'memory.remembered') return `memory:remembered:${payload.memory_id}`
  if (event === 'skill.proposed' || event === 'skill.proposal.resolved') return `skill:${payload.name}`
  if (event === 'instructions.proposed' || event === 'instructions.proposal.resolved') return `instructions:${payload.proposal_id}`
  if (event === 'file.presented') return `present:${payload.present_id}`
  if (event === 'speech.setup_needed') return `speech-setup:${payload.reason}`
  // Sin `steer_id` (instrucciones a un subagente de sesiones viejas, #25), el
  // id sale de su posición y su texto: antes todas compartían `steer:undefined`
  // y cada una pisaba a la anterior.
  if (event.startsWith('steer.')) return payload.steer_id ? `steer:${payload.steer_id}` : `steer:${payload.activity_seq ?? 0}:${shortHash(text(payload.content))}`
  if (event.startsWith('vision.')) return `vision:${payload.vision_id}:${payload.attempt_id ?? 1}`
  if (event.startsWith('turn.changes.')) return `changeset:${payload.id || payload.changeset_id || 'turn'}`
  if (event.startsWith('question.')) return `question:${payload.request_id}`
  if (event.startsWith('agent.') && payload.agent_id) return `agent:${payload.agent_id}`
  if (payload.tool_call_id) return `tool:${payload.tool_call_id}`
  if (event === 'model.changed') return `model:${payload.after_model_call_id}`
  // Su aviso va aparte: la llamada sigue siendo la misma y escribe otra vez.
  if (event === 'model.fallback') return `fallback:${payload.model_call_id ?? payload.activity_seq}`
  if (event.startsWith('model.')) return `model:${payload.model_call_id || 'legacy'}`
  if (payload.approval_id) return `approval:${payload.approval_id}`
  if (payload.agent_id) return `agent:${payload.agent_id}`
  if (event.startsWith('verification.')) return 'verification:completion-gate'
  if (event === 'governor.compact') return `context:${payload.compaction_id ?? payload.activity_seq ?? 0}`
  return `system:${payload.activity_seq ?? event}`
}

function modelLabel(value: unknown): ModelLabel | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const modelId = text(raw.model_id)
  if (!modelId) return undefined
  return {
    modelId,
    alias: text(raw.alias) || undefined,
    providerModelId: text(raw.provider_model_id) || undefined,
    providerAlias: text(raw.provider_alias) || undefined,
  }
}

function modelChange(payload: Record<string, unknown>): ModelChange | undefined {
  const previous = modelLabel(payload.previous)
  const next = modelLabel(payload.next)
  return previous && next ? { previous, next } : undefined
}

function errorCode(value: unknown): string | undefined {
  return value && typeof value === 'object' ? text((value as Record<string, unknown>).code) || undefined : undefined
}

function errorRetryable(value: unknown): boolean | undefined {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>).retryable : undefined
  return typeof raw === 'boolean' ? raw : undefined
}

function errorMessage(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const message = (value as Record<string, unknown>).message
    if (typeof message === 'string') return message
  }
  return undefined
}

function presentation(value: unknown): ToolPresentation | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const kind = raw.kind === 'command' ? 'command' : raw.kind === 'image' ? 'image' : 'tool'
  const image = raw.image && typeof raw.image === 'object' ? raw.image as Record<string, unknown> : undefined
  return {
    kind,
    file_paths: Array.isArray(raw.file_paths) ? raw.file_paths.filter((path): path is string => typeof path === 'string') : undefined,
    image: image && typeof image.uri === 'string' && image.uri.startsWith('artifact://')
      ? { uri: image.uri, name: text(image.name), path: text(image.path),
          width: Number(image.width) || 0, height: Number(image.height) || 0 }
      : undefined,
    tool: text(raw.tool) || undefined,
    // Solo lo que dijo el Engine: sin su veredicto no se da por bueno (un
    // código distinto de 0 sigue siendo un fallo, ver `CommandPresentation`).
    status: raw.status === 'failed' || raw.status === 'running' || raw.status === 'success' ? raw.status : undefined,
    stderr_warning: raw.stderr_warning === true,
    command: typeof raw.command === 'string' || Array.isArray(raw.command)
      ? raw.command as string | string[]
      : undefined,
    cwd: text(raw.cwd) || undefined,
    exit_code: typeof raw.exit_code === 'number' ? raw.exit_code : raw.exit_code === null ? null : undefined,
    stdout: text(raw.stdout),
    stderr: text(raw.stderr),
    running: typeof raw.running === 'boolean' ? raw.running : undefined,
    truncated: raw.truncated === true,
    page_truncated: raw.page_truncated === true || undefined,
    capture_truncated: raw.capture_truncated === true,
    artifacts: Array.isArray(raw.artifacts) ? raw.artifacts.filter((item): item is string => typeof item === 'string') : undefined,
    stream_sequences: raw.stream_sequences && typeof raw.stream_sequences === 'object'
      ? Object.fromEntries(Object.entries(raw.stream_sequences).filter(([, value]) => typeof value === 'number')) as Record<string, number>
      : undefined,
    data: raw.data,
    error: raw.error && typeof raw.error === 'object' ? {
      code: text((raw.error as Record<string, unknown>).code) || undefined,
      message: text((raw.error as Record<string, unknown>).message) || undefined,
      retryable: (raw.error as Record<string, unknown>).retryable === true,
    } : undefined,
  }
}

function mergeMemoryItem(
  current: TimelineItem | undefined,
  event: string,
  payload: Record<string, unknown>,
  id: string,
  activitySeq: number,
  occurredAt: number,
): TimelineItem | null {
  const prior = current?.type === 'memory' ? current : undefined
  if (event === 'memory.candidate.resolved') {
    // Solo actualiza una propuesta que este turno mostró; no inventa la tarjeta.
    if (!prior) return null
    const status = text(payload.status)
    return {
      ...prior,
      status: status === 'approved' || status === 'accepted' ? 'approved' : status === 'denied' ? 'denied' : prior.status,
      memoryId: text(payload.memory_id) || prior.memoryId,
    }
  }
  if (event !== 'memory.candidate.created' && event !== 'memory.remembered') return null
  const candidate = event === 'memory.candidate.created'
  if (candidate ? !text(payload.candidate_id) : !text(payload.memory_id)) return null
  return {
    id,
    type: 'memory',
    activitySeq: prior?.activitySeq ?? activitySeq,
    occurredAt: prior?.occurredAt ?? occurredAt,
    memoryEvent: candidate ? 'candidate' : 'remembered',
    candidateId: candidate ? text(payload.candidate_id) : undefined,
    memoryId: text(payload.memory_id) || prior?.memoryId,
    topic: text(payload.topic) || prior?.topic || '',
    text: text(payload.text) || prior?.text || '',
    kind: text(payload.kind) || prior?.kind,
    scope: text(payload.scope) || prior?.scope,
    reason: text(payload.reason) || prior?.reason,
    sensitive: payload.sensitive === true || prior?.sensitive === true,
    place: text(payload.place) || prior?.place,
    placeRef: text(payload.place_ref) || prior?.placeRef,
    // Un `created` repetido (snapshot, recarga) no deshace una resolución ya vista.
    status: candidate ? prior?.status ?? 'pending' : 'remembered',
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function similarList(value: unknown): SkillSimilar[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    const raw = entry as Record<string, unknown>
    const name = text(raw.name)
    return name ? [{ name, score: number(raw.score), shared: strings(raw.shared), reason: text(raw.reason) || undefined }] : []
  })
}

/** La propuesta de RINARI.md de `/init` (#81) y su resolución. */
function mergeInstructionsItem(
  current: TimelineItem | undefined,
  event: string,
  payload: Record<string, unknown>,
  id: string,
  activitySeq: number,
  occurredAt: number,
): TimelineItem | null {
  const prior = current?.type === 'instructions' ? current : undefined
  if (event === 'instructions.proposal.resolved') {
    if (!prior) return null
    const status = text(payload.status)
    return { ...prior, status: status === 'saved' || status === 'discarded' ? status : prior.status }
  }
  const proposalId = text(payload.proposal_id)
  const content = text(payload.content)
  if (!proposalId || !content) return null
  return {
    id,
    type: 'instructions',
    activitySeq: prior?.activitySeq ?? activitySeq,
    occurredAt: prior?.occurredAt ?? occurredAt,
    proposalId,
    path: text(payload.path),
    content,
    previous: typeof payload.previous === 'string' ? payload.previous : null,
    summary: text(payload.summary),
    reuses: strings(payload.reuses),
    // Un `instructions.proposed` repetido (recarga) no deshace una resolución ya vista.
    status: prior && prior.status !== 'pending' ? prior.status : 'pending',
  }
}

function mergeSkillItem(
  current: TimelineItem | undefined,
  event: string,
  payload: Record<string, unknown>,
  id: string,
  activitySeq: number,
  occurredAt: number,
): TimelineItem | null {
  const prior = current?.type === 'skill' ? current : undefined
  if (event === 'skill.proposal.resolved') {
    // Solo actualiza una tarjeta que este turno mostró.
    if (!prior) return null
    const status = text(payload.status)
    return {
      ...prior,
      status: status === 'approved' || status === 'rejected' || status === 'undone' ? status : prior.status,
      turnedOff: strings(payload.turned_off).length ? strings(payload.turned_off) : prior.turnedOff,
      turnedOn: strings(payload.turned_on).length ? strings(payload.turned_on) : prior.turnedOn,
    }
  }
  const name = text(payload.name)
  if (!name) return null
  const status = text(payload.status) === 'active' ? 'active' : 'pending'
  return {
    id,
    type: 'skill',
    activitySeq: prior?.activitySeq ?? activitySeq,
    occurredAt: prior?.occurredAt ?? occurredAt,
    name,
    // Un `skill.proposed` repetido (recarga) no deshace una resolución ya vista.
    status: prior && prior.status !== 'pending' && prior.status !== 'active' ? prior.status : status,
    version: text(payload.version) || prior?.version,
    previousVersion: text(payload.previous_version) || prior?.previousVersion,
    update: payload.update === true,
    description: text(payload.description) || prior?.description || '',
    similarTo: similarList(payload.similar_to),
    replaces: strings(payload.replaces),
    review: text(payload.review) || undefined,
    pendingReason: text(payload.pending_reason) || undefined,
  }
}

function mergeEventItem(
  current: TimelineItem | undefined,
  event: string,
  payload: Record<string, unknown>,
  now: number,
): TimelineItem | null {
  const id = itemId(event, payload)
  const activitySeq = number(payload.activity_seq) ?? current?.activitySeq ?? Number.MAX_SAFE_INTEGER
  const occurredAt = parseTime(payload.occurred_at, current?.occurredAt ?? now)
  if (event === 'model.changed') {
    // Se ancla al bloque de texto que lo confirma; sin él no hay nada que anunciar.
    const change = modelChange(payload)
    return current?.type === 'model' && change ? { ...current, modelChange: change } : null
  }
  if (event === 'model.fallback') {
    // The turn went on with the fallback model (plan 0.4.0 #80), or it could not
    // take this request and the turn stays with the one it had.
    if (payload.skipped === true) {
      return { id, type: 'system', activitySeq, occurredAt, kind: 'fallback_skipped', label: text(payload.skipped_model), status: text(payload.skip_reason), detail: text(payload.skip_message) || undefined }
    }
    return { id, type: 'system', activitySeq, occurredAt, kind: 'model_fallback', label: text(payload.to_model), status: text(payload.reason) }
  }
  if (event.startsWith('model.')) {
    const prior = current?.type === 'model' ? current : undefined
    if (event === 'model.tool_input') {
      // Un archivo largo dentro de los argumentos: la línea viva dice cuánto lleva (F26).
      const base = prior ?? { id, type: 'model' as const, modelCallId: text(payload.model_call_id), activitySeq, occurredAt, status: 'thinking' as const, content: '' }
      return { ...base, toolInput: { tool: text(payload.tool), chars: number(payload.chars) ?? 0, path: text(payload.path) || undefined } }
    }
    if (event === 'model.reasoning') {
      // Un modelo que piensa largo rato da señales de vida (auditoría 2026-11 C4).
      const base = prior ?? { id, type: 'model' as const, modelCallId: text(payload.model_call_id), activitySeq, occurredAt, status: 'thinking' as const, content: '' }
      return { ...base, reasoning: { chars: number(payload.chars) ?? 0, tail: text(payload.tail) || undefined } }
    }
    if (event === 'model.retrying') {
      // El reintento vuelve a escribir su respuesta desde el principio.
      return {
        ...(prior ?? { id, type: 'model' as const, modelCallId: text(payload.model_call_id) }),
        activitySeq,
        occurredAt,
        status: 'thinking',
        content: '',
        retry: {
          attempt: number(payload.attempt) ?? 2,
          maxAttempts: number(payload.max_attempts) ?? 3,
          reason: text(payload.reason),
          ...((number(payload.delay_s) ?? 0) > 0 ? { retryAt: occurredAt + (number(payload.delay_s) ?? 0) * 1000 } : {}),
        },
      }
    }
    const delta = event === 'model.content.delta' ? text(payload.delta) : ''
    return {
      id,
      type: 'model',
      activitySeq,
      occurredAt,
      modelCallId: text(payload.model_call_id),
      status:
        event === 'model.failed'
          ? 'failed'
          : event === 'model.completed' || event === 'model.content.completed'
            ? 'completed'
            : delta
              ? 'streaming'
              : 'thinking',
      content:
        event === 'model.content.completed'
          ? text(payload.content)
          : text(payload.content) || `${prior?.content ?? ''}${delta}`,
      outputKind:
        payload.output_kind === 'progress' || payload.output_kind === 'final'
          ? payload.output_kind
          : prior?.outputKind,
      model: text(payload.model) || prior?.model,
      durationMs: number(payload.duration_ms) ?? prior?.durationMs,
      modelChange: prior?.modelChange,
      retry: event === 'model.completed' || event === 'model.content.completed' ? undefined : prior?.retry,
      left: leftItems(payload.left) ?? prior?.left,
    }
  }
  if (event.startsWith('memory.')) return mergeMemoryItem(current, event, payload, id, activitySeq, occurredAt)
  if (event === 'skill.proposed' || event === 'skill.proposal.resolved') return mergeSkillItem(current, event, payload, id, activitySeq, occurredAt)
  if (event === 'instructions.proposed' || event === 'instructions.proposal.resolved') return mergeInstructionsItem(current, event, payload, id, activitySeq, occurredAt)
  if (event === 'file.presented') {
    // Lo que Rinari entregó a propósito (#35).
    const files = Array.isArray(payload.items) ? payload.items.filter((file): file is PresentedFile => Boolean(file) && typeof file === 'object' && typeof (file as PresentedFile).name === 'string') : []
    return { id, type: 'present', activitySeq, occurredAt, files }
  }
  if (event === 'speech.setup_needed') {
    // Rinari quiso escuchar un audio sin el motor del dictado (#36).
    return { id, type: 'system', activitySeq, occurredAt, kind: 'speech_setup', label: text(payload.file), status: text(payload.reason) }
  }
  if (event === 'steer.applied') {
    return {
      id,
      type: 'steer',
      activitySeq,
      occurredAt,
      steerId: text(payload.steer_id),
      content: text(payload.content) || (current?.type === 'steer' ? current.content : ''),
      status: 'applied',
      source: text(payload.source) || undefined,
      followUp: payload.follow_up === true || undefined,
      interrupted: payload.interrupted === true || (current?.type === 'steer' && current.interrupted) || undefined,
      ...(Array.isArray(payload.children) ? { children: payload.children.filter((id): id is string => typeof id === 'string') } : {}),
      ...(payload.reports && typeof payload.reports === 'object' ? { reports: payload.reports as Record<string, string> } : {}),
      ...(Array.isArray(payload.errands) ? { errands: payload.errands.filter((id): id is string => typeof id === 'string') } : {}),
      ...(Array.isArray(payload.chats) ? { chats: payload.chats.filter((id): id is string => typeof id === 'string') } : {}),
      ...(text(payload.parent_session_id) ? { parentSessionId: text(payload.parent_session_id) } : {}),
      ...(text(payload.presence_session_id) ? { presenceSessionId: text(payload.presence_session_id) } : {}),
      ...(payload.environments && typeof payload.environments === 'object' ? { environments: payload.environments as Record<string, string> } : {}),
      ...(payload.report_files && typeof payload.report_files === 'object' ? { reportFiles: payload.report_files as Record<string, string[]> } : {}),
    }
  }
  if (event.startsWith('vision.')) {
    const prior = current?.type === 'vision' ? current : undefined
    return { id, type: 'vision', activitySeq, occurredAt,
      generation: payload.generation && typeof payload.generation === 'object' ? payload.generation as Record<string, unknown> : prior?.generation,
      origin: text(payload.origin) || prior?.origin, messageRef: text(payload.message_ref) || prior?.messageRef, toolCallId: text(payload.tool_call_id) || prior?.toolCallId,
      status: event.endsWith('partial') ? 'partial' : event.endsWith('queued') ? 'queued' : event.endsWith('preparing') ? 'preparing' : event.endsWith('completed') ? 'completed' : event.endsWith('failed') ? 'failed' : event.endsWith('cancelled') ? 'cancelled' : 'running',
      route: text(payload.route) || prior?.route || '', modelId: text(payload.model_id) || prior?.modelId || '',
      providerName: text(payload.provider_name) || prior?.providerName || '', modelName: text(payload.model_name) || prior?.modelName || '',
      question: text(payload.question) || prior?.question || '', analysis: text(payload.analysis) || prior?.analysis || '',
      error: errorMessage(payload.error), cached: payload.cached === true,
      fallback: text(payload.fallback) || prior?.fallback,
      markedBy: text(payload.marked_by) || prior?.markedBy,
      images: Array.isArray(payload.images) ? payload.images.flatMap(image => {
        const parsed = presentation({ kind: 'image', image })?.image
        return parsed ? [parsed] : []
      }) : prior?.images || [],
    }
  }
  if (event.startsWith('tool.')) {
    const prior = current?.type === 'tool' ? current : undefined
    if (event === 'tool.output.delta' && prior && ['completed', 'failed', 'cancelled'].includes(prior.status)) return prior
    let nextPresentation = presentation(payload.presentation) ?? prior?.presentation
    if (event === 'tool.output.delta') {
      const stream = text(payload.stream)
      const delta = text(payload.delta)
      if (stream === 'status' && delta.trim()) {
        const base = nextPresentation ?? { kind: 'tool' as const, tool: text(payload.tool), status: 'running' as const }
        const sequence = number(payload.stream_seq)
        const previous = base.stream_sequences?.status ?? 0
        if (sequence === undefined || sequence > previous) {
          nextPresentation = { ...base, live: delta.trim().slice(0, 200), stream_sequences: { ...base.stream_sequences, status: sequence ?? previous + 1 } }
        }
      } else if ((stream === 'stdout' || stream === 'stderr') && delta) {
        const base = nextPresentation ?? { kind: 'command' as const, tool: text(payload.tool), status: 'running' as const }
        const existing = base[stream] ?? ''
        const sequence = number(payload.stream_seq)
        const previous = base.stream_sequences?.[stream] ?? 0
        if (sequence === undefined || sequence > previous) {
          const combined = existing + delta
          nextPresentation = {
            ...base,
            status: 'running',
            [stream]: combined.slice(0, 64_000),
            truncated: base.truncated || combined.length > 64_000,
            stream_sequences: { ...base.stream_sequences, [stream]: sequence ?? previous + 1 },
          }
        }
      }
    }
    const status: ToolTimelineItem['status'] = event.endsWith('completed')
      ? 'completed'
      : event.endsWith('failed')
        ? 'failed'
        : event.endsWith('cancelled')
          ? 'cancelled'
          : event.endsWith('started')
            ? 'running'
            : event === 'tool.output.delta'
              ? prior?.status === 'running' || prior?.status === 'requested' ? prior.status : 'running'
            : 'requested'
    return {
      id,
      type: 'tool',
      activitySeq,
      occurredAt,
      toolCallId: text(payload.tool_call_id),
      tool: text(payload.tool) || prior?.tool || 'tool',
      modelCallId: text(payload.model_call_id) || prior?.modelCallId,
      status,
      filePath: text(payload.file_path) || prior?.filePath,
      arguments: text(payload.arguments) || prior?.arguments,
      result: text(payload.result) || prior?.result,
      error: errorMessage(payload.error) ?? prior?.error,
      errorCode: text(payload.error_code) || errorCode(payload.error) || prior?.errorCode,
      durationMs: number(payload.duration_ms) ?? prior?.durationMs,
      presentation: nextPresentation,
    }
  }
  if (event.startsWith('approval.')) {
    const prior = current?.type === 'approval' ? current : undefined
    const decision = text(payload.decision)
    const status: ApprovalTimelineItem['status'] = event.endsWith('expired')
      ? 'expired'
      : event.endsWith('resolved')
        ? decision === 'deny'
          ? 'denied'
          : 'allowed'
        : 'pending'
    return { id, activitySeq, occurredAt, ...approvalFields(payload, status, prior) }
  }
  if (event.startsWith('turn.changes.')) {
    const prior = current?.type === 'changeset' ? current : undefined
    const files = Array.isArray(payload.files)
      ? payload.files.filter(
          (file): file is TurnChangedFile => Boolean(file && typeof file === 'object'),
        )
      : prior?.files ?? []
    const eventStatus = text(payload.status)
    return {
      id,
      type: 'changeset',
      activitySeq,
      occurredAt,
      changesetId: text(payload.id) || text(payload.changeset_id) || prior?.changesetId || '',
      turnId: text(payload.turn_id) || prior?.turnId || '',
      status: event.endsWith('started')
        ? 'undoing'
        : event.endsWith('conflict')
          ? 'conflicted'
          : eventStatus === 'undone' || eventStatus === 'partially_undone'
            ? eventStatus
            : prior?.status ?? 'active',
      additions: number(payload.additions) ?? prior?.additions ?? 0,
      deletions: number(payload.deletions) ?? prior?.deletions ?? 0,
      undoable: typeof payload.undoable === 'boolean' ? payload.undoable : prior?.undoable ?? false,
      attributionComplete: typeof payload.attribution_complete === 'boolean'
        ? payload.attribution_complete
        : prior?.attributionComplete ?? true,
      warnings: Array.isArray(payload.warnings)
        ? payload.warnings.filter((warning): warning is string => typeof warning === 'string')
        : prior?.warnings ?? [],
      files,
    }
  }
  if (event.startsWith('question.')) {
    return { id, type: 'question', activitySeq, occurredAt, request: payload as unknown as import('../../services/desktop').QuestionRequest }
  }
  if (event.startsWith('agent.')) {
    const prior = current?.type === 'agent' ? current : undefined
    let children = prior?.items ?? []
    if (event === 'agent.activity' && typeof payload.child_event === 'string' && !payload.child_event.startsWith('agent.')) {
      const childPayload = { ...payload }
      delete childPayload.agent_id
      delete childPayload.child_event
      const childId = itemId(payload.child_event, childPayload)
      const child = mergeEventItem(children.find(item => item.id === childId), payload.child_event, childPayload, now)
      if (child) children = children.some(item => item.id === childId)
        ? children.map(item => item.id === childId ? child : item) : [...children, child]
    }
    return {
      id, type: 'agent', activitySeq: prior?.activitySeq ?? activitySeq, occurredAt: prior?.occurredAt ?? occurredAt,
      agentId: text(payload.agent_id),
      ...(prior?.validation ? { validation: prior.validation } : {}),
      phase: event === 'agent.completed' || event === 'agent.failed' ? 'terminal' : prior?.phase ?? 'started',
      status: event === 'agent.completed' ? 'completed' : event === 'agent.failed' ? 'failed' : prior?.status ?? 'running',
      agent: text(payload.agent) || prior?.agent || 'Agent',
      nickname: text(payload.nickname) || prior?.nickname,
      objective: text(payload.objective) || prior?.objective,
      items: children, summary: text(payload.summary) || text(payload.error) || prior?.summary,
      cwd: text(payload.cwd) || prior?.cwd, profile: text(payload.profile) || prior?.profile,
    }
  }
  if (event === 'governor.compact') {
    return {
      id,
      type: 'context',
      sessionId: text(payload.session_id) || undefined,
      error: text(payload.error) || undefined,
      reason: text(payload.reason) || undefined,
      skipReason: text(payload.skip_reason) || undefined,
      ...(payload.continued === true ? { continued: true } : {}),
      ...(payload.summary_model_missing === true ? { summaryModelMissing: true } : {}),
      contextDetails: { window: payload.window_tokens, source: payload.window_source, used: payload.used_tokens, after: payload.after_tokens, accounting: payload.usage_source, checks: payload.checks, duration: payload.duration_ms, dropped: payload.dropped_messages, messages: payload.history_messages, history: payload.history_tokens },
      activitySeq,
      occurredAt,
      status:
        payload.status === 'failed' ? 'failed' : payload.status === 'cancelled' ? 'cancelled' : payload.status === 'completed' ? 'completed' : payload.status === 'skipped' ? 'skipped' : 'running',
      pressure: number(payload.pressure),
    }
  }
  if (event.startsWith('verification.')) {
    return {
      id,
      type: 'verification',
      activitySeq,
      occurredAt,
      status: event.endsWith('completed') ? 'completed' : event.endsWith('failed') ? 'failed' : 'running',
      outcome: text(payload.outcome) || undefined,
      detail: errorMessage(payload.error),
      reasons: Array.isArray(payload.reasons) ? payload.reasons.filter((item): item is string => typeof item === 'string') : undefined,
      details: Array.isArray(payload.details)
        ? payload.details.map((said: { code?: unknown; items?: unknown } | null) => ({
            code: text(said?.code),
            items: Array.isArray(said?.items) ? said.items.filter((value): value is string => typeof value === 'string') : [],
          }))
        : undefined,
    }
  }
  if (event === 'provider.protocol.learned') {
    // The endpoint refused the protocol; Rinari found the right one (#94).
    return { id, type: 'system', activitySeq, occurredAt, kind: 'protocol_learned', label: text(payload.model), status: text(payload.transport) }
  }
  if (event === 'provider.reasoning.dropped') {
    // El modelo no admite el esfuerzo elegido: el turno siguió sin él.
    return { id, type: 'system', activitySeq, occurredAt, kind: 'reasoning_dropped', label: text(payload.effort) }
  }
  if (event === 'turn.preparing' || event.startsWith('governor.')) {
    return {
      id,
      type: 'system',
      activitySeq,
      occurredAt,
      kind: event === 'turn.preparing' ? 'turn_preparing' : 'governor',
      status: text(payload.status) || text(payload.action) || (event.startsWith('governor.') ? event.slice('governor.'.length) : undefined),
      label: text(payload.reason) || text(payload.stage),
    }
  }
  return null
}

/** `turn.finish` es la respuesta del turno, no trabajo: su fila no va en la lista. */
export function isFinishTool(name: unknown): boolean {
  return typeof name === 'string' && name.replace(/[.-]/g, '_').toLowerCase() === 'turn_finish'
}

function leftItems(value: unknown): LeftItem[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({ what: text(item.what).trim(), why: text(item.why).trim() }))
    .filter((item) => item.what)
  return items.length > 0 ? items : undefined
}

function mergeIntoTimeline(
  timeline: TurnTimeline,
  event: string,
  payload: Record<string, unknown>,
  now: number,
): TurnTimeline {
  timeline = mergeTokenUsage(timeline, event, payload)
  if (event === 'usage.updated') return timeline
  if ((event.startsWith('tool.') || event === 'model.tool_input') && isFinishTool(payload.tool ?? payload.name)) return timeline
  // Una llamada reconstruida al reconectar trae juntos los datos de todos sus
  // eventos, también los del cambio de modelo: su aviso sale de ahí.
  if (event.startsWith('model.') && event !== 'model.fallback' && payload.from_model && payload.to_model) {
    timeline = mergeIntoTimeline(timeline, 'model.fallback', payload, now)
  }
  const id = itemId(event, payload)
  const index = timeline.items.findIndex((item) => item.id === id)
  // El de respaldo escribe la respuesta desde el principio, como un reintento.
  // Oído otra vez (al reconectar), lo escrito ya es suyo.
  if (event === 'model.fallback' && payload.skipped !== true && index < 0) {
    const call = `model:${payload.model_call_id}`
    timeline = { ...timeline, items: timeline.items.map((item) => (item.id === call && item.type === 'model' ? { ...item, content: '', status: 'thinking', retry: undefined } : item)) }
  }
  const item = mergeEventItem(index >= 0 ? timeline.items[index] : undefined, event, payload, now)
  if (!item) return timeline
  let items = index >= 0
    ? timeline.items.map((value, itemIndex) => (itemIndex === index ? item : value))
    : [...timeline.items, item]
  // La respuesta se queda con textos que antes salieron como avance (un resumen
  // que un aviso hizo seguir, plan 0.4.6 §7.2): salen de la lista de trabajo.
  const absorbed = event === 'model.content.completed' && Array.isArray(payload.absorbed)
    ? new Set(payload.absorbed.filter((value): value is string => typeof value === 'string'))
    : null
  if (absorbed && absorbed.size > 0) {
    items = items.filter((value) => value.id === id || value.type !== 'model' || !absorbed.has(value.modelCallId))
  }
  items.sort((a, b) => a.activitySeq - b.activitySeq || a.occurredAt - b.occurredAt)
  return { ...timeline, items: item.type === 'tool' && item.tool.startsWith('agent.') ? withValidations(items, item.presentation?.data) : items }
}

/**
 * A subagent's card learns how its check went from the result its parent read
 * (`agent.wait`, `agent.result`, `agent.run`): its own events do not say it.
 */
function withValidations(items: TimelineItem[], data: unknown): TimelineItem[] {
  const found: Array<{ agentId: string; objective: string; validation: 'passed' | 'failed' }> = []
  const look = (value: unknown, agentId: string) => {
    if (Array.isArray(value)) return value.forEach((entry) => look(entry, ''))
    if (!value || typeof value !== 'object') return
    const row = value as Record<string, unknown>
    const id = text(row.agent_id) || agentId
    const validation = row.validation_result
    if (validation === 'passed' || validation === 'failed') found.push({ agentId: id, objective: text(row.objective), validation })
    look(row.agents, '')
    look(row.result, id)
  }
  look(data, '')
  if (found.length === 0) return items
  return items.map((item) => {
    if (item.type !== 'agent') return item
    // `agent.run` names no id: its objective is what ties it to the card.
    const said = found.find((one) => (one.agentId ? one.agentId === item.agentId : one.objective !== '' && one.objective === item.objective))
    return said ? { ...item, validation: said.validation } : item
  })
}

function terminalStatus(event: string): TimelineStatus | null {
  if (event === 'turn.completed') return 'completed'
  if (event === 'turn.cancelled') return 'cancelled'
  if (event === 'turn.failed') return 'failed'
  if (event === 'turn.stopped') return 'stopped'
  return null
}

/** Por qué paró un turno (`turn.stopped`): lo mismo en vivo que al reabrir la conversación. */
function stopReasonOf(payload: Record<string, unknown>): TurnStopReason {
  const details = (payload.details ?? {}) as Record<string, unknown>
  const stop = (details.stop ?? {}) as Record<string, unknown>
  return {
    code: text(payload.reason) || 'stopped',
    message: text(details.content),
    loop: text(stop.loop) || undefined,
    budget: text(stop.budget) || undefined,
    limit: number(stop.limit),
    recoverable: payload.recoverable === true || undefined,
  }
}

function normalizePersistedTurn(turn: TimelineTurn): TurnTimeline {
  let timeline: TurnTimeline = {
    turnId: turn.turn_id,
    sessionId: turn.session_id,
    turnIndex: turn.turn_index,
    mode: turn.mode,
    status: (terminalStatus(`turn.${turn.status}`) ?? 'running'),
    startedAt: parseTime(turn.started_at, 0),
    completedAt: turn.completed_at ? parseTime(turn.completed_at, 0) : undefined,
    userMessage: turn.user_message,
    origin: originOf(turn.origin),
    terminalSeq: typeof turn.terminal_seq === 'number' ? turn.terminal_seq : undefined,
    error: errorMessage(turn.terminal?.error),
    errorCode: errorCode(turn.terminal?.error),
    errorRetryable: errorRetryable(turn.terminal?.error),
    errorDetails: turn.terminal?.error && typeof turn.terminal.error === 'object'
      ? (turn.terminal.error as { details?: Record<string, unknown> }).details : undefined,
    cut: turn.status === 'completed' && turn.terminal?.kind === 'truncated' ? true : undefined,
    // Sin él, un turno reabierto no decía por qué paró ni ofrecía «Continuar».
    stopReason: turn.status === 'stopped' && turn.terminal ? stopReasonOf(turn.terminal) : undefined,
    items: [],
  }
  for (const item of turn.items) {
    // La página dice los ids una vez por turno (#91); cada fila los recibe aquí.
    timeline = mergeIntoTimeline(timeline, item.event, { session_id: turn.session_id, turn_id: turn.turn_id, ...(item as Record<string, unknown>) }, timeline.startedAt)
  }
  if (turn.final_response && !timeline.items.some((item) => item.type === 'model' && item.outputKind === 'final')) {
    timeline = mergeIntoTimeline(timeline, 'model.content.completed', {
      turn_id: turn.turn_id,
      session_id: turn.session_id,
      model_call_id: 'persisted-final',
      activity_seq: Number.MAX_SAFE_INTEGER - 1,
      content: turn.final_response,
      output_kind: 'final',
      occurred_at: turn.completed_at ?? turn.started_at,
    }, timeline.startedAt)
  }
  return timeline
}

/**
 * Several actions published as one (`dispatchMany`). The map of turns the first
 * one made has not been seen by anybody yet, so the next ones write on it: with
 * many conversations answering at once, copying every turn of all of them for
 * each word was most of the work.
 */
export interface TimelineBatch {
  timelines?: Record<string, TurnTimeline>
}

function withTurn(timelines: Record<string, TurnTimeline>, turn: TurnTimeline, batch: TimelineBatch | undefined): Record<string, TurnTimeline> {
  if (batch && batch.timelines === timelines) {
    timelines[turn.turnId] = turn
    return timelines
  }
  const next = { ...timelines, [turn.turnId]: turn }
  if (batch) batch.timelines = next
  return next
}

export function turnTimelineReducer(state: TurnTimelineState, action: TimelineAction, batch?: TimelineBatch): TurnTimelineState {
  if (action.type === 'message/sent') {
    return {
      ...state,
      threads: {
        ...state.threads,
        [action.sessionId]: [...(state.threads[action.sessionId] ?? []), action.message],
      },
    }
  }
  if (action.type === 'busy/set') {
    return { ...state, busySessions: busyCopy(state.busySessions, action.sessionId, action.busy) }
  }
  if (action.type === 'history/loaded') {
    const live = state.threads[action.sessionId] ?? []
    const ids = new Set(action.messages.map((message) => message.id))
    return {
      ...state,
      threads: {
        ...state.threads,
        [action.sessionId]: [...action.messages, ...live.filter((message) => !ids.has(message.id))],
      },
    }
  }
  if (action.type === 'history/prepended') {
    const thread = state.threads[action.sessionId] ?? []
    const ids = new Set(thread.map((message) => message.id))
    return {
      ...state,
      threads: {
        ...state.threads,
        [action.sessionId]: [...action.messages.filter((message) => !ids.has(message.id)), ...thread],
      },
    }
  }
  if (action.type === 'timeline/loaded') {
    const timelines = { ...state.timelines }
    // Answered in another window without this one hearing it.
    const settled = new Set<string>()
    for (const row of action.turns) {
      const incoming = normalizePersistedTurn(row)
      for (const item of incoming.items) if (settledRequest(item)) settled.add(item.approvalId)
      const current = timelines[incoming.turnId]
      if (!current) timelines[incoming.turnId] = incoming
      else {
        const incomingTerminal = incoming.status !== 'running'
        let merged = {
          ...incoming,
          ...current,
          status: incomingTerminal ? incoming.status : current.status,
          completedAt: incomingTerminal ? incoming.completedAt : current.completedAt,
          terminalSeq: current.terminalSeq ?? incoming.terminalSeq,
          error: incomingTerminal ? incoming.error : current.error,
          errorDetails: incomingTerminal ? incoming.errorDetails : current.errorDetails,
          errorCode: incomingTerminal ? incoming.errorCode : current.errorCode,
          errorRetryable: incomingTerminal ? incoming.errorRetryable : current.errorRetryable,
          stopReason: incomingTerminal ? incoming.stopReason : current.stopReason,
          cut: incomingTerminal ? incoming.cut : current.cut,
          items: incoming.items,
          usage: (newestUsage(current.usage, incoming.usage)?.revision ?? 0) > 0
            ? newestUsage(current.usage, incoming.usage)
            : legacyTokenUsage({ ...incoming.legacyUsage, ...current.legacyUsage }),
          legacyUsage: { ...incoming.legacyUsage, ...current.legacyUsage },
        }
        for (const item of current.items) {
          const existing = merged.items.findIndex((value) => value.id === item.id)
          merged.items = existing >= 0
            ? merged.items.map((value, index) => index !== existing || (settledRequest(value) && !settledRequest(item)) ? value : { ...value, ...item } as TimelineItem)
            : [...merged.items, item]
        }
        merged.items.sort((a, b) => a.activitySeq - b.activitySeq)
        timelines[incoming.turnId] = merged
      }
    }
    const busySessions = new Set(state.busySessions)
    for (const row of action.turns) {
      if (!Object.values(timelines).some((turn) => turn.sessionId === row.session_id &&
        ['running', 'approval', 'cancelling'].includes(turn.status))) busySessions.delete(row.session_id)
    }
    return withoutApprovals({ ...state, timelines, busySessions }, settled)
  }
  if (action.type === 'turn/ack') {
    const current = state.timelines[action.turnId] ?? defaultTimeline(action.turnId, action.sessionId, action.now)
    const thread = state.threads[action.sessionId] ?? []
    let bound = false
    const threads = {
      ...state.threads,
      [action.sessionId]: thread.map((message, index) => {
        if (bound || message.role !== 'user' || message.turnId) return message
        if (thread.slice(index + 1).some((later) => later.role === 'user' && !later.turnId)) return message
        bound = true
        return { ...message, turnId: action.turnId }
      }),
    }
    const user = threads[action.sessionId].find((message) => message.turnId === action.turnId)?.content ?? ''
    return {
      ...state,
      threads,
      timelines: { ...state.timelines, [action.turnId]: { ...current, userMessage: current.userMessage || user } },
      busySessions: busyCopy(state.busySessions, action.sessionId, true),
    }
  }
  if (action.type === 'steer/sent') {
    const timeline = state.timelines[action.turnId] ?? defaultTimeline(action.turnId, action.sessionId, action.now)
    const id = `steer:${action.steerId}`
    // `steer.applied` pudo llegar antes que la respuesta del comando.
    if (timeline.items.some((item) => item.id === id)) return state
    const item: TimelineItem = {
      id,
      type: 'steer',
      activitySeq: Number.MAX_SAFE_INTEGER,
      occurredAt: action.now,
      steerId: action.steerId,
      content: action.content,
      status: 'pending',
      ...(action.interrupted ? { interrupted: true } : {}),
    }
    return { ...state, timelines: { ...state.timelines, [action.turnId]: { ...timeline, items: [...timeline.items, item] } } }
  }
  if (action.type === 'turn/cancelling' || action.type === 'turn/uncancelled') {
    const cancelling = action.type === 'turn/cancelling'
    const turn = state.timelines[action.turnId]
    if (!turn || !(cancelling ? ['running', 'approval'] : ['cancelling']).includes(turn.status)) return state
    // What it was waiting for is not to be answered while it stops.
    const request = cancelling ? 'resolving' : 'pending'
    const approvals = state.approvals.map((item) => item.turn_id === turn.turnId && item.status !== request ? { ...item, status: request } as const : item)
    const status = cancelling ? 'cancelling' : approvals.some((item) => item.turn_id === turn.turnId) ? 'approval' : 'running'
    return {
      ...state,
      timelines: { ...state.timelines, [turn.turnId]: { ...turn, status, items: withApprovalStatus(turn.items, null, request) } },
      approvals,
    }
  }
  if (action.type === 'approval/resolving' || action.type === 'approval/pending') {
    const status = action.type === 'approval/resolving' ? 'resolving' : 'pending'
    let timelines = state.timelines
    for (const [turnId, timeline] of Object.entries(state.timelines)) {
      const items = withApprovalStatus(timeline.items, action.approvalId, status)
      if (items !== timeline.items) timelines = { ...timelines, [turnId]: { ...timeline, items } }
    }
    const approvals = state.approvals.map((item) => (item.approval_id === action.approvalId ? { ...item, status } as const : item))
    return { ...state, timelines, approvals }
  }
  if (action.type === 'approvals/restored') {
    const known = new Set(state.approvals.map((item) => item.approval_id))
    const added: PendingApproval[] = []
    for (const raw of action.approvals) {
      if (!raw || typeof raw !== 'object') continue
      const card = raw as Record<string, unknown>
      const approvalId = text(card.approval_id)
      const sessionId = text(card.session_id)
      if (!approvalId || !sessionId || known.has(approvalId)) continue
      known.add(approvalId)
      added.push(pendingApproval(card))
    }
    return added.length === 0 ? state : { ...state, approvals: [...state.approvals, ...added] }
  }
  if (action.type === 'approvals/gone') return withoutApprovals(state, new Set(action.approvalIds))
  if (action.type === 'snapshot/restored') {
    const snapshot = action.snapshot && typeof action.snapshot === 'object'
      ? action.snapshot as Record<string, unknown>
      : {}
    const active = Array.isArray(snapshot.active_turns) ? snapshot.active_turns : []
    let next = state
    for (const raw of active) {
      if (!raw || typeof raw !== 'object') continue
      const turn = raw as Record<string, unknown>
      const turnId = text(turn.turn_id)
      const sessionId = text(turn.session_id)
      if (!turnId || !sessionId) continue
      let timeline = next.timelines[turnId] ?? defaultTimeline(turnId, sessionId, action.now)
      timeline = {
        ...timeline,
        status: terminalStatus(`turn.${turn.status}`) ??
          (['completed', 'failed', 'cancelled', 'stopped'].includes(timeline.status)
            ? timeline.status : turn.status === 'cancelling' ? 'cancelling' : 'running'),
        mode: text(turn.mode) || timeline.mode,
        startedAt: parseTime(turn.started_at, timeline.startedAt),
      }
      const items = Array.isArray(turn.items) ? turn.items : Array.isArray(turn.activities) ? turn.activities : []
      for (const value of items) {
        if (!value || typeof value !== 'object') continue
        const payload = value as Record<string, unknown>
        timeline = mergeIntoTimeline(timeline, text(payload.event), payload, action.now)
      }
      next = {
        ...next,
        timelines: { ...next.timelines, [turnId]: timeline },
        busySessions: busyCopy(next.busySessions, sessionId, sessionStaysBusy(next.timelines, next.busySessions, sessionId, turnId, timeline)),
      }
    }
    return next
  }

  const { event, payload } = action.event
  const turnId = text(payload.turn_id)
  const sessionId = text(payload.session_id)
  if (!turnId || !sessionId) return state
  // Una resolución de memoria puede citar un turno que esta ventana no cargó:
  // no debe crear un turno fantasma «en curso».
  if (event.startsWith('memory.') && !state.timelines[turnId] && event !== 'memory.candidate.created' && event !== 'memory.remembered') return state
  if (event === 'skill.proposal.resolved' && !state.timelines[turnId]) return state
  if (event === 'instructions.proposal.resolved' && !state.timelines[turnId]) return state
  let timeline = state.timelines[turnId] ?? defaultTimeline(turnId, sessionId, action.now)
  if (event === 'turn.started') {
    timeline = {
      ...timeline,
      mode: text(payload.mode) || timeline.mode,
      status: 'running',
      startedAt: parseTime(payload.occurred_at, timeline.startedAt),
      userMessage: text(payload.message) || timeline.userMessage,
      origin: originOf(payload.origin) ?? timeline.origin,
    }
  } else {
    const terminal = terminalStatus(event)
    if (terminal) {
      const content = text(payload.content)
      if (content && !timeline.items.some((item) => item.type === 'model' && item.outputKind === 'final')) {
        timeline = mergeIntoTimeline(timeline, 'model.content.completed', {
          ...payload,
          model_call_id: payload.model_call_id || 'legacy-final',
          content,
          output_kind: 'final',
        }, action.now)
      }
      timeline = {
        ...timeline,
        status: terminal,
        completedAt: parseTime(payload.occurred_at, action.now),
        terminalSeq: typeof payload.seq === 'number' ? payload.seq : timeline.terminalSeq,
        error: event === 'turn.failed' ? errorMessage(payload.error) : timeline.error,
        errorCode: event === 'turn.failed' ? errorCode(payload.error) : timeline.errorCode,
        errorRetryable: event === 'turn.failed' ? errorRetryable(payload.error) : timeline.errorRetryable,
        errorDetails: event === 'turn.failed' && payload.error && typeof payload.error === 'object' ? (payload.error as { details?: Record<string, unknown> }).details : timeline.errorDetails,
        cut: event === 'turn.completed' ? (text(payload.kind) === 'truncated' || undefined) : timeline.cut,
        stopReason: event === 'turn.stopped' ? stopReasonOf(payload) : timeline.stopReason,
      }
    } else if (event === 'steer.returned') {
      // Lo que el turno no llegó a leer vuelve al compositor (useTurnRuntime).
      timeline = { ...timeline, items: timeline.items.filter((item) => item.type !== 'steer' || item.status !== 'pending') }
    } else if (event === 'steer.cancelled') {
      // Borrado antes de que Rinari lo leyera (#54).
      timeline = { ...timeline, items: timeline.items.filter((item) => item.id !== `steer:${text(payload.steer_id)}`) }
    } else if (event === 'steer.updated') {
      // Editado antes de que Rinari lo leyera (#54), o adelantado con «Enviar
      // ahora» (P7): entonces corta el paso y la burbuja lo dice.
      timeline = {
        ...timeline,
        items: timeline.items.map((item) => item.type === 'steer' && item.id === `steer:${text(payload.steer_id)}` && item.status === 'pending'
          ? { ...item, content: text(payload.message) || item.content, ...(payload.interrupt === true ? { interrupted: true } : {}) }
          : item),
      }
    } else {
      timeline = mergeIntoTimeline(timeline, event, payload, action.now)
      if (event === 'approval.requested' && ['running', 'approval'].includes(timeline.status)) timeline = { ...timeline, status: 'approval' }
      if ((event === 'approval.resolved' || event === 'approval.expired') && timeline.status === 'approval') {
        timeline = { ...timeline, status: 'running' }
      }
    }
  }
  const approvals: PendingApproval[] = event === 'approval.requested'
    ? [
        ...state.approvals.filter((item) => item.approval_id !== text(payload.approval_id)),
        pendingApproval(payload),
      ]
    : event === 'approval.resolved' || event === 'approval.expired'
      ? state.approvals.filter((item) => item.approval_id !== text(payload.approval_id))
      : state.approvals
  const busySessions = busyCopy(state.busySessions, sessionId, sessionStaysBusy(state.timelines, state.busySessions, sessionId, turnId, timeline))
  return { ...state, timelines: withTurn(state.timelines, timeline, batch), busySessions, approvals }
}

export function engineEventAction(event: EngineEventMsg, now = Date.now()): TimelineAction | null {
  if (!event?.event || !event.payload) return null
  const relevant =
    event.event === 'usage.updated' ||
    event.event.startsWith('turn.') ||
    event.event.startsWith('model.') ||
    event.event.startsWith('tool.') ||
    event.event.startsWith('vision.') ||
    event.event.startsWith('question.') ||
    event.event.startsWith('approval.') ||
    event.event.startsWith('governor.') ||
    event.event.startsWith('agent.') ||
    event.event.startsWith('verification.') ||
    event.event.startsWith('steer.') ||
    event.event.startsWith('memory.') ||
    event.event === 'skill.proposed' ||
    event.event === 'skill.proposal.resolved' ||
    event.event === 'instructions.proposed' ||
    event.event === 'instructions.proposal.resolved' ||
    event.event === 'provider.reasoning.dropped' ||
    event.event === 'model.fallback' ||
    event.event === 'provider.protocol.learned' ||
    event.event === 'file.presented' ||
    event.event === 'speech.setup_needed'
  return relevant ? { type: 'engine/event', event, now } : null
}
