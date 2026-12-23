import { create } from 'zustand'
import { engineOfSession } from '../platform/environments'
import type { ModelSummary } from '../services/engine'
import {
  followProjectPermission,
  narrowerPermission,
  onProjectPermissionDefaults,
  projectPermissionDefault,
  type DraftPermission,
} from './conversationDraft'
import { useComposerStore } from './composer'
import { useEnvironments } from './environments'
import {
  DOCK_MAX_WIDTH,
  DOCK_MIN_WIDTH,
  WORKSPACE_TABS,
  useSessionDockStore,
  type WorkspaceTab,
} from './sessionDock'

/**
 * Composición visual de Boards.
 *
 * El panel (`paneId`) es presentación; la sesión (`sessionId`) es la identidad
 * de ejecución y pertenece al Engine. Aquí solo viven orden, anchos, foco,
 * límite suave y preferencias deseadas. Nunca busy, grants, capabilities,
 * mensajes ni resultados de tools. El dock (visible, superficie, ancho,
 * pestaña de workspace) es un layout **por sesión** compartido con Normal y
 * vive en `sessionDock`; el schema 2 lo guardaba por panel y se migra.
 *
 * Clave de almacenamiento `rinari.board.v1` con `version` interno 5 (la clave
 * no es la versión del schema). La lectura de resultados vive aparte
 * (`boardAttention`). The schema 5 keeps the focus and the focus mode of each
 * profile, and with each pane whose it is and where its conversation lives.
 */
export const BOARD_STORAGE_KEY = 'rinari.board.v1'
export const BOARD_SCHEMA_VERSION = 5

export const PANE_MIN_WIDTH = 480
/** Espacio para chat (480) + lateral (360) + separador cuando el usuario lo abra.
 * El lateral de una sesión sin preferencias empieza cerrado. */
export const PANE_DEFAULT_WIDTH = 860
export const PANE_MAX_WIDTH = 1600
export const SOFT_LIMIT_DEFAULT = 6
/** Draft panes closed with something written that are kept; past it the oldest goes. */
export const CLOSED_DRAFTS_MAX = 30

export interface BoardPane {
  paneId: string
  /** Vacío mientras el panel es un borrador (`draft`): aún no hay sesión. */
  sessionId: string
  width: number
  collapsed: boolean
  /**
   * Conversación nueva pendiente: el panel tiene composer, pero la sesión se
   * crea con su primer mensaje. Un borrador nunca viaja al Engine como sesión.
   */
  draft?: PaneDraft
  /**
   * The profile it was opened in, corrected once its conversation or its
   * project is known. It says whose the pane is while neither is loaded, and for
   * a general draft, which has nothing else to say it. A pane saved before this
   * was kept has none: nobody knows yet, and it is shown.
   */
  profileId?: string
  /**
   * The environment its conversation lives in, once known: only there does «not
   * found» mean gone. For a draft, the one it will be created in.
   */
  engine?: string
}

export interface PaneDraft {
  projectId: string | null
  mode: string
  /** Nace con la de su proyecto, como un borrador de Normal (permisos v4 P-5). */
  permissionProfile: DraftPermission
  /**
   * `true`: el dueño eligió los permisos y el proyecto ya no los cambia.
   * `false`: siguen el valor de su proyecto. Sin el campo (guardado antes de
   * que el panel siguiera a su proyecto, cuando todos nacían en «workspace»)
   * no se sabe si se eligieron a mano: el valor del proyecto solo los estrecha.
   */
  permissionPicked?: boolean
  /** Modelo elegido antes del primer envío (en Boards cada sesión tiene el suyo). */
  model?: ModelSummary | null
  /** Sesión creada cuyo primer envío falló; el reintento la reutiliza. */
  sessionId?: string
}

/** Los permisos de un borrador de panel con el valor que se sabe ahora de su proyecto. */
function followedDraft(draft: PaneDraft): PaneDraft {
  if (draft.permissionPicked || draft.sessionId) return draft
  const permissionProfile = followProjectPermission(draft.permissionProfile, draft.projectId, draft.permissionPicked === undefined)
  return permissionProfile === draft.permissionProfile ? draft : { ...draft, permissionProfile }
}

/**
 * Un cambio en un borrador de panel. Elegir los permisos los fija; cambiar de
 * proyecto trae los del nuevo si nadie los eligió, como `moveNormal`.
 */
function patchedDraft(draft: PaneDraft, patch: Partial<PaneDraft>): PaneDraft {
  const next: PaneDraft = { ...draft, ...patch }
  if ('permissionProfile' in patch) return { ...next, permissionPicked: true }
  if ('projectId' in patch && patch.projectId !== draft.projectId && !next.permissionPicked && !next.sessionId) {
    const fromProject = projectPermissionDefault(next.projectId)
    const permissionProfile = next.permissionPicked === undefined ? narrowerPermission(next.permissionProfile, fromProject) : fromProject
    return { ...next, permissionProfile }
  }
  return next
}

/** Clave del composer y de las preferencias de un panel borrador. */
export function paneDraftKey(paneId: string): string {
  return `draft:pane:${paneId}`
}

type DraftBoardPane = BoardPane & { draft: PaneDraft }

export function isDraftPane(pane: BoardPane): pane is DraftBoardPane {
  return Boolean(pane.draft) && pane.sessionId === ''
}

/** Whether a draft pane has something of the owner's: its text or a file. Both live in the composer, under its key. */
function isWritten(pane: DraftBoardPane): boolean {
  const { text, attachments } = useComposerStore.getState().getDraft(paneDraftKey(pane.paneId))
  return text.trim() !== '' || attachments.length > 0
}

/** Drafts whose first message is on its way: their composer is empty until it arrives or comes back. */
const sending = new Set<string>()

export function markDraftSending(paneId: string): () => void {
  sending.add(paneId)
  return () => { sending.delete(paneId) }
}

export interface BoardNotificationPrefs {
  toasts: boolean
  system: boolean
  needsYou: boolean
  systemDetails: boolean
}

/** What one profile's board remembers of itself: which pane has the focus, and its focus mode. */
export interface BoardSelection {
  focusedPaneId: string | null
  lastExpandedPaneId: string | null
  focusMode: boolean
  focusModeSnapshot: Record<string, boolean> | null
}

/** Its selection is the one of the profile on screen. */
export interface PersistedBoard extends BoardSelection {
  version: typeof BOARD_SCHEMA_VERSION
  boardId: string
  panes: BoardPane[]
  /** Preferencia persistida; los anchos automáticos pertenecen al layout CSS. */
  fitToView: boolean
  softLimit: number
  notifications: BoardNotificationPrefs
  /** The profile on screen, whose selection it is; `null` until one is heard of. */
  selectionProfile: string | null
  /** The selection every other profile was left with. */
  selections: Record<string, BoardSelection>
  /** Draft panes that were closed, the last one at the end: asking for one there brings it back. */
  closedDrafts: DraftBoardPane[]
}

export type SessionResolution =
  | { status: 'active' }
  | { status: 'closed' }
  | { status: 'archived' }
  | { status: 'not_found' }
  | { status: 'unknown'; message: string }

export interface ReconcileOutcome {
  /** Paneles retirados (sesión cerrada/archivada/eliminada confirmada). */
  removed: Array<{ paneId: string; sessionId: string; status: 'closed' | 'archived' | 'not_found' }>
  /** Paneles conservados con error temporal. */
  unresolved: Array<{ paneId: string; sessionId: string; message: string }>
}

interface BoardState extends PersistedBoard {
  /** Errores de resolución por panel (efímero). */
  paneErrors: Record<string, string>
  /** Última vez que no se pudo persistir (cuota/storage). */
  persistError: string | null
  /** The pane someone was just taken to, for the board to bring it into view and point at it (efímero). */
  pointedPane: { paneId: string } | null
  addPane: (sessionId: string, options?: { focus?: boolean; afterPaneId?: string; atIndex?: number }) => BoardPane
  /**
   * Panel de una conversación nueva que aún no existe (se crea al enviar). The
   * last one closed there with something written comes back instead, as it was.
   */
  addDraftPane: (projectId: string | null, options?: { focus?: boolean; afterPaneId?: string }) => BoardPane
  updatePaneDraft: (paneId: string, patch: Partial<PaneDraft>) => void
  /** Where the conversation of a draft pane will be created, until it is. The model it had picked is of the other place. */
  setDraftEngine: (paneId: string, engine: string) => void
  /** El borrador ya tiene sesión con su primer mensaje: el panel pasa a ella. */
  materializePane: (paneId: string, sessionId: string) => void
  removePane: (paneId: string) => void
  /**
   * Removes the named panes at once; the ones already gone do not count. Solo
   * toca la composición visual: conserva sesiones, borradores (`closedDrafts`) y
   * layouts laterales.
   */
  removePanes: (paneIds: readonly string[]) => void
  movePane: (paneId: string, toIndex: number) => void
  focusPane: (paneId: string | null) => void
  /**
   * Enfoca un panel sin desplegarlo (Ctrl+1…9 y Ctrl+J sobre uno plegado:
   * plan-boards B.4.1). En modo foco no cambia nada: ahí enfocar es desplegar.
   */
  selectPane: (paneId: string) => void
  /** Takes you to a pane that was already there: opened, focused and pointed at, also if it had the focus. */
  showPane: (paneId: string) => void
  setPaneWidth: (paneId: string, width: number) => void
  setFitToView: (enabled: boolean) => void
  setSoftLimit: (limit: number) => void
  // -- colapso y modo foco (§7.6): presentación, nunca la vida de la sesión --
  setCollapsed: (paneId: string, collapsed: boolean) => void
  /** Expande sin robar foco (fuera de modo foco); en modo foco equivale a enfocar. */
  expandPane: (paneId: string, options?: { focus?: boolean }) => void
  collapseAll: () => void
  expandAll: () => void
  /**
   * Colapsa los paneles no enfocados cuyo estado es `done`, `idle` o `cancelled`
   * según la instantánea que aporta el controlador. Deshabilitado en modo foco.
   */
  collapseFinished: (statusByPane: Record<string, CollapsibleStatus>) => number
  setFocusMode: (enabled: boolean) => void
  setNotifications: (patch: Partial<BoardNotificationPrefs>) => void
  reconcileResolvedSessions: (resolved: Record<string, SessionResolution>) => ReconcileOutcome
  hasSession: (sessionId: string) => boolean
  paneForSession: (sessionId: string) => BoardPane | undefined
  /** Another profile's board comes on screen: each keeps its own focus and focus mode. */
  showProfile: (profileId: string | null) => void
  /** Reemplaza la composición (tests y recuperación); valida como una carga. */
  hydrate: (layout: unknown) => void
}

const DEFAULT_NOTIFICATIONS: BoardNotificationPrefs = { toasts: true, system: false, needsYou: true, systemDetails: false }

/** Instantánea mínima que `collapseFinished` acepta del controlador. */
export interface CollapsibleStatus {
  kind: string
  /** Something it has not told you, asked you or done yet: a request, a result, a message in its queue. */
  pending: boolean
  availabilityReady: boolean
}
const COLLAPSIBLE_KINDS = new Set(['done', 'idle', 'cancelled'])

/**
 * Which panes are on screen. `profilePanes` says so, the only authority on a
 * pane's profile: the store holds the panes of every profile, and whatever
 * reaches more than one (collapse all, focus mode, the neighbour that takes the
 * focus) stays within the visible ones. With nobody to say it, all of them are.
 */
let onScreen: (pane: BoardPane) => boolean = () => true

export function setBoardScope(visible: (pane: BoardPane) => boolean): void {
  onScreen = visible
}

function newId(prefix: string): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}_${random}`
}

const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/** Campos de dock que el schema 2 guardaba en cada panel. */
interface LegacyPaneDock {
  workspaceVisible?: unknown
  workspaceWidth?: unknown
  dockTab?: unknown
  workspaceTab?: unknown
}

const PERMISSIONS: readonly DraftPermission[] = ['read-only', 'workspace', 'full-access']

function normalizeDraft(raw: unknown): PaneDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const draft = raw as Partial<PaneDraft>
  const model = draft.model && typeof draft.model === 'object' && typeof draft.model.id === 'string' && typeof draft.model.alias === 'string'
    ? draft.model
    : null
  const stored = PERMISSIONS.includes(draft.permissionProfile as DraftPermission) ? draft.permissionProfile as DraftPermission : null
  // Antes de que el panel siguiera a su proyecto todos nacían en «workspace»:
  // otro valor guardado sin el campo lo eligió el dueño.
  const permissionPicked = stored === null
    ? undefined
    : typeof draft.permissionPicked === 'boolean' ? draft.permissionPicked : stored !== 'workspace' ? true : undefined
  return followedDraft({
    projectId: typeof draft.projectId === 'string' && draft.projectId ? draft.projectId : null,
    mode: typeof draft.mode === 'string' && draft.mode ? draft.mode : 'build',
    permissionProfile: stored ?? 'workspace',
    ...(permissionPicked !== undefined ? { permissionPicked } : {}),
    ...(model ? { model } : {}),
    ...(typeof draft.sessionId === 'string' && draft.sessionId ? { sessionId: draft.sessionId } : {}),
  })
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

function normalizePane(raw: unknown, seen: Set<string>): BoardPane | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Partial<BoardPane>
  const profileId = text(item.profileId)
  const engine = text(item.engine)
  const layout = {
    paneId: text(item.paneId) ?? newId('pane'),
    width: clamp(item.width, PANE_MIN_WIDTH, PANE_MAX_WIDTH, PANE_DEFAULT_WIDTH),
    collapsed: bool(item.collapsed, false),
    ...(profileId ? { profileId } : {}),
    ...(engine ? { engine } : {}),
  }
  if (item.sessionId === '' && item.draft) {
    const draft = normalizeDraft(item.draft)
    return draft && { ...layout, sessionId: '', draft }
  }
  const sessionId = text(item.sessionId)
  if (!sessionId || seen.has(sessionId)) return null
  seen.add(sessionId)
  return { ...layout, sessionId }
}

/**
 * A stored selection over the panes there are: what it names and is not there any
 * more is left out. `everyPane`: before the schema 5 the focus mode reached all of
 * them, also one its snapshot does not name.
 */
function normalizeSelection(raw: unknown, panes: BoardPane[], everyPane = false): BoardSelection {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<BoardSelection>
  const known = (value: unknown) => panes.find((pane) => pane.paneId === value) ?? null
  // Invariante: el foco apunta a un panel expandido o es null.
  const focused = known(input.focusedPaneId)
  const focusMode = bool(input.focusMode, false)
  const stored = (input.focusModeSnapshot && typeof input.focusModeSnapshot === 'object' ? input.focusModeSnapshot : {}) as Record<string, unknown>
  return {
    focusedPaneId: focused && !focused.collapsed ? focused.paneId : null,
    lastExpandedPaneId: (known(input.lastExpandedPaneId) ?? focused)?.paneId ?? null,
    focusMode,
    focusModeSnapshot: focusMode
      ? Object.fromEntries(panes.filter((pane) => everyPane || typeof stored[pane.paneId] === 'boolean').map((pane) => [pane.paneId, bool(stored[pane.paneId], pane.collapsed)]))
      : null,
  }
}

/**
 * Schema ≤ 2 → 3: el dock por panel pasa a ser el layout por sesión. Solo se
 * adopta cuando la sesión aún no tiene layout propio; nada se borra.
 */
function migrateLegacyPaneDock(raw: unknown, sessionId: string): void {
  if (!raw || typeof raw !== 'object') return
  const legacy = raw as LegacyPaneDock
  if (legacy.workspaceVisible === undefined && legacy.workspaceWidth === undefined && legacy.dockTab === undefined && legacy.workspaceTab === undefined) return
  useSessionDockStore.getState().adoptIfAbsent(sessionId, {
    visible: typeof legacy.workspaceVisible === 'boolean' ? legacy.workspaceVisible : undefined,
    widthPx: typeof legacy.workspaceWidth === 'number' ? clamp(legacy.workspaceWidth, DOCK_MIN_WIDTH, DOCK_MAX_WIDTH, DOCK_MIN_WIDTH) : undefined,
    surface: legacy.dockTab === 'file' ? 'files' : legacy.dockTab === 'workspace' ? 'workspace' : undefined,
    workspaceTab: WORKSPACE_TABS.includes(legacy.workspaceTab as WorkspaceTab) ? (legacy.workspaceTab as WorkspaceTab) : undefined,
  })
}

export function defaultBoard(): PersistedBoard {
  return {
    version: BOARD_SCHEMA_VERSION,
    boardId: newId('board'),
    panes: [],
    focusedPaneId: null,
    lastExpandedPaneId: null,
    focusMode: false,
    fitToView: true,
    focusModeSnapshot: null,
    softLimit: SOFT_LIMIT_DEFAULT,
    notifications: { ...DEFAULT_NOTIFICATIONS },
    selectionProfile: null,
    selections: {},
    closedDrafts: [],
  }
}

/**
 * Valida un layout persistido (v1 del plan original hasta v5) y devuelve uno
 * completo. Datos ausentes → defaults; entradas inválidas se descartan;
 * ids de pane duplicados y sesiones repetidas se deduplican; el dock por
 * panel de v≤2 migra al layout por sesión; the selection v≤4 kept for every
 * profile goes to the first one on screen (`showProfile`). Nunca lanza.
 */
export function normalizeBoard(raw: unknown): PersistedBoard {
  const base = defaultBoard()
  if (!raw || typeof raw !== 'object') return base
  const input = raw as Partial<PersistedBoard> & { version?: unknown }
  const version = typeof input.version === 'number' ? input.version : 1
  if (version > BOARD_SCHEMA_VERSION) {
    // Versiones futuras: no se reescriben; se arranca con un board vacío en
    // memoria y la copia original queda intacta hasta que el usuario decida.
    return { ...base, boardId: typeof input.boardId === 'string' && input.boardId ? input.boardId : base.boardId }
  }
  const seenSessions = new Set<string>()
  const seenPaneIds = new Set<string>()
  const panes: BoardPane[] = []
  for (const item of Array.isArray(input.panes) ? input.panes : []) {
    const pane = normalizePane(item, seenSessions)
    if (!pane) continue
    if (seenPaneIds.has(pane.paneId)) pane.paneId = newId('pane')
    seenPaneIds.add(pane.paneId)
    if (version < 3) migrateLegacyPaneDock(item, pane.sessionId)
    panes.push(pane)
  }
  const closedDrafts = (Array.isArray(input.closedDrafts) ? input.closedDrafts : [])
    .map((item) => normalizePane(item, new Set()))
    .filter((pane): pane is DraftBoardPane => pane !== null && isDraftPane(pane) && !seenPaneIds.has(pane.paneId))
  const selections = input.selections && typeof input.selections === 'object' ? input.selections : {}
  const notificationsInput = (input.notifications && typeof input.notifications === 'object' ? input.notifications : {}) as Partial<BoardNotificationPrefs>
  return {
    version: BOARD_SCHEMA_VERSION,
    boardId: typeof input.boardId === 'string' && input.boardId ? input.boardId : base.boardId,
    panes,
    ...normalizeSelection(input, panes, version < 5),
    selectionProfile: text(input.selectionProfile) ?? null,
    selections: Object.fromEntries(Object.entries(selections).map(([profileId, selection]) => [profileId, normalizeSelection(selection, panes)])),
    closedDrafts,
    fitToView: bool(input.fitToView, base.fitToView),
    softLimit: clamp(input.softLimit, 0, 100, SOFT_LIMIT_DEFAULT),
    notifications: {
      toasts: bool(notificationsInput.toasts, DEFAULT_NOTIFICATIONS.toasts),
      system: bool(notificationsInput.system, DEFAULT_NOTIFICATIONS.system),
      needsYou: bool(notificationsInput.needsYou, DEFAULT_NOTIFICATIONS.needsYou),
      systemDetails: bool(notificationsInput.systemDetails, DEFAULT_NOTIFICATIONS.systemDetails),
    },
  }
}

/** Only the selection, out of whatever carries one. */
function selectionOf({ focusedPaneId, lastExpandedPaneId, focusMode, focusModeSnapshot }: BoardSelection): BoardSelection {
  return { focusedPaneId, lastExpandedPaneId, focusMode, focusModeSnapshot: focusModeSnapshot ? { ...focusModeSnapshot } : null }
}

export function serializeBoardLayout(state: PersistedBoard): PersistedBoard {
  return {
    version: BOARD_SCHEMA_VERSION,
    boardId: state.boardId,
    panes: state.panes.map((pane) => ({ ...pane })),
    ...selectionOf(state),
    fitToView: state.fitToView,
    softLimit: state.softLimit,
    notifications: { ...state.notifications },
    selectionProfile: state.selectionProfile,
    selections: Object.fromEntries(Object.entries(state.selections).map(([profileId, selection]) => [profileId, selectionOf(selection)])),
    closedDrafts: state.closedDrafts.map((pane) => ({ ...pane })),
  }
}

const CORRUPT_BACKUP_KEY = `${BOARD_STORAGE_KEY}.corrupt`
/** Un layout de una versión futura no se reescribe: la persistencia queda bloqueada. */
let persistBlocked = false

function loadBoard(): PersistedBoard {
  if (typeof window === 'undefined') return defaultBoard()
  try {
    const raw = window.localStorage.getItem(BOARD_STORAGE_KEY)
    if (raw === null) return defaultBoard()
    const parsed = JSON.parse(raw) as { version?: unknown } | null
    if (parsed && typeof parsed === 'object' && typeof parsed.version === 'number' && parsed.version > BOARD_SCHEMA_VERSION) {
      persistBlocked = true
    }
    return normalizeBoard(parsed)
  } catch {
    // JSON corrupto: conservar una copia diagnóstica sin bloquear el arranque.
    try {
      const raw = window.localStorage.getItem(BOARD_STORAGE_KEY)
      if (raw !== null) window.localStorage.setItem(CORRUPT_BACKUP_KEY, raw)
    } catch {
      /* ignore */
    }
    return defaultBoard()
  }
}

/** The closest eligible pane in board order: right first, then left. */
function nearest(panes: BoardPane[], paneId: string, eligible: (pane: BoardPane) => boolean): string | null {
  const index = panes.findIndex((pane) => pane.paneId === paneId)
  if (index < 0) return panes.find(eligible)?.paneId ?? null
  for (let offset = 1; offset < panes.length; offset += 1) {
    for (const pane of [panes[index + offset], panes[index - offset]]) if (pane && eligible(pane)) return pane.paneId
  }
  return null
}

/** Vecino expandido más cercano. `eligible` excluye paneles que se están retirando. */
export function nearestExpandedNeighbor(
  panes: BoardPane[],
  paneId: string,
  eligible: (pane: BoardPane) => boolean = () => true,
): string | null {
  return nearest(panes, paneId, (pane) => !pane.collapsed && eligible(pane))
}

/** The first candidate that is on screen; with none, the first pane there is. */
function firstShown(shown: BoardPane[], ...candidates: Array<string | null>): string | null {
  return candidates.find((id) => id !== null && shown.some((pane) => pane.paneId === id)) ?? shown[0]?.paneId ?? null
}

/** Collapses or expands the panes on screen; another profile's are left alone. */
function withCollapsed(panes: BoardPane[], collapsed: (pane: BoardPane) => boolean): BoardPane[] {
  let changed = false
  const next = panes.map((pane) => {
    if (!onScreen(pane) || pane.collapsed === collapsed(pane)) return pane
    changed = true
    return { ...pane, collapsed: !pane.collapsed }
  })
  return changed ? next : panes
}

/** The panes a focus mode collapsed, back to how they were. */
function asBefore(panes: BoardPane[], snapshot: Record<string, boolean> | null, which: (pane: BoardPane) => boolean): BoardPane[] {
  if (!snapshot) return panes
  return panes.map((pane) => (which(pane) && pane.paneId in snapshot && snapshot[pane.paneId] !== pane.collapsed ? { ...pane, collapsed: !pane.collapsed } : pane))
}

const NO_SELECTION: BoardSelection = { focusedPaneId: null, lastExpandedPaneId: null, focusMode: false, focusModeSnapshot: null }
const NOTHING_GONE: ReadonlySet<string> = new Set()

/**
 * The board without these panes. A focus that is not on screen any more moves to
 * its closest visible neighbour. In focus mode the rest are collapsed by design,
 * so that neighbour is expanded; with nothing left on screen the mode ends.
 */
function withoutPanes(state: PersistedBoard & { paneErrors: Record<string, string> }, gone: ReadonlySet<string>) {
  const stays = (pane: BoardPane) => !gone.has(pane.paneId) && onScreen(pane)
  const there = (id: string | null) => id === null || state.panes.some((pane) => pane.paneId === id && stays(pane))
  const kept = <T,>(map: Record<string, T>) => Object.fromEntries(Object.entries(map).filter(([paneId]) => !gone.has(paneId)))
  const left = gone.size > 0 ? state.panes.filter((pane) => !gone.has(pane.paneId)) : state.panes
  const focusMode = state.focusMode && left.some(onScreen)
  let focusedPaneId = state.focusedPaneId
  if (focusedPaneId !== null && !there(focusedPaneId)) {
    focusedPaneId = nearestExpandedNeighbor(state.panes, focusedPaneId, stays)
      ?? (focusMode ? nearest(state.panes, focusedPaneId, stays) : null)
  }
  return {
    panes: focusMode && focusedPaneId !== null ? withCollapsed(left, (pane) => pane.collapsed && pane.paneId !== focusedPaneId) : left,
    focusedPaneId,
    lastExpandedPaneId: there(state.lastExpandedPaneId) ? state.lastExpandedPaneId : focusedPaneId,
    focusMode,
    focusModeSnapshot: focusMode && state.focusModeSnapshot ? kept(state.focusModeSnapshot) : null,
    paneErrors: kept(state.paneErrors),
  }
}

export const useBoardStore = create<BoardState>((set, get) => {
  function newPane(): BoardPane {
    const profileId = get().selectionProfile
    return { paneId: newId('pane'), sessionId: '', width: PANE_DEFAULT_WIDTH, collapsed: false, ...(profileId ? { profileId } : {}) }
  }

  /** Inserta un panel (tras `afterPaneId` o al final) respetando foco y modo foco. */
  function insertPane(pane: BoardPane, options: { focus?: boolean; afterPaneId?: string; atIndex?: number }): BoardPane {
    set((state) => {
      const panes = [...state.panes]
      const at = options.afterPaneId ? panes.findIndex((item) => item.paneId === options.afterPaneId) : -1
      // Soltar desde la barra lateral (B.4.2): en la posición exacta.
      if (typeof options.atIndex === 'number') panes.splice(Math.max(0, Math.min(panes.length, options.atIndex)), 0, pane)
      else if (at >= 0) panes.splice(at + 1, 0, pane)
      else panes.push(pane)
      const focus = options.focus !== false
      let next: Partial<BoardState> = { panes }
      if (focus) next = { ...next, focusedPaneId: pane.paneId, lastExpandedPaneId: pane.paneId }
      if (state.focusMode) {
        // Alta en modo foco: el nuevo panel queda expandido y enfocado; el resto colapsa.
        next = {
          ...next,
          panes: focus ? withCollapsed(panes, (item) => item.paneId !== pane.paneId) : panes,
          focusModeSnapshot: { ...(state.focusModeSnapshot ?? {}), [pane.paneId]: false },
          focusedPaneId: focus ? pane.paneId : state.focusedPaneId,
        }
      }
      return next
    })
    return pane
  }

  return {
  ...loadBoard(),
  paneErrors: {},
  persistError: null,
  pointedPane: null,

  addPane: (sessionId, options = {}) => {
    const existing = get().panes.find((pane) => pane.sessionId === sessionId)
    if (existing) {
      if (options.focus !== false) get().focusPane(existing.paneId)
      return existing
    }
    const pane: BoardPane = { ...newPane(), sessionId }
    // Sin preferencias, el lateral empieza cerrado. Una sesión con layout
    // propio (Normal o un panel anterior) lo conserva, abierto o cerrado.
    useSessionDockStore.getState().adoptIfAbsent(sessionId, { visible: false })
    return insertPane(pane, options)
  },

  addDraftPane: (projectId, options = {}) => {
    const closed = get().closedDrafts.filter((pane) => pane.draft.projectId === projectId && onScreen(pane) && isWritten(pane) && !sending.has(pane.paneId)).at(-1)
    if (closed) {
      set((state) => ({ closedDrafts: state.closedDrafts.filter((pane) => pane.paneId !== closed.paneId) }))
      // Its project may have changed its permissions in the meantime.
      return insertPane({ ...closed, collapsed: false, draft: followedDraft(closed.draft) }, options)
    }
    // Volver a pedir un borrador vacío del mismo destino enfoca el que ya hay.
    // One being sent only looks empty: it is about to be a conversation.
    const empty = get().panes.find((pane) => isDraftPane(pane) && onScreen(pane) && pane.draft.projectId === projectId && !pane.draft.sessionId && !isWritten(pane) && !sending.has(pane.paneId))
    if (empty) {
      if (options.focus !== false) get().focusPane(empty.paneId)
      return empty
    }
    const pane: BoardPane = {
      ...newPane(),
      // Where its project is or, a general one, where the last one was started.
      engine: engineOfSession(projectId) ?? useEnvironments.getState().defaultEngine,
      // Con la de su proyecto, como en Normal: un proyecto de solo lectura no
      // abre un panel que escribe.
      draft: { projectId, mode: 'build', permissionProfile: projectPermissionDefault(projectId), permissionPicked: false },
    }
    return insertPane(pane, options)
  },

  updatePaneDraft: (paneId, patch) => set((state) => {
    const patched = <Pane extends BoardPane>(pane: Pane): Pane => (pane.paneId === paneId && pane.draft ? { ...pane, draft: patchedDraft(pane.draft, patch) } : pane)
    // A first message that fails after its pane was closed: what comes back later knows its conversation.
    return { panes: state.panes.map(patched), closedDrafts: state.closedDrafts.map(patched) }
  }),

  setDraftEngine: (paneId, engine) => set((state) => ({
    panes: state.panes.map((pane) => (pane.paneId === paneId && isDraftPane(pane) && !pane.draft.sessionId && pane.engine !== engine
      ? { ...pane, engine, draft: { ...pane.draft, model: null } }
      : pane)),
  })),

  materializePane: (paneId, sessionId) => {
    const state = get()
    const pane = state.panes.find((item) => item.paneId === paneId)
    if (!pane || !pane.draft) return
    const existing = state.panes.find((item) => item.sessionId === sessionId)
    if (existing) {
      // La sesión ya tiene panel: el borrador sobra. It was sent, so it is not one to bring back.
      set(withoutPanes(state, new Set([paneId])))
      get().focusPane(existing.paneId)
      return
    }
    useSessionDockStore.getState().adoptIfAbsent(sessionId, { visible: false })
    set({
      panes: state.panes.map((item) => {
        if (item.paneId !== paneId) return item
        const { draft: _draft, ...rest } = item
        return { ...rest, sessionId }
      }),
    })
  },


  removePane: (paneId) => get().removePanes([paneId]),

  removePanes: (paneIds) => {
    const state = get()
    const named = new Set(paneIds)
    const gone = state.panes.filter((pane) => named.has(pane.paneId))
    if (gone.length === 0) return
    // An empty one is kept too while it is the last: its first message may be on
    // its way, and it comes back to the composer if it does not go out.
    const closed = [...state.closedDrafts.filter((pane) => isWritten(pane) || sending.has(pane.paneId)), ...gone.filter(isDraftPane)]
    const kept = closed.slice(-CLOSED_DRAFTS_MAX)
    for (const pane of closed.slice(0, closed.length - kept.length)) {
      useComposerStore.getState().clearFor(paneDraftKey(pane.paneId))
      useComposerStore.getState().clearAttachmentsFor(paneDraftKey(pane.paneId))
    }
    set({ ...withoutPanes(state, new Set(gone.map((pane) => pane.paneId))), closedDrafts: kept })
  },

  movePane: (paneId, toIndex) => set((state) => {
    const from = state.panes.findIndex((pane) => pane.paneId === paneId)
    if (from < 0) return state
    const target = Math.max(0, Math.min(state.panes.length - 1, toIndex))
    if (target === from) return state
    const panes = [...state.panes]
    const [pane] = panes.splice(from, 1)
    panes.splice(target, 0, pane)
    return { panes }
  }),

  focusPane: (paneId) => set((state) => {
    if (paneId === null) return state.focusedPaneId === null ? state : { focusedPaneId: null }
    const pane = state.panes.find((item) => item.paneId === paneId)
    if (!pane || !onScreen(pane)) return state
    const panes = withCollapsed(state.panes, (item) => (state.focusMode ? item.paneId !== paneId : item.paneId !== paneId && item.collapsed))
    if (panes === state.panes && state.focusedPaneId === paneId) return state
    return { panes, focusedPaneId: paneId, lastExpandedPaneId: paneId }
  }),

  selectPane: (paneId) => set((state) => {
    if (state.focusMode || state.focusedPaneId === paneId || !state.panes.some((item) => item.paneId === paneId && onScreen(item))) return state
    return { focusedPaneId: paneId }
  }),

  showPane: (paneId) => {
    get().focusPane(paneId)
    if (get().focusedPaneId === paneId) set({ pointedPane: { paneId } })
  },

  setFitToView: (enabled) => set({ fitToView: enabled }),
  setPaneWidth: (paneId, width) => set((state) => state.fitToView ? state : ({
    panes: state.panes.map((pane) => pane.paneId === paneId
      ? { ...pane, width: clamp(width, PANE_MIN_WIDTH, PANE_MAX_WIDTH, pane.width) }
      : pane),
  })),
  setSoftLimit: (limit) => set({ softLimit: clamp(limit, 0, 100, SOFT_LIMIT_DEFAULT) }),
  setNotifications: (patch) => set((state) => ({ notifications: { ...state.notifications, ...patch } })),

  setCollapsed: (paneId, collapsed) => set((state) => {
    const pane = state.panes.find((item) => item.paneId === paneId)
    if (!pane || pane.collapsed === collapsed) return state
    if (!collapsed) {
      if (state.focusMode) {
        // En modo foco solo queda expandido uno: expandir es enfocar.
        return {
          panes: withCollapsed(state.panes, (item) => item.paneId !== paneId),
          focusedPaneId: paneId,
          lastExpandedPaneId: paneId,
        }
      }
      return { panes: state.panes.map((item) => (item.paneId === paneId ? { ...item, collapsed: false } : item)) }
    }
    // Colapsar: el ancho preferido se conserva; el foco pasa al vecino expandido.
    const panes = state.panes.map((item) => (item.paneId === paneId ? { ...item, collapsed: true } : item))
    let focusedPaneId = state.focusedPaneId
    if (focusedPaneId === paneId) focusedPaneId = nearestExpandedNeighbor(panes, paneId, onScreen)
    const next: Partial<BoardState> = { panes, focusedPaneId, lastExpandedPaneId: paneId }
    if (state.focusMode && state.focusedPaneId === paneId) {
      // Colapsar el foco a mano sale del modo sin restaurar el snapshot: nada se
      // expande por sorpresa; puede quedar todo colapsado.
      return { ...next, focusMode: false, focusModeSnapshot: null }
    }
    return next
  }),

  expandPane: (paneId, options = {}) => {
    const state = get()
    if (!state.panes.some((item) => item.paneId === paneId)) return
    if (state.focusMode || options.focus) {
      get().focusPane(paneId)
      return
    }
    get().setCollapsed(paneId, false)
  },

  collapseAll: () => set((state) => {
    const shown = state.panes.filter(onScreen)
    if (shown.length === 0 && !state.focusMode) return state
    return {
      panes: withCollapsed(state.panes, () => true),
      focusedPaneId: null,
      lastExpandedPaneId: firstShown(shown, state.focusedPaneId, state.lastExpandedPaneId),
      focusMode: false,
      focusModeSnapshot: null,
    }
  }),

  expandAll: () => set((state) => ({
    panes: withCollapsed(state.panes, () => false),
    focusedPaneId: firstShown(state.panes.filter(onScreen), state.focusedPaneId, state.lastExpandedPaneId),
    focusMode: false,
    focusModeSnapshot: null,
  })),

  collapseFinished: (statusByPane) => {
    const state = get()
    if (state.focusMode) return 0
    const targets = state.panes.filter((pane) => {
      if (pane.collapsed || pane.paneId === state.focusedPaneId || !onScreen(pane)) return false
      const status = statusByPane[pane.paneId]
      return Boolean(status) && COLLAPSIBLE_KINDS.has(status.kind) && !status.pending && status.availabilityReady
    })
    if (targets.length === 0) return 0
    const ids = new Set(targets.map((pane) => pane.paneId))
    set({ panes: state.panes.map((pane) => (ids.has(pane.paneId) ? { ...pane, collapsed: true } : pane)) })
    return targets.length
  },

  setFocusMode: (enabled) => set((state) => {
    if (enabled === state.focusMode) return state
    if (enabled) {
      const shown = state.panes.filter(onScreen)
      const focus = firstShown(shown, state.focusedPaneId, state.lastExpandedPaneId)
      return {
        focusMode: true,
        focusModeSnapshot: Object.fromEntries(shown.map((pane) => [pane.paneId, pane.collapsed])),
        focusedPaneId: focus,
        lastExpandedPaneId: focus ?? state.lastExpandedPaneId,
        panes: withCollapsed(state.panes, (pane) => focus !== null && pane.paneId !== focus),
      }
    }
    // What the mode collapsed goes back to how it was, also a pane that turned
    // out to be of another profile meanwhile.
    const snapshot = state.focusModeSnapshot ?? {}
    const panes = withCollapsed(asBefore(state.panes, snapshot, () => true), (pane) => pane.collapsed && pane.paneId in snapshot)
    let focusedPaneId = state.focusedPaneId
    const focused = panes.find((pane) => pane.paneId === focusedPaneId)
    if (!focused || focused.collapsed) focusedPaneId = focusedPaneId ? nearestExpandedNeighbor(panes, focusedPaneId, onScreen) : null
    return { focusMode: false, focusModeSnapshot: null, panes, focusedPaneId }
  }),

  reconcileResolvedSessions: (resolved) => {
    const outcome: ReconcileOutcome = { removed: [], unresolved: [] }
    const state = get()
    // What was not asked about this time keeps what is known of it.
    const paneErrors = { ...state.paneErrors }
    for (const pane of state.panes) {
      const resolution = resolved[pane.sessionId]
      if (!resolution) continue
      delete paneErrors[pane.paneId]
      if (resolution.status === 'active') continue
      if (resolution.status === 'unknown') {
        paneErrors[pane.paneId] = resolution.message
        outcome.unresolved.push({ paneId: pane.paneId, sessionId: pane.sessionId, message: resolution.message })
        continue
      }
      outcome.removed.push({ paneId: pane.paneId, sessionId: pane.sessionId, status: resolution.status })
    }
    if (outcome.removed.length === 0 && Object.keys(paneErrors).length === 0 && Object.keys(state.paneErrors).length === 0) {
      return outcome
    }
    set({ ...withoutPanes(state, new Set(outcome.removed.map((item) => item.paneId))), paneErrors })
    return outcome
  },

  hasSession: (sessionId) => get().panes.some((pane) => pane.sessionId === sessionId),
  paneForSession: (sessionId) => get().panes.find((pane) => pane.sessionId === sessionId),

  showProfile: (profileId) => set((state) => {
    if (profileId === null) return state
    let board: BoardState = state
    if (state.selectionProfile !== profileId) {
      const { [profileId]: own, ...others } = state.selections
      // The first profile heard of takes the selection there was: it was kept
      // before each profile had its own.
      board = state.selectionProfile === null
        ? { ...state, selectionProfile: profileId, selections: others }
        : {
          ...state,
          ...(own ?? NO_SELECTION),
          // What a focus mode collapsed on the board you leave is not collapsed on this one.
          panes: asBefore(state.panes, state.focusModeSnapshot, onScreen),
          selectionProfile: profileId,
          selections: { ...others, [state.selectionProfile]: selectionOf(state) },
        }
    }
    const next = withoutPanes(board, NOTHING_GONE)
    const same = board === state && next.panes === state.panes && next.focusMode === state.focusMode
      && next.focusedPaneId === state.focusedPaneId && next.lastExpandedPaneId === state.lastExpandedPaneId
    return same ? state : { ...board, ...next }
  }),

  hydrate: (layout) => set({ ...normalizeBoard(layout), paneErrors: {}, pointedPane: null }),
  }
})

// Los borradores de panel siguen el valor de su proyecto cada vez que llega,
// como los de Normal: al arrancar, los paneles se leen antes que los proyectos.
onProjectPermissionDefaults(() => {
  useBoardStore.setState((state) => {
    let changed = false
    const panes = state.panes.map((pane) => {
      if (!pane.draft) return pane
      const draft = followedDraft(pane.draft)
      if (draft === pane.draft) return pane
      changed = true
      return { ...pane, draft }
    })
    return changed ? { panes } : state
  })
})

// -- persistencia: solo preferencias, agrupada, nunca por pixel -------------

let persistTimer: number | null = null
let lastSerialized = ''

function persistNow(state: PersistedBoard) {
  if (typeof window === 'undefined') return
  if (persistBlocked) {
    if (useBoardStore.getState().persistError !== 'newer-layout') useBoardStore.setState({ persistError: 'newer-layout' })
    return
  }
  const payload = JSON.stringify(serializeBoardLayout(state))
  if (payload === lastSerialized) return
  try {
    window.localStorage.setItem(BOARD_STORAGE_KEY, payload)
    lastSerialized = payload
    if (useBoardStore.getState().persistError !== null) useBoardStore.setState({ persistError: null })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (useBoardStore.getState().persistError !== message) useBoardStore.setState({ persistError: message })
  }
}

export const BOARD_PERSIST_DEBOUNCE_MS = 250

useBoardStore.subscribe((state) => {
  if (typeof window === 'undefined') return
  if (persistTimer !== null) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistTimer = null
    persistNow(useBoardStore.getState())
  }, BOARD_PERSIST_DEBOUNCE_MS)
  void state
})

if (typeof window !== 'undefined') {
  const flush = () => {
    if (persistTimer !== null) {
      window.clearTimeout(persistTimer)
      persistTimer = null
    }
    persistNow(useBoardStore.getState())
  }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
}

/** Fuerza la escritura pendiente (tests y cierre). */
export function flushBoardPersistence(): void {
  if (typeof window === 'undefined') return
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer)
    persistTimer = null
  }
  persistNow(useBoardStore.getState())
}
