import type { ChatMessage, PendingApproval, TurnStopReason } from '../../types'
import type { MessageOrigin, TimelineTurn } from '../../services/engine'
import type { TurnChangedFile } from '../../services/engine'

export type TimelineStatus =
  | 'running'
  | 'approval'
  | 'cancelling'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'stopped'

interface TimelineItemBase {
  id: string
  type: 'model' | 'tool' | 'approval' | 'agent' | 'context' | 'verification' | 'changeset' | 'system' | 'question' | 'vision' | 'steer' | 'memory' | 'skill' | 'instructions' | 'present'
  activitySeq: number
  occurredAt: number
}

export interface ModelTimelineItem extends TimelineItemBase {
  type: 'model'
  modelCallId: string
  status: 'thinking' | 'streaming' | 'completed' | 'failed'
  content: string
  outputKind?: 'progress' | 'final'
  model?: string
  durationMs?: number
  /** `model.changed`: este es el primer texto de otro modelo que el anterior que escribió. */
  modelChange?: ModelChange
  /** `model.retrying`: la llamada falló de forma transitoria y se repite. */
  retry?: ModelRetry
  /** `model.tool_input`: lo que lleva escrito de una llamada a herramienta larga (F26). */
  toolInput?: { tool: string; chars: number; path?: string }
  /** `model.reasoning`: cuánto lleva pensando y la última línea (auditoría 2026-11 C4). */
  reasoning?: { chars: number; tail?: string }
  /** `turn.finish` (plan 0.4.6 §7.2): lo que quedó abierto, cada cosa con su motivo. */
  left?: LeftItem[]
}

/** Algo que la respuesta deja abierto: qué y por qué (`turn.finish`). */
export interface LeftItem {
  what: string
  why: string
}

export interface ModelRetry {
  attempt: number
  maxAttempts: number
  /** SERVER_ERROR, RATE_LIMIT, TIMEOUT, STREAM_INTERRUPTED, NETWORK… */
  reason: string
  /** Cuándo sale el reintento (ms), si el Engine dijo la espera: la cuenta atrás. */
  retryAt?: number
}

/** Un modelo tal como se llamaba cuando el Engine registró el cambio. */
export interface ModelLabel {
  modelId: string
  alias?: string
  providerModelId?: string
  providerAlias?: string
}

export interface ModelChange {
  /** Sin nombre si el modelo anterior ya no existe y nunca se registró. */
  previous: ModelLabel
  next: ModelLabel
}

export interface ToolTimelineItem extends TimelineItemBase {
  type: 'tool'
  toolCallId: string
  tool: string
  modelCallId?: string
  status: 'requested' | 'running' | 'completed' | 'failed' | 'cancelled'
  filePath?: string
  arguments?: string
  result?: string
  error?: string
  /** El código del fallo (`NOT_FOUND`, `TIMEOUT`…): la causa se dice en el idioma de la app (#68). */
  errorCode?: string
  durationMs?: number
  presentation?: ToolPresentation
}

export interface ToolPresentation {
  file_paths?: string[]
  kind: 'command' | 'tool' | 'image'
  image?: import('../../types/protocol.generated').ViewedImage
  tool?: string
  status?: 'success' | 'failed' | 'running'
  stderr_warning?: boolean
  command?: string | string[]
  cwd?: string
  exit_code?: number | null
  stdout?: string
  stderr?: string
  running?: boolean
  truncated?: boolean
  /** The history page cut this output; `session.tool.output` has it whole (#91). */
  page_truncated?: boolean
  /** The persisted full-capture artifact reached its hard byte limit. */
  capture_truncated?: boolean
  artifacts?: string[]
  stream_sequences?: Record<string, number>
  /**
   * La última línea en vivo de una herramienta en curso (`stream: "status"`):
   * no es salida, solo dice qué espera. Hoy, las manos esperando a que el
   * dueño suelte el mouse (CU-2).
   */
  live?: string
  data?: unknown
  error?: { code?: string; message?: string; retryable?: boolean }
}

export interface ApprovalTimelineItem extends TimelineItemBase {
  type: 'approval'
  approvalId: string
  status: 'pending' | 'resolving' | 'allowed' | 'denied' | 'expired'
  capability: string
  target?: string
  risk: string
  description: string
  decision?: string
  choices?: string[]
  ruleId?: string
  reusable?: boolean
  /**
   * Dónde queda «Siempre…»: este proyecto, todos los chats sueltos o (una
   * herramienta de un conector, `mcp_tool_permissions_v1`) esa herramienta con
   * su servidor, en cualquier conversación.
   */
  grantScope?: 'project' | 'chats' | 'mcp_tool'
  /** Lo que cubre dejarlo permitido, si es menos que la regla (`grant_binding_v1`): `send|outlook`, o las carpetas, una por línea. */
  grantTarget?: string
  /** Dejarlo permitido cubre solo lo que muestra la tarjeta (`binding_mode: exact`). */
  exact?: boolean
  /**
   * Por qué se cerró sin tu respuesta: `permission_changed` (los permisos nuevos no lo dejan, `permission_live_v1`),
   * `timeout` (nadie contestó a tiempo) o `turn_cancelled` (se detuvo quien lo pedía).
   */
  reason?: string
  /** Cuándo caduca, en ms (auditoría 2026-11 A7): la tarjeta cuenta hacia atrás. */
  expiresAt?: number
  /** Caducó y el turno se quedó esperándote ahí (`approval_pause_v1`), en vez de seguir sin ese paso. */
  paused?: boolean
}

export interface ChangeSetTimelineItem extends TimelineItemBase {
  type: 'changeset'
  changesetId: string
  turnId: string
  status: 'active' | 'undoing' | 'undone' | 'partially_undone' | 'conflicted'
  additions: number
  deletions: number
  undoable: boolean
  attributionComplete: boolean
  warnings: string[]
  files: TurnChangedFile[]
}

export interface AgentTimelineItem extends TimelineItemBase {
  type: 'agent'
  agentId: string
  phase: 'started' | 'terminal'
  status: 'running' | 'completed' | 'failed'
  /** What the subagent reported of its own check (`validation_result`); `not_reported` is left unsaid. */
  validation?: 'passed' | 'failed'
  agent: string
  /** Apodo para mostrar (#73): «Vega». El id sigue siendo la clave. */
  nickname?: string
  objective?: string
  items?: TimelineItem[]
  summary?: string
  cwd?: string
  profile?: string
}

export interface ContextTimelineItem extends TimelineItemBase {
  sessionId?: string
  error?: string
  reason?: string
  /** Why a manual compaction changed nothing (`empty_history`, `only_latest_exchange`, `summary_not_smaller`). */
  skipReason?: string
  /** Falló, pero el turno siguió con todo el historial porque aún cabía (auditoría 2026-11 A5). */
  continued?: boolean
  /** The model chosen for summaries no longer exists: said by this one compaction. */
  summaryModelMissing?: boolean
  contextDetails?: Record<string, unknown>
    type: 'context'
    status: 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled'
  pressure?: number
}

export interface VerificationTimelineItem extends TimelineItemBase {
  type: 'verification'
  status: 'running' | 'completed' | 'failed'
  /** DONE | IMPLEMENTED_UNVERIFIED | PARTIAL | BLOCKED | FAILED (compuerta del Engine). */
  outcome?: string
  detail?: string
  /** Por qué la compuerta decidió eso, en palabras del Engine: se ven al abrir la fila. */
  reasons?: string[]
  /** Lo mismo como código y nombres, uno a uno con `reasons`, para decirlo en el idioma de la app (`verdictText.ts`). */
  details?: Array<{ code: string; items: string[] }>
}

export interface SystemTimelineItem extends TimelineItemBase {
  type: 'system'
  kind: 'turn_preparing' | 'governor' | 'terminal' | 'reasoning_dropped' | 'model_fallback' | 'fallback_skipped' | 'protocol_learned' | 'speech_setup'
  status?: string
  label?: string
  detail?: string
}

export interface QuestionTimelineItem extends TimelineItemBase {
  type: 'question'
  request: import('../../services/desktop').QuestionRequest
}

export interface VisionTimelineItem extends TimelineItemBase {
  generation?: Record<string, unknown>
  origin?: string
  messageRef?: string
  toolCallId?: string
  type: 'vision'
  status: 'preparing' | 'queued' | 'running' | 'partial' | 'completed' | 'failed' | 'cancelled'
  route: string
  modelId: string
  providerName: string
  modelName: string
  question: string
  analysis: string
  error?: string
  /** `without_images`: el modelo no ve imágenes y el turno siguió sin ellas. */
  fallback?: string
  /** Quién lo decidió (#14): `auto` (Rinari), `turn` (solo este turno), `owner`, `endpoint`. */
  markedBy?: string
  images: import('../../types/protocol.generated').ViewedImage[]
  cached: boolean
}

/**
 * Mensaje que enviaste mientras el turno corría. `pending` hasta que el
 * Engine lo pone en el historial (`steer.applied`), tras el paso en curso.
 */
export interface SteerTimelineItem extends TimelineItemBase {
  type: 'steer'
  steerId: string
  content: string
  status: 'pending' | 'applied'
  /** `coordinator`: una instrucción de Rinari a un subagente (#25). */
  source?: string
  /** La instrucción volvió a poner en marcha a un subagente que ya había terminado. */
  followUp?: boolean
  /** «Enviar ahora» (#31): cortó el paso en curso para leerse ya. */
  interrupted?: boolean
  /** `child_report` (#100): las hijas cuyo informe leyó la madre a mitad de turno, y lo que dijo cada una. */
  children?: string[]
  reports?: Record<string, string>
  /** `errand_report` (E6a): los encargos a otros entornos cuyo informe leyó, y dónde se hizo cada uno. */
  errands?: string[]
  /** `chat_report` (plan 0.4.6 §9.2): los chats que Presencia vigilaba cuyo informe leyó. */
  chats?: string[]
  /** Quién lo escribió cuando no fue el dueño: la conversación madre (`parent`) o Presencia (`presence`). */
  parentSessionId?: string
  presenceSessionId?: string
  environments?: Record<string, string>
  /** Los archivos que cambió cada encargo allí (D20). */
  reportFiles?: Record<string, string[]>
}

/**
 * Memoria dentro del turno: una propuesta de Rinari (`memory.candidate.*`,
 * modo «Preguntar») o algo que ya guardó sola (`memory.remembered`, modo
 * «Automático»). Se muestra fuera de la actividad plegada.
 */
export interface MemoryTimelineItem extends TimelineItemBase {
  type: 'memory'
  memoryEvent: 'candidate' | 'remembered'
  candidateId?: string
  memoryId?: string
  topic: string
  text: string
  kind?: string
  scope?: string
  reason?: string
  sensitive?: boolean
  /** Recuerdos: dónde quedó (#75), para decirlo y ofrecer «Mover». */
  place?: string
  placeRef?: string
  /** Propuestas: `pending` hasta `memory.candidate.resolved`. Recuerdos: `remembered`. */
  status: 'pending' | 'approved' | 'denied' | 'remembered'
}

/** Otra skill instalada que se parece a la propuesta, con el motivo del modelo. */
export interface SkillSimilar {
  name: string
  score?: number
  shared: string[]
  reason?: string
}

/**
 * Skill propuesta o guardada en este turno (`skill.proposed`), con su
 * resolución (`skill.proposal.resolved`). Se muestra fuera de la actividad.
 */
export interface SkillTimelineItem extends TimelineItemBase {
  type: 'skill'
  name: string
  /** `pending`: espera al dueño. `active`: ya guardada (pidió /learn o /lesson, o mejora una aprendida). */
  status: 'pending' | 'active' | 'approved' | 'rejected' | 'undone'
  version?: string
  previousVersion?: string
  update: boolean
  description: string
  similarTo: SkillSimilar[]
  replaces: string[]
  review?: string
  pendingReason?: string
  /** Lo que una fusión apagó (al aprobar) o volvió a encender (al deshacer). */
  turnedOff?: string[]
  turnedOn?: string[]
}

/** La propuesta de RINARI.md de `/init` (#81): nada se escribe sin «Guardar». */
export interface InstructionsTimelineItem extends TimelineItemBase {
  type: 'instructions'
  proposalId: string
  path: string
  content: string
  /** El RINARI.md que había, para ver los cambios; `null` si no existía. */
  previous: string | null
  summary: string
  reuses: string[]
  status: 'pending' | 'saved' | 'discarded'
}

/** Un archivo, carpeta o página que Rinari entregó con `file.present` (#35). */
export interface PresentedFile {
  kind: string
  name: string
  path?: string
  uri?: string
  url?: string
  mime?: string
  size_bytes?: number
  caption?: string
  entry_count?: number
  entries?: string[]
}

export interface PresentTimelineItem extends TimelineItemBase {
  type: 'present'
  files: PresentedFile[]
}

export type TimelineItem =
  | PresentTimelineItem
  | MemoryTimelineItem
  | SkillTimelineItem
  | InstructionsTimelineItem
  | SteerTimelineItem
  | VisionTimelineItem
  | QuestionTimelineItem
  | ModelTimelineItem
  | ToolTimelineItem
  | ApprovalTimelineItem
  | AgentTimelineItem
  | ContextTimelineItem
  | VerificationTimelineItem
  | ChangeSetTimelineItem
  | SystemTimelineItem

export interface TurnTimeline {
  usage?: import('../../types/protocol.generated').TurnTokenUsage
  /** Engine without turn aggregates: deduplicate reported calls locally. */
  legacyUsage?: Record<string, Record<string, unknown>>
  mode?: string | null
  turnId: string
  sessionId: string
  turnIndex?: number
  status: TimelineStatus
  startedAt: number
  completedAt?: number
  userMessage: string
  items: TimelineItem[]
  stopReason?: TurnStopReason
  /** G-1: terminó porque el modelo llegó a su límite de salida, no porque acabó. */
  cut?: boolean
  errorDetails?: Record<string, unknown>
  error?: string
  /** Código del error terminal (`PROVIDER_MODEL_FAILURE`…) y si se puede reintentar. */
  errorCode?: string
  errorRetryable?: boolean
  /** Procedencia del turno (peer / reenvío); `undefined` = petición del usuario. */
  origin?: MessageOrigin | null
  /** El `seq` de su evento final en la conversación: hasta ahí se lee (E5). */
  terminalSeq?: number
}

export interface TurnTimelineState {
  threads: Record<string, ChatMessage[]>
  timelines: Record<string, TurnTimeline>
  busySessions: Set<string>
  approvals: PendingApproval[]
}

export type PersistedTimelineTurn = TimelineTurn
