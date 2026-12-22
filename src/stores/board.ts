import { create } from 'zustand'
import type { ModelSummary } from '../services/engine'
import {
  followProjectPermission,
  narrowerPermission,
  onProjectPermissionDefaults,
  projectPermissionDefault,
  type DraftPermission,
} from './conversationDraft'
import { useComposerStore } from './composer'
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
 * Clave de almacenamiento `rinari.board.v1` con `version` interno 4 (la clave
 * no es la versión del schema). La lectura de resultados vive aparte
 * (`boardAttention`).
 */
export const BOARD_STORAGE_KEY = 'rinari.board.v1'
export const BOARD_SCHEMA_VERSION = 4

export const PANE_MIN_WIDTH = 480
/** Espacio para chat (480) + lateral (360) + separador cuando el usuario lo abra.
 * El lateral de una sesión sin preferencias empieza cerrado. */
export const PANE_DEFAULT_WIDTH = 860
export const PANE_MAX_WIDTH = 1600
export const SOFT_LIMIT_DEFAULT = 6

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

export function isDraftPane(pane: BoardPane): pane is BoardPane & { draft: PaneDraft } {
  return Boolean(pane.draft) && pane.sessionId === ''
}

export interface BoardNotificationPrefs {
  toasts: boolean
  system: boolean
  needsYou: boolean
  systemDetails: boolean
}

export interface PersistedBoard {
  version: typeof BOARD_SCHEMA_VERSION
  boardId: string
  panes: BoardPane[]
  focusedPaneId: string | null
  lastExpandedPaneId: string | null
  focusMode: boolean
  /** Preferencia persistida; los anchos automáticos pertenecen al layout CSS. */
  fitToView: boolean
  focusModeSnapshot: Record<string, boolean> | null
  softLimit: number
  notifications: BoardNotificationPrefs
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
  addPane: (sessionId: string, options?: { focus?: boolean; afterPaneId?: string; atIndex?: number }) => BoardPane
  /** Panel de una conversación nueva que aún no existe (se crea al enviar). */
  addDraftPane: (projectId: string | null, options?: { focus?: boolean; afterPaneId?: string }) => BoardPane
  updatePaneDraft: (paneId: string, patch: Partial<PaneDraft>) => void
  /** El borrador ya tiene sesión con su primer mensaje: el panel pasa a ella. */
  materializePane: (paneId: string, sessionId: string) => void
  removePane: (paneId: string) => void
  /** Vacía la composición visual; conserva sesiones, borradores y layouts laterales. */
  removeAllPanes: () => void
  movePane: (paneId: string, toIndex: number) => void
  focusPane: (paneId: string | null) => void
  /**
   * Enfoca un panel sin desplegarlo (Ctrl+1…9 y Ctrl+J sobre uno plegado:
   * plan-boards B.4.1). En modo foco no cambia nada: ahí enfocar es desplegar.
   */
  selectPane: (paneId: string) => void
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
  /** Reemplaza la composición (tests y recuperación); valida como una carga. */
  hydrate: (layout: unknown) => void
}

const DEFAULT_NOTIFICATIONS: BoardNotificationPrefs = { toasts: true, system: false, needsYou: true, systemDetails: false }

/** Instantánea mínima que `collapseFinished` acepta del controlador. */
export interface CollapsibleStatus {
  kind: string
  pendingInterventions: number
  availabilityReady: boolean
}
const COLLAPSIBLE_KINDS = new Set(['done', 'idle', 'cancelled'])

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

function normalizePane(raw: unknown, seen: Set<string>): BoardPane | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Partial<BoardPane>
  if (item.sessionId === '' && item.draft) {
    const draft = normalizeDraft(item.draft)
    if (!draft) return null
    return {
      paneId: typeof item.paneId === 'string' && item.paneId ? item.paneId : newId('pane'),
      sessionId: '',
      width: clamp(item.width, PANE_MIN_WIDTH, PANE_MAX_WIDTH, PANE_DEFAULT_WIDTH),
      collapsed: bool(item.collapsed, false),
      draft,
    }
  }
  if (typeof item.sessionId !== 'string' || item.sessionId === '') return null
  if (seen.has(item.sessionId)) return null
  seen.add(item.sessionId)
  const paneId = typeof item.paneId === 'string' && item.paneId ? item.paneId : newId('pane')
  return {
    paneId,
    sessionId: item.sessionId,
    width: clamp(item.width, PANE_MIN_WIDTH, PANE_MAX_WIDTH, PANE_DEFAULT_WIDTH),
    collapsed: bool(item.collapsed, false),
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
  }
}

/**
 * Valida un layout persistido (v1 del plan original hasta v4) y devuelve uno
 * completo. Datos ausentes → defaults; entradas inválidas se descartan;
 * ids de pane duplicados y sesiones repetidas se deduplican; el dock por
 * panel de v≤2 migra al layout por sesión. Nunca lanza.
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
  const focusedPaneId =
    typeof input.focusedPaneId === 'string' && panes.some((pane) => pane.paneId === input.focusedPaneId)
      ? input.focusedPaneId
      : null
  const lastExpandedPaneId =
    typeof input.lastExpandedPaneId === 'string' && panes.some((pane) => pane.paneId === input.lastExpandedPaneId)
      ? input.lastExpandedPaneId
      : focusedPaneId
  const focusMode = bool(input.focusMode, false)
  let focusModeSnapshot: Record<string, boolean> | null = null
  if (focusMode) {
    const snapshot = input.focusModeSnapshot && typeof input.focusModeSnapshot === 'object' ? input.focusModeSnapshot : null
    focusModeSnapshot = Object.fromEntries(
      panes.map((pane) => [pane.paneId, snapshot ? bool(snapshot[pane.paneId], pane.collapsed) : pane.collapsed]),
    )
  }
  const notificationsInput = (input.notifications && typeof input.notifications === 'object' ? input.notifications : {}) as Partial<BoardNotificationPrefs>
  const board: PersistedBoard = {
    version: BOARD_SCHEMA_VERSION,
    boardId: typeof input.boardId === 'string' && input.boardId ? input.boardId : base.boardId,
    panes,
    focusedPaneId,
    lastExpandedPaneId,
    focusMode,
    fitToView: bool(input.fitToView, base.fitToView),
    focusModeSnapshot,
    softLimit: clamp(input.softLimit, 0, 100, SOFT_LIMIT_DEFAULT),
    notifications: {
      toasts: bool(notificationsInput.toasts, DEFAULT_NOTIFICATIONS.toasts),
      system: bool(notificationsInput.system, DEFAULT_NOTIFICATIONS.system),
      needsYou: bool(notificationsInput.needsYou, DEFAULT_NOTIFICATIONS.needsYou),
      systemDetails: bool(notificationsInput.systemDetails, DEFAULT_NOTIFICATIONS.systemDetails),
    },
  }
  // Invariante: el foco apunta a un panel expandido o es null.
  const focused = board.panes.find((pane) => pane.paneId === board.focusedPaneId)
  if (focused?.collapsed) board.focusedPaneId = null
  return board
}

export function serializeBoardLayout(state: PersistedBoard): PersistedBoard {
  return {
    version: BOARD_SCHEMA_VERSION,
    boardId: state.boardId,
    panes: state.panes.map((pane) => ({ ...pane })),
    focusedPaneId: state.focusedPaneId,
    lastExpandedPaneId: state.lastExpandedPaneId,
    focusMode: state.focusMode,
    fitToView: state.fitToView,
    focusModeSnapshot: state.focusModeSnapshot ? { ...state.focusModeSnapshot } : null,
    softLimit: state.softLimit,
    notifications: { ...state.notifications },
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

/**
 * Vecino expandido más cercano en el orden del board: primero derecha, luego
 * izquierda. `eligible` excluye paneles que se están retirando.
 */
export function nearestExpandedNeighbor(
  panes: BoardPane[],
  paneId: string,
  eligible: (pane: BoardPane) => boolean = () => true,
): string | null {
  const ok = (pane: BoardPane | undefined): pane is BoardPane => Boolean(pane) && !pane!.collapsed && eligible(pane!)
  const index = panes.findIndex((pane) => pane.paneId === paneId)
  if (index < 0) return panes.find(ok)?.paneId ?? null
  for (let offset = 1; offset < panes.length; offset += 1) {
    const right = panes[index + offset]
    if (ok(right)) return right.paneId
    const left = panes[index - offset]
    if (ok(left)) return left.paneId
  }
  return null
}

/** Vecino más cercano en el orden del board, colapsado o no. */
function nearestNeighbor(panes: BoardPane[], paneId: string): string | null {
  const index = panes.findIndex((pane) => pane.paneId === paneId)
  if (index < 0) return panes[0]?.paneId ?? null
  for (let offset = 1; offset < panes.length; offset += 1) {
    const right = panes[index + offset]
    if (right) return right.paneId
    const left = panes[index - offset]
    if (left) return left.paneId
  }
  return null
}

export const useBoardStore = create<BoardState>((set, get) => {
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
          panes: panes.map((item) => (item.paneId === pane.paneId ? item : { ...item, collapsed: focus ? true : item.collapsed })),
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

  addPane: (sessionId, options = {}) => {
    const existing = get().panes.find((pane) => pane.sessionId === sessionId)
    if (existing) {
      if (options.focus !== false) get().focusPane(existing.paneId)
      return existing
    }
    const pane: BoardPane = {
      paneId: newId('pane'),
      sessionId,
      width: PANE_DEFAULT_WIDTH,
      collapsed: false,
    }
    // Sin preferencias, el lateral empieza cerrado. Una sesión con layout
    // propio (Normal o un panel anterior) lo conserva, abierto o cerrado.
    useSessionDockStore.getState().adoptIfAbsent(sessionId, { visible: false })
    return insertPane(pane, options)
  },

  addDraftPane: (projectId, options = {}) => {
    // Volver a pedir un borrador vacío del mismo destino enfoca el que ya hay.
    const empty = get().panes.find((pane) => isDraftPane(pane) && pane.draft.projectId === projectId && !pane.draft.sessionId
      && !useComposerStore.getState().getDraft(paneDraftKey(pane.paneId)).text.trim()
      && useComposerStore.getState().getDraft(paneDraftKey(pane.paneId)).attachments.length === 0)
    if (empty) {
      if (options.focus !== false) get().focusPane(empty.paneId)
      return empty
    }
    const pane: BoardPane = {
      paneId: newId('pane'),
      sessionId: '',
      width: PANE_DEFAULT_WIDTH,
      collapsed: false,
      // Con la de su proyecto, como en Normal: un proyecto de solo lectura no
      // abre un panel que escribe.
      draft: { projectId, mode: 'build', permissionProfile: projectPermissionDefault(projectId), permissionPicked: false },
    }
    return insertPane(pane, options)
  },

  updatePaneDraft: (paneId, patch) => set((state) => ({
    panes: state.panes.map((pane) => (pane.paneId === paneId && pane.draft ? { ...pane, draft: patchedDraft(pane.draft, patch) } : pane)),
  })),

  materializePane: (paneId, sessionId) => {
    const state = get()
    const pane = state.panes.find((item) => item.paneId === paneId)
    if (!pane || !pane.draft) return
    const existing = state.panes.find((item) => item.sessionId === sessionId)
    if (existing) {
      // La sesión ya tiene panel: el borrador sobra.
      get().removePane(paneId)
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


  removeAllPanes: () => set((state) => {
    if (state.panes.length === 0) return state
    return {
      panes: [],
      focusedPaneId: null,
      lastExpandedPaneId: null,
      focusMode: false,
      focusModeSnapshot: null,
      paneErrors: {},
    }
  }),

  removePane: (paneId) => set((state) => {
    if (!state.panes.some((pane) => pane.paneId === paneId)) return state
    const panes = state.panes.filter((pane) => pane.paneId !== paneId)
    let focusedPaneId = state.focusedPaneId
    if (focusedPaneId === paneId) {
      // En modo foco el resto está colapsado por diseño: el vecino más cercano
      // (derecha, luego izquierda) pasa a ser el foco y se expande abajo.
      focusedPaneId = state.focusMode
        ? nearestExpandedNeighbor(state.panes, paneId, () => true) ?? nearestNeighbor(state.panes, paneId)
        : nearestExpandedNeighbor(state.panes, paneId)
      if (focusedPaneId === paneId) focusedPaneId = null
    }
    if (focusedPaneId && !panes.some((pane) => pane.paneId === focusedPaneId)) focusedPaneId = null
    let next: Partial<BoardState> = {
      panes,
      focusedPaneId,
      lastExpandedPaneId: state.lastExpandedPaneId === paneId ? focusedPaneId : state.lastExpandedPaneId,
    }
    if (state.focusModeSnapshot) {
      const snapshot = { ...state.focusModeSnapshot }
      delete snapshot[paneId]
      next = { ...next, focusModeSnapshot: snapshot }
    }
    if (state.focusMode && focusedPaneId) {
      // Baja del foco en modo foco: el vecino elegido queda expandido.
      next = { ...next, panes: panes.map((pane) => (pane.paneId === focusedPaneId ? { ...pane, collapsed: false } : pane)) }
    }
    const paneErrors = { ...state.paneErrors }
    delete paneErrors[paneId]
    return { ...next, paneErrors }
  }),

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
    if (!pane) return state
    let panes = state.panes
    if (state.focusMode) {
      panes = state.panes.map((item) => ({ ...item, collapsed: item.paneId !== paneId }))
    } else if (pane.collapsed) {
      panes = state.panes.map((item) => (item.paneId === paneId ? { ...item, collapsed: false } : item))
    }
    if (panes === state.panes && state.focusedPaneId === paneId) return state
    return { panes, focusedPaneId: paneId, lastExpandedPaneId: paneId }
  }),

  selectPane: (paneId) => set((state) => {
    if (state.focusMode || state.focusedPaneId === paneId || !state.panes.some((item) => item.paneId === paneId)) return state
    return { focusedPaneId: paneId }
  }),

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
          panes: state.panes.map((item) => ({ ...item, collapsed: item.paneId !== paneId })),
          focusedPaneId: paneId,
          lastExpandedPaneId: paneId,
        }
      }
      return { panes: state.panes.map((item) => (item.paneId === paneId ? { ...item, collapsed: false } : item)) }
    }
    // Colapsar: el ancho preferido se conserva; el foco pasa al vecino expandido.
    const panes = state.panes.map((item) => (item.paneId === paneId ? { ...item, collapsed: true } : item))
    let focusedPaneId = state.focusedPaneId
    if (focusedPaneId === paneId) focusedPaneId = nearestExpandedNeighbor(panes, paneId)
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
    if (state.panes.length === 0 && !state.focusMode) return state
    const cursor = state.focusedPaneId ?? state.lastExpandedPaneId ?? state.panes[0]?.paneId ?? null
    return {
      panes: state.panes.map((pane) => (pane.collapsed ? pane : { ...pane, collapsed: true })),
      focusedPaneId: null,
      lastExpandedPaneId: cursor,
      focusMode: false,
      focusModeSnapshot: null,
    }
  }),

  expandAll: () => set((state) => {
    const panes = state.panes.map((pane) => (pane.collapsed ? { ...pane, collapsed: false } : pane))
    const focusedPaneId = state.focusedPaneId && panes.some((pane) => pane.paneId === state.focusedPaneId)
      ? state.focusedPaneId
      : panes.some((pane) => pane.paneId === state.lastExpandedPaneId) ? state.lastExpandedPaneId : panes[0]?.paneId ?? null
    return { panes, focusedPaneId, focusMode: false, focusModeSnapshot: null }
  }),

  collapseFinished: (statusByPane) => {
    const state = get()
    if (state.focusMode) return 0
    const targets = state.panes.filter((pane) => {
      if (pane.collapsed || pane.paneId === state.focusedPaneId) return false
      const status = statusByPane[pane.paneId]
      return Boolean(status) && COLLAPSIBLE_KINDS.has(status.kind) && status.pendingInterventions === 0 && status.availabilityReady
    })
    if (targets.length === 0) return 0
    const ids = new Set(targets.map((pane) => pane.paneId))
    set({ panes: state.panes.map((pane) => (ids.has(pane.paneId) ? { ...pane, collapsed: true } : pane)) })
    return targets.length
  },

  setFocusMode: (enabled) => set((state) => {
    if (enabled === state.focusMode) return state
    if (enabled) {
      const snapshot = Object.fromEntries(state.panes.map((pane) => [pane.paneId, pane.collapsed]))
      const focus = state.focusedPaneId && state.panes.some((pane) => pane.paneId === state.focusedPaneId)
        ? state.focusedPaneId
        : state.panes.some((pane) => pane.paneId === state.lastExpandedPaneId) ? state.lastExpandedPaneId : state.panes[0]?.paneId ?? null
      return {
        focusMode: true,
        focusModeSnapshot: snapshot,
        focusedPaneId: focus,
        lastExpandedPaneId: focus ?? state.lastExpandedPaneId,
        panes: state.panes.map((pane) => ({ ...pane, collapsed: focus !== null && pane.paneId !== focus })),
      }
    }
    const snapshot = state.focusModeSnapshot ?? {}
    const panes = state.panes.map((pane) => ({ ...pane, collapsed: pane.paneId in snapshot ? snapshot[pane.paneId] : false }))
    let focusedPaneId = state.focusedPaneId
    const focused = panes.find((pane) => pane.paneId === focusedPaneId)
    if (!focused || focused.collapsed) focusedPaneId = focusedPaneId ? nearestExpandedNeighbor(panes, focusedPaneId) : null
    return { focusMode: false, focusModeSnapshot: null, panes, focusedPaneId }
  }),

  reconcileResolvedSessions: (resolved) => {
    const outcome: ReconcileOutcome = { removed: [], unresolved: [] }
    const state = get()
    const keep: BoardPane[] = []
    const paneErrors: Record<string, string> = {}
    for (const pane of state.panes) {
      const resolution = resolved[pane.sessionId]
      if (!resolution || resolution.status === 'active') {
        keep.push(pane)
        continue
      }
      if (resolution.status === 'unknown') {
        keep.push(pane)
        paneErrors[pane.paneId] = resolution.message
        outcome.unresolved.push({ paneId: pane.paneId, sessionId: pane.sessionId, message: resolution.message })
        continue
      }
      outcome.removed.push({ paneId: pane.paneId, sessionId: pane.sessionId, status: resolution.status })
    }
    if (outcome.removed.length === 0 && Object.keys(paneErrors).length === 0 && Object.keys(state.paneErrors).length === 0) {
      return outcome
    }
    let focusedPaneId = state.focusedPaneId
    if (focusedPaneId && !keep.some((pane) => pane.paneId === focusedPaneId)) {
      const kept = new Set(keep.map((pane) => pane.paneId))
      focusedPaneId = nearestExpandedNeighbor(state.panes, focusedPaneId, (pane) => kept.has(pane.paneId))
    }
    const snapshot = state.focusModeSnapshot
      ? Object.fromEntries(Object.entries(state.focusModeSnapshot).filter(([id]) => keep.some((pane) => pane.paneId === id)))
      : null
    set({
      panes: keep,
      focusedPaneId,
      lastExpandedPaneId: keep.some((pane) => pane.paneId === state.lastExpandedPaneId) ? state.lastExpandedPaneId : focusedPaneId,
      focusModeSnapshot: snapshot,
      paneErrors,
    })
    return outcome
  },

  hasSession: (sessionId) => get().panes.some((pane) => pane.sessionId === sessionId),
  paneForSession: (sessionId) => get().panes.find((pane) => pane.sessionId === sessionId),
  hydrate: (layout) => set({ ...normalizeBoard(layout), paneErrors: {} }),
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
