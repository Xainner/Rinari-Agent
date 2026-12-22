import { create } from 'zustand'
import { getProfileKey } from './profileKey'
import { useSessionReads, type ReadMarks } from './sessionReads'

/**
 * Registro local de **reconocimiento del usuario** sobre resultados de turno.
 * No es una segunda base de chat: guarda ids,
 * estados y tiempos, nunca contenido, rutas, tokens ni errores completos. La
 * proyección (qué turnos existen, qué terminaron) siempre puede reconstruirse
 * desde el timeline; aquí solo vive la voluntad "visto".
 *
 * Clave `rinari.board.attention.v1`, indexada por perfil local + home del
 * Engine (`<perfil>@<home_id>`, plan-boards C12) y sesión: otro home con la
 * misma instalación no comparte recibos. Lo guardado antes de conocer el home
 * (o por una versión anterior) lo adopta el primer home que llega.
 */
export const ATTENTION_STORAGE_KEY = 'rinari.board.attention.v1'
export const ATTENTION_SCHEMA_VERSION = 1 as const
export const ATTENTION_PERSIST_DEBOUNCE_MS = 250

export type TerminalOutcome = 'completed' | 'failed' | 'cancelled' | 'stopped'
export type ReceiptState = 'baseline' | 'unread' | 'seen'
export type TerminalSource = 'live' | 'history' | 'snapshot'

export interface TurnReadReceipt {
  turnId: string
  state: ReceiptState
  outcome: TerminalOutcome
  completedAt?: number
  /** Dedupe del *intento* de aviso; no acredita entrega. */
  notificationKey?: string
  /** Terminó con la ventana sin atención: al volver se lee con actividad o a los 3 s (#62). */
  away?: boolean
  /** El `seq` de su evento final en la conversación: hasta ahí se lee en el Engine (E5). */
  seq?: number
}

export interface SessionAttention {
  initialized: boolean
  /** Compatibilidad con layouts antiguos; nunca decide unread por desigualdad. */
  lastSeenTurnId: string | null
  /** Turnos activos vistos por este cliente: si terminan sin que lo veamos, quedan unread. */
  trackedActiveTurnIds: string[]
  turns: Record<string, TurnReadReceipt>
}

interface PersistedAttention {
  version: typeof ATTENTION_SCHEMA_VERSION
  profiles: Record<string, Record<string, SessionAttention>>
}

interface AttentionState {
  profileKey: string
  sessions: Record<string, SessionAttention>
  /** `null` = persistido; texto = último fallo (cuota, storage deshabilitado). */
  persistError: string | null
  /**
   * Primera observación de una sesión: el historial terminado es baseline.
   * `liveTerminalTurnIds` son terminales vistos en vivo durante esa carga: no
   * se degradan a baseline.
   */
  initializeSessionAttention: (
    sessionId: string,
    terminals: Array<{ turnId: string; outcome: TerminalOutcome; completedAt?: number; seq?: number }>,
    options?: { legacyLastSeenTurnId?: string | null; liveTerminalTurnIds?: string[] },
  ) => void
  trackActiveTurn: (sessionId: string, turnId: string) => void
  observeTerminal: (
    sessionId: string,
    turnId: string,
    outcome: TerminalOutcome,
    source: TerminalSource,
    completedAt?: number,
    options?: TerminalObservation,
  ) => void
  markTurnSeen: (sessionId: string, turnId: string) => void
  /** Este resultado y los anteriores de la sesión: ver uno posterior es haber pasado por ellos (#84). */
  markSeenThrough: (sessionId: string, turnId: string) => void
  /** «Marcar todo como leído»: los resultados de todas las sesiones (#84). */
  markAllSeen: () => void
  markSessionResultsSeen: (sessionId: string, turnIds: string[]) => void
  markAllBoardResultsSeen: (snapshot: Record<string, string[]>) => void
  /**
   * Las marcas del Engine de esa conversación cambiaron (E5): lo leído hasta
   * `readSeq` queda visto aquí, y un resultado posterior que solo se conocía
   * por la historia pasa a sin leer (sin aviso: no es un suceso nuevo).
   */
  followReadMarks: (sessionId: string, marks: ReadMarks) => void
  claimNotification: (sessionId: string, turnId: string, key: string) => boolean
  /** Solo ante eliminación autoritativa de la sesión (no al quitarla del layout). */
  forgetSession: (sessionId: string) => void
  /** Tests y recuperación: sustituye el estado del perfil actual. */
  hydrate: (sessions: Record<string, SessionAttention>) => void
  /** El `home_id` del hello: los recibos pasan a ser de ese home (C12). */
  setHomeId: (homeId: string | null) => void
}

export interface TerminalObservation {
  /** Sin bloque de resultado (solo compactó, o se detuvo sin escribir): nace visto (#84). */
  quiet?: boolean
  /** La ventana no tenía atención cuando terminó (#62). */
  away?: boolean
  /** El `seq` de su evento final (E5). */
  seq?: number
}

/** Para `followed` sin marcas: nada cambia salvo lo que ya diga el recibo. */
const NO_MARKS: ReadMarks = { readSeq: -1, resultSeq: -1, unread: true }

const OUTCOMES: readonly TerminalOutcome[] = ['completed', 'failed', 'cancelled', 'stopped']

export function emptySessionAttention(): SessionAttention {
  return { initialized: false, lastSeenTurnId: null, trackedActiveTurnIds: [], turns: {} }
}

function isOutcome(value: unknown): value is TerminalOutcome {
  return typeof value === 'string' && (OUTCOMES as readonly string[]).includes(value)
}

function sanitizeSession(input: unknown): SessionAttention | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const turns: Record<string, TurnReadReceipt> = {}
  if (raw.turns && typeof raw.turns === 'object') {
    for (const [turnId, value] of Object.entries(raw.turns as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || !turnId) continue
      const receipt = value as Record<string, unknown>
      const state = receipt.state
      if (state !== 'baseline' && state !== 'unread' && state !== 'seen') continue
      if (!isOutcome(receipt.outcome)) continue
      turns[turnId] = {
        turnId,
        state,
        outcome: receipt.outcome,
        completedAt: typeof receipt.completedAt === 'number' && Number.isFinite(receipt.completedAt) ? receipt.completedAt : undefined,
        notificationKey: typeof receipt.notificationKey === 'string' ? receipt.notificationKey : undefined,
        ...(receipt.away === true ? { away: true } : {}),
        ...(typeof receipt.seq === 'number' && Number.isInteger(receipt.seq) ? { seq: receipt.seq } : {}),
      }
    }
  }
  const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : [])
  return {
    initialized: raw.initialized === true,
    lastSeenTurnId: typeof raw.lastSeenTurnId === 'string' && raw.lastSeenTurnId ? raw.lastSeenTurnId : null,
    trackedActiveTurnIds: ids(raw.trackedActiveTurnIds),
    turns,
  }
}

function loadAll(): PersistedAttention {
  const empty: PersistedAttention = { version: ATTENTION_SCHEMA_VERSION, profiles: {} }
  if (typeof window === 'undefined') return empty
  try {
    const raw = window.localStorage.getItem(ATTENTION_STORAGE_KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || parsed.version !== ATTENTION_SCHEMA_VERSION) return empty
    const profiles: PersistedAttention['profiles'] = {}
    if (parsed.profiles && typeof parsed.profiles === 'object') {
      for (const [profile, sessions] of Object.entries(parsed.profiles as Record<string, unknown>)) {
        if (!sessions || typeof sessions !== 'object') continue
        const clean: Record<string, SessionAttention> = {}
        for (const [sessionId, value] of Object.entries(sessions as Record<string, unknown>)) {
          const session = sanitizeSession(value)
          if (session) clean[sessionId] = session
        }
        profiles[profile] = clean
      }
    }
    return { version: ATTENTION_SCHEMA_VERSION, profiles }
  } catch {
    return empty
  }
}

function loadProfile(profileKey: string): Record<string, SessionAttention> {
  return loadAll().profiles[profileKey] ?? {}
}

/** Lectura saneada del almacenamiento (arranque y tests). */
export function readPersistedAttention(profileKey: string): Record<string, SessionAttention> {
  return loadProfile(profileKey)
}

function withSession(
  state: AttentionState,
  sessionId: string,
  update: (session: SessionAttention) => SessionAttention | null,
): Partial<AttentionState> | AttentionState {
  const current = state.sessions[sessionId] ?? emptySessionAttention()
  const next = update(current)
  if (next === null || next === current) return state
  return { sessions: { ...state.sessions, [sessionId]: next } }
}

/**
 * Lo que dicen las marcas del Engine de un recibo con `seq` (E5): visto si se
 * leyó hasta él; sin leer si es un resultado posterior a lo leído; `null` si
 * no hay marcas o el recibo no sabe su `seq`.
 */
function engineSays(marks: ReadMarks | undefined, receipt: Pick<TurnReadReceipt, 'seq' | 'outcome'>): 'seen' | 'unread' | null {
  if (!marks || receipt.seq === undefined) return null
  if (receipt.seq <= marks.readSeq) return 'seen'
  if (receipt.seq <= marks.resultSeq && receipt.outcome !== 'cancelled') return 'unread'
  return null
}

function followed(session: SessionAttention, marks: ReadMarks): SessionAttention {
  let turns = session.turns
  for (const receipt of Object.values(session.turns)) {
    const says = engineSays(marks, receipt)
    let next: TurnReadReceipt | null = null
    if (receipt.state === 'unread' && (says === 'seen' || (says === null && !marks.unread))) next = { ...receipt, state: 'seen' }
    // Un resultado de antes que el Engine aún tiene sin leer (terminó lejos o
    // con la app cerrada): se marca sin leer, ya «avisado».
    else if (receipt.state === 'baseline' && says === 'unread') next = { ...receipt, state: 'unread', notificationKey: receipt.notificationKey ?? 'engine' }
    if (!next) continue
    if (turns === session.turns) turns = { ...turns }
    turns[receipt.turnId] = next
  }
  return turns === session.turns ? session : { ...session, turns }
}

function seen(session: SessionAttention, turnIds: Iterable<string>): SessionAttention {
  let turns = session.turns
  for (const turnId of turnIds) {
    const receipt = turns[turnId]
    if (!receipt || receipt.state === 'seen') continue
    if (turns === session.turns) turns = { ...turns }
    turns[turnId] = { ...receipt, state: 'seen' }
  }
  return turns === session.turns ? session : { ...session, turns }
}

export const useBoardAttentionStore = create<AttentionState>((set, get) => ({
  profileKey: typeof window === 'undefined' ? 'profile_test' : getProfileKey(),
  sessions: typeof window === 'undefined' ? {} : loadProfile(getProfileKey()),
  persistError: null,

  initializeSessionAttention: (sessionId, terminals, options = {}) => set((state) => withSession(state, sessionId, (session) => {
    if (session.initialized) return session
    const live = new Set(options.liveTerminalTurnIds ?? [])
    const marks = useSessionReads.getState().marks[sessionId]
    const turns: Record<string, TurnReadReceipt> = { ...session.turns }
    for (const terminal of terminals) {
      if (turns[terminal.turnId]) continue
      const tracked = session.trackedActiveTurnIds.includes(terminal.turnId)
      const isNew = live.has(terminal.turnId) || tracked
      // Con marcas del Engine, él dice qué está sin leer (E5).
      const says = engineSays(marks, terminal)
      turns[terminal.turnId] = {
        turnId: terminal.turnId,
        state: says === 'unread' ? 'unread' : says === 'seen' ? 'seen' : isNew ? (terminal.outcome === 'cancelled' ? 'seen' : 'unread') : 'baseline',
        outcome: terminal.outcome,
        completedAt: terminal.completedAt,
        ...(terminal.seq !== undefined ? { seq: terminal.seq } : {}),
        ...(says === 'unread' && !isNew ? { notificationKey: 'engine' } : {}),
      }
    }
    // Layout legacy: una coincidencia exacta registra "seen"; nada más se deduce.
    const legacy = options.legacyLastSeenTurnId ?? session.lastSeenTurnId
    if (legacy && turns[legacy] && turns[legacy].state !== 'seen') turns[legacy] = { ...turns[legacy], state: 'seen' }
    const terminalIds = new Set(terminals.map((item) => item.turnId))
    return {
      ...session,
      initialized: true,
      lastSeenTurnId: legacy && !turns[legacy] ? legacy : null,
      trackedActiveTurnIds: session.trackedActiveTurnIds.filter((id) => !terminalIds.has(id)),
      turns,
    }
  })),

  trackActiveTurn: (sessionId, turnId) => set((state) => withSession(state, sessionId, (session) => {
    if (session.trackedActiveTurnIds.includes(turnId) || session.turns[turnId]) return session
    return { ...session, trackedActiveTurnIds: [...session.trackedActiveTurnIds, turnId] }
  })),

  observeTerminal: (sessionId, turnId, outcome, source, completedAt, options = {}) => set((state) => withSession(state, sessionId, (session) => {
    const existing = session.turns[turnId]
    const tracked = session.trackedActiveTurnIds.includes(turnId)
    const marks = useSessionReads.getState().marks[sessionId]
    if (existing) {
      const seq = existing.seq ?? options.seq
      if (existing.outcome === outcome && (completedAt === undefined || existing.completedAt !== undefined) && existing.seq === seq) return session
      const updated = { ...existing, outcome, completedAt: existing.completedAt ?? completedAt, ...(seq !== undefined ? { seq } : {}) }
      return followed({ ...session, turns: { ...session.turns, [turnId]: updated } }, marks ?? NO_MARKS)
    }
    // Cancelar a mano no es un resultado a revisar; terminales que solo
    // aparecen en historia/snapshot sin haber sido rastreados son baseline.
    const isNew = source === 'live' || tracked
    const stateValue: ReceiptState = !isNew ? 'baseline' : outcome === 'cancelled' || options.quiet ? 'seen' : 'unread'
    const receipt: TurnReadReceipt = { turnId, state: stateValue, outcome, completedAt }
    if (options.seq !== undefined) receipt.seq = options.seq
    if (stateValue === 'unread' && options.away) receipt.away = true
    if (marks && receipt.seq !== undefined) {
      // Con marcas del Engine, él dice qué está sin leer (E5).
      const says = engineSays(marks, receipt)
      if (says === 'seen' && receipt.state === 'unread') receipt.state = 'seen'
      else if (says === 'unread' && receipt.state === 'baseline') {
        receipt.state = 'unread'
        receipt.notificationKey = 'engine'
      }
    }
    return {
      ...session,
      trackedActiveTurnIds: tracked ? session.trackedActiveTurnIds.filter((id) => id !== turnId) : session.trackedActiveTurnIds,
      turns: { ...session.turns, [turnId]: receipt },
    }
  })),

  markTurnSeen: (sessionId, turnId) => set((state) => withSession(state, sessionId, (session) => seen(session, [turnId]))),

  markSeenThrough: (sessionId, turnId) => set((state) => withSession(state, sessionId, (session) => {
    const target = session.turns[turnId]
    if (!target) return session
    const until = target.completedAt
    const ids = Object.values(session.turns)
      .filter((receipt) => receipt.state === 'unread' && (receipt.turnId === turnId || (until !== undefined && receipt.completedAt !== undefined && receipt.completedAt <= until)))
      .map((receipt) => receipt.turnId)
    return seen(session, ids)
  })),

  markAllSeen: () => set((state) => {
    let sessions = state.sessions
    for (const [sessionId, current] of Object.entries(state.sessions)) {
      const next = seen(current, unreadTurnIds(current))
      if (next === current) continue
      if (sessions === state.sessions) sessions = { ...sessions }
      sessions[sessionId] = next
    }
    return sessions === state.sessions ? state : { sessions }
  }),

  markSessionResultsSeen: (sessionId, turnIds) => set((state) => withSession(state, sessionId, (session) => seen(session, turnIds))),

  followReadMarks: (sessionId, marks) => set((state) => {
    const current = state.sessions[sessionId]
    if (!current) return state
    const next = followed(current, marks)
    return next === current ? state : { sessions: { ...state.sessions, [sessionId]: next } }
  }),

  markAllBoardResultsSeen: (snapshot) => set((state) => {
    let sessions = state.sessions
    for (const [sessionId, turnIds] of Object.entries(snapshot)) {
      const current = sessions[sessionId]
      if (!current) continue
      const next = seen(current, turnIds)
      if (next === current) continue
      if (sessions === state.sessions) sessions = { ...sessions }
      sessions[sessionId] = next
    }
    return sessions === state.sessions ? state : { sessions }
  }),

  claimNotification: (sessionId, turnId, key) => {
    const receipt = get().sessions[sessionId]?.turns[turnId]
    if (!receipt || receipt.notificationKey === key) return false
    set((state) => withSession(state, sessionId, (session) => {
      const current = session.turns[turnId]
      if (!current || current.notificationKey === key) return session
      return { ...session, turns: { ...session.turns, [turnId]: { ...current, notificationKey: key } } }
    }))
    return true
  },

  forgetSession: (sessionId) => set((state) => {
    if (!state.sessions[sessionId]) return state
    const sessions = { ...state.sessions }
    delete sessions[sessionId]
    return { sessions }
  }),

  hydrate: (sessions) => set({ sessions }),

  setHomeId: (homeId) => {
    const base = get().profileKey.split('@')[0]
    const next = homeId ? `${base}@${homeId}` : base
    const current = get().profileKey
    if (next === current) return
    const document = loadAll()
    const stored = document.profiles[next]
    // Primera vez en este home: adopta lo guardado sin home (y lo quita de
    // ahí, para que otro home no lo herede también).
    const adopt = !stored && current === base
    const sessions = stored ?? (adopt ? get().sessions : {})
    if (adopt) delete document.profiles[base]
    document.profiles[next] = sessions
    if (typeof window !== 'undefined') {
      try {
        const payload = JSON.stringify(document)
        window.localStorage.setItem(ATTENTION_STORAGE_KEY, payload)
        lastSerialized = payload
      } catch {
        // Sin almacenamiento sigue en memoria; el próximo cambio reintenta.
      }
    }
    set({ profileKey: next, sessions })
  },
}))

// -- selectores puros -----------------------------------------------------------

export function unreadTurnIds(session: SessionAttention | undefined): string[] {
  if (!session) return []
  return Object.values(session.turns).filter((receipt) => receipt.state === 'unread').map((receipt) => receipt.turnId)
}

export function unreadResultCount(session: SessionAttention | undefined): number {
  return unreadTurnIds(session).length
}

/**
 * What is unread of a conversation. With its Engine's marks (E5), it decides,
 * as in the bell and the taskbar: read in another window is read here, and a
 * result that ended out of this window's sight is unread even if there is no
 * receipt of it. Then nobody here knows how many there are (`count: null`).
 */
export function unreadResults(session: SessionAttention | undefined, marks: ReadMarks | undefined): { unread: boolean; count: number | null } {
  const known = unreadResultCount(session)
  if (!marks) return { unread: known > 0, count: known }
  if (!marks.unread) return { unread: false, count: 0 }
  const last = Object.values(session?.turns ?? {}).find((receipt) => receipt.seq === marks.resultSeq)
  return { unread: true, count: last ? known + (last.state === 'unread' ? 0 : 1) : null }
}

// -- persistencia agrupada: solo al cambiar recibos, nunca por token ---------

let persistTimer: number | null = null
let lastSerialized = ''

function persistNow(state: AttentionState) {
  if (typeof window === 'undefined') return
  const document = loadAll()
  document.profiles[state.profileKey] = state.sessions
  const payload = JSON.stringify(document)
  if (payload === lastSerialized) return
  try {
    window.localStorage.setItem(ATTENTION_STORAGE_KEY, payload)
    lastSerialized = payload
    if (useBoardAttentionStore.getState().persistError !== null) useBoardAttentionStore.setState({ persistError: null })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (useBoardAttentionStore.getState().persistError !== message) useBoardAttentionStore.setState({ persistError: message })
  }
}

useBoardAttentionStore.subscribe((state, previous) => {
  if (typeof window === 'undefined' || state.sessions === previous.sessions) return
  if (persistTimer !== null) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistTimer = null
    persistNow(useBoardAttentionStore.getState())
  }, ATTENTION_PERSIST_DEBOUNCE_MS)
})

export function flushAttentionPersistence(): void {
  if (typeof window === 'undefined') return
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer)
    persistTimer = null
  }
  persistNow(useBoardAttentionStore.getState())
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushAttentionPersistence)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAttentionPersistence()
  })
}
