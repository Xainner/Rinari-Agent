/**
 * El orbe: Presencia en el escritorio (idea-orbe.md §3, plan 0.4.6 §8).
 *
 * Tres partes y un contrato:
 * - el renderer principal sabe en qué anda Presencia y publica una vista;
 * - main tiene la ventana del orbe, la coloca y la esconde;
 * - la página del orbe solo dibuja esa vista y devuelve lo que el dueño hizo.
 *
 * La página del orbe no habla con el Engine: lo que el dueño escribe, detiene
 * o aprueba vuelve al renderer principal, que lo hace con la misma lógica que
 * el chat. Así hay un solo lugar que decide.
 *
 * Todo lo que cruza por IPC se valida aquí, en ejecución, con techos.
 */

/**
 * Mismo código que `ValidationError` de `validation.ts` (BAD_REQUEST), pero
 * sin arrastrar sus dependencias de Node: este archivo lo leen también las
 * páginas del renderer.
 */
class ValidationError extends Error {
  readonly code = 'BAD_REQUEST'
}

/** Los estados de los bocetos aprobados; escuchando y hablando llegan con la voz. */
export const ORB_STATES = [
  'idle',
  'thinking',
  'working',
  'hands',
  'message',
  'approval',
  'error',
  'paused',
  'listening',
  'speaking',
] as const
export type OrbState = (typeof ORB_STATES)[number]

/** La llamada de voz con Presencia: no se puede, se puede o está en curso. */
export type OrbCall = 'off' | 'ready' | 'live'

/**
 * Una aprobación con lo justo para decidir desde la burbuja: la de Presencia
 * o, si ella no espera nada, la de un chat (`chat`, su título).
 */
export interface OrbApproval {
  id: string
  title: string
  target: string | null
  risk: string
  chat?: string | null
  /** La conversación del chat, para «Más opciones». */
  session_id?: string | null
}

/**
 * Una pregunta que espera al dueño (`user.ask`), de Presencia o de un chat.
 * Con `options`, se contesta con un toque desde la burbuja; sin ellas (varias
 * preguntas, varias respuestas o texto libre), «Responder» abre esa conversación.
 */
export interface OrbPick {
  id: string
  session_id: string
  title: string
  chat: string | null
  options: string[]
}

export interface OrbView {
  /** Presencia está encendida: sin ella no hay orbe. */
  presence: boolean
  state: OrbState
  /** La píldora: la acción en curso, el aviso o el error. */
  pill: string | null
  /** El último intercambio, para la burbuja. */
  ask: string | null
  reply: string | null
  /** Hay un turno en curso: la burbuja ofrece «Detener». */
  busy: boolean
  approval: OrbApproval | null
  /** Le hizo una pregunta (`user.ask`): se responde en la app, la burbuja la nombra. */
  question: string | null
  /** La pregunta que espera, para contestarla desde la burbuja. Sin el campo, ninguna. */
  pick?: OrbPick | null
  /** Un aviso pasajero del renderer principal (no se pudo enviar). */
  notice: string | null
  lang: 'es' | 'en'
  /** «Reducir animaciones» de la app. */
  calm: boolean
  /** El dictado está listo (modelo descargado): la burbuja ofrece el micrófono. */
  dictation: boolean
  /** La conversación por voz con ella: la burbuja ofrece llamar o colgar. Sin el campo, 'off'. */
  call?: OrbCall
  /** «Oye Rinari» está escuchando: el orbe lleva un punto. Sin el campo, no. */
  wake?: boolean
  /**
   * El último envío de la burbuja que no salió (su `id`): lo escrito vuelve a
   * la caja. Sin el campo, ninguno.
   */
  returned?: string
}

/** Un archivo arrastrado o pegado en la burbuja. */
export interface OrbFile {
  name: string
  /** Ruta real si vino del equipo; sin ruta (una imagen pegada) viaja como data URL. */
  path: string | null
  mime: string | null
  size: number
  dataUrl: string | null
}

export type OrbDecision = 'allow_once' | 'deny'

export type OrbAction =
  /** `id`: para devolver lo escrito a la caja si no sale. */
  | { kind: 'send'; text: string; files: OrbFile[]; id?: string }
  | { kind: 'stop' }
  | { kind: 'approval'; id: string; decision: OrbDecision }
  /** Contestar una pregunta con una de sus opciones. */
  | { kind: 'answer'; id: string; option: string }
  /** Abrir la conversación de Presencia (o la de `sessionId`) en la ventana principal. */
  | { kind: 'open'; sessionId?: string }
  /** La burbuja se abrió: lo que había por leer ya se vio. */
  | { kind: 'seen' }
  /** Dictado: el audio grabado (WAV en base64) para pasarlo a texto. */
  | { kind: 'transcribe'; id: string; audio: string }
  /** Llamar a Presencia por voz, o colgar si ya hay llamada con ella. */
  | { kind: 'call' }

/** La respuesta del dictado, del renderer principal a la burbuja. */
export interface OrbTranscript {
  id: string
  text: string | null
  error: string | null
}

/** Dónde queda el orbe dentro de la ventana cuando la burbuja está abierta. */
export type OrbAnchor = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export interface OrbLayout {
  expanded: boolean
  anchor: OrbAnchor
}

/** Ajustes → Presencia: mostrar el orbe y el estado del atajo global. */
export interface OrbSettings {
  shown: boolean
  shortcut: string
  /** `false`: otro programa ya usa el atajo y Windows no lo cedió. */
  shortcutReady: boolean
}

export type OrbDrag = 'start' | 'move' | 'end'

/**
 * Canales de la página del orbe. Son suyos: el renderer principal no los
 * puede usar, y ella no puede usar los de él (cada uno con su registro).
 */
export const ORB_CHANNEL = {
  ready: 'rinari-orb:ready',
  /** Clic en el orbe: abre o recoge la burbuja. */
  toggle: 'rinari-orb:toggle',
  collapse: 'rinari-orb:collapse',
  drag: 'rinari-orb:drag',
  /** Sobre lo transparente el mouse pasa a lo de debajo; sobre el orbe o la burbuja, no. */
  passthrough: 'rinari-orb:passthrough',
  action: 'rinari-orb:action',
  /** Clic derecho sobre el orbe: main abre su menú («Ocultar por ahora», «Ajustes del orbe»). */
  menu: 'rinari-orb:menu',
} as const

export const ORB_PUSH = {
  view: 'rinari-orb:push.view',
  layout: 'rinari-orb:push.layout',
  /** El atajo global abrió la burbuja: el foco va a la caja de texto. */
  focus: 'rinari-orb:push.focus',
  transcript: 'rinari-orb:push.transcript',
} as const

// -- techos -------------------------------------------------------------------

const MAX_TEXT = 2_000
const MAX_MESSAGE = 100_000
const MAX_FILES = 10
const MAX_PICK_OPTIONS = 6
/** Una imagen pegada sin ruta: el mismo límite que el composer (#57). */
export const MAX_ORB_INLINE_BYTES = 6 * 1024 * 1024
/** Unos tres minutos de voz a 16 kHz en WAV, en base64. */
const MAX_AUDIO = 8 * 1024 * 1024

const object = (value: unknown, field: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError(`${field} must be an object`)
  return value as Record<string, unknown>
}

const text = (value: unknown, field: string, max: number): string => {
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`)
  if (value.length > max) throw new ValidationError(`${field} is too long`)
  return value
}

const optionalText = (value: unknown, field: string, max: number): string | null =>
  value === null || value === undefined ? null : text(value, field, max)

const flag = (value: unknown, field: string): boolean => {
  if (typeof value !== 'boolean') throw new ValidationError(`${field} must be a boolean`)
  return value
}

/** Lo que publica el renderer principal. Sobra o falta algo: se rechaza. */
export function assertOrbView(value: unknown): OrbView {
  const raw = object(value, 'orb view')
  const state = raw.state
  if (!ORB_STATES.includes(state as OrbState)) throw new ValidationError('orb state is unknown')
  const lang = raw.lang === 'en' ? 'en' : raw.lang === 'es' ? 'es' : null
  if (!lang) throw new ValidationError('orb lang must be es or en')
  let approval: OrbApproval | null = null
  if (raw.approval !== null && raw.approval !== undefined) {
    const item = object(raw.approval, 'approval')
    approval = {
      id: text(item.id, 'approval.id', 256),
      title: text(item.title, 'approval.title', MAX_TEXT),
      target: optionalText(item.target, 'approval.target', MAX_TEXT),
      risk: text(item.risk, 'approval.risk', 64),
      chat: optionalText(item.chat, 'approval.chat', MAX_TEXT),
      session_id: optionalText(item.session_id, 'approval.session_id', 256),
    }
  }
  let pick: OrbPick | null = null
  if (raw.pick !== null && raw.pick !== undefined) {
    const item = object(raw.pick, 'pick')
    const options = item.options
    if (!Array.isArray(options) || options.length > MAX_PICK_OPTIONS) throw new ValidationError(`pick.options must be a list of at most ${MAX_PICK_OPTIONS}`)
    pick = {
      id: text(item.id, 'pick.id', 256),
      session_id: text(item.session_id, 'pick.session_id', 256),
      title: text(item.title, 'pick.title', MAX_TEXT),
      chat: optionalText(item.chat, 'pick.chat', MAX_TEXT),
      options: options.map((option, index) => text(option, `pick.options[${index}]`, 200)),
    }
  }
  return {
    presence: flag(raw.presence, 'presence'),
    state: state as OrbState,
    pill: optionalText(raw.pill, 'pill', MAX_TEXT),
    ask: optionalText(raw.ask, 'ask', MAX_TEXT),
    reply: optionalText(raw.reply, 'reply', MAX_TEXT),
    busy: flag(raw.busy, 'busy'),
    approval,
    question: optionalText(raw.question, 'question', MAX_TEXT),
    pick,
    notice: optionalText(raw.notice, 'notice', MAX_TEXT),
    lang,
    calm: flag(raw.calm, 'calm'),
    dictation: flag(raw.dictation, 'dictation'),
    call: orbCall(raw.call),
    wake: raw.wake === undefined ? false : flag(raw.wake, 'wake'),
    ...(raw.returned === undefined || raw.returned === null ? {} : { returned: text(raw.returned, 'returned', 128) }),
  }
}

function orbCall(value: unknown): OrbCall {
  if (value === undefined) return 'off'
  if (value === 'off' || value === 'ready' || value === 'live') return value
  throw new ValidationError('call must be off, ready or live')
}

function assertOrbFile(value: unknown): OrbFile {
  const raw = object(value, 'file')
  const size = raw.size
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) throw new ValidationError('file.size must be a number')
  const file: OrbFile = {
    name: text(raw.name, 'file.name', 512),
    path: optionalText(raw.path, 'file.path', 4096),
    mime: optionalText(raw.mime, 'file.mime', 256),
    size,
    dataUrl: optionalText(raw.dataUrl, 'file.dataUrl', Math.ceil((MAX_ORB_INLINE_BYTES * 4) / 3) + 256),
  }
  if (!file.path && !file.dataUrl) throw new ValidationError('a file needs a path or its data')
  if (file.dataUrl && !file.dataUrl.startsWith('data:')) throw new ValidationError('file.dataUrl must be a data URL')
  return file
}

/** Lo que hizo el dueño en el orbe. Solo las acciones conocidas, con sus campos. */
export function assertOrbAction(value: unknown): OrbAction {
  const raw = object(value, 'orb action')
  switch (raw.kind) {
    case 'send': {
      const files = raw.files ?? []
      if (!Array.isArray(files) || files.length > MAX_FILES) throw new ValidationError(`files must be a list of at most ${MAX_FILES}`)
      const action: OrbAction = {
        kind: 'send',
        text: text(raw.text, 'text', MAX_MESSAGE),
        files: files.map(assertOrbFile),
        ...(raw.id === undefined ? {} : { id: text(raw.id, 'id', 128) }),
      }
      if (action.text.trim() === '' && action.files.length === 0) throw new ValidationError('nothing to send')
      return action
    }
    case 'stop':
    case 'seen':
    case 'call':
      return { kind: raw.kind }
    case 'open':
      return raw.sessionId === undefined ? { kind: 'open' } : { kind: 'open', sessionId: text(raw.sessionId, 'sessionId', 256) }
    case 'answer':
      return { kind: 'answer', id: text(raw.id, 'id', 256), option: text(raw.option, 'option', 200) }
    case 'approval': {
      if (raw.decision !== 'allow_once' && raw.decision !== 'deny') throw new ValidationError('decision must be allow_once or deny')
      return { kind: 'approval', id: text(raw.id, 'id', 256), decision: raw.decision }
    }
    case 'transcribe':
      return { kind: 'transcribe', id: text(raw.id, 'id', 128), audio: text(raw.audio, 'audio', MAX_AUDIO) }
    default:
      throw new ValidationError('unknown orb action')
  }
}

export function assertOrbTranscript(value: unknown): OrbTranscript {
  const raw = object(value, 'transcript')
  return {
    id: text(raw.id, 'id', 128),
    text: optionalText(raw.text, 'text', MAX_MESSAGE),
    error: optionalText(raw.error, 'error', MAX_TEXT),
  }
}

export function assertOrbDrag(value: unknown): OrbDrag {
  if (value !== 'start' && value !== 'move' && value !== 'end') throw new ValidationError('drag must be start, move or end')
  return value
}

/** Mismo estado visible: no hace falta repintar ni cruzar IPC. */
export function sameOrbView(a: OrbView | null, b: OrbView | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
