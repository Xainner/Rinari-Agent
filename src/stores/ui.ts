import { create } from 'zustand'
import { applyTheme, getStoredTheme, storeTheme, type Theme } from '../lib/theme'
import {
  applyAccent,
  applyReduceMotion,
  getStoredAccent,
  getStoredReduceMotion,
  storeAccent,
  storeReduceMotion,
  type Accent,
} from '../lib/appearance'
import type { Language } from '../types'
import { useEnvironments } from './environments'

/**
 * `chat` es la vista Normal (nombre interno conservado); `board` es Boards.
 * Ambas son presentaciones del mismo Engine: cambiar de una a otra nunca
 * altera turnos, permisos, modelos ni borradores.
 */
export type View = 'chat' | 'board' | 'settings' | 'engine' | 'workspace' | 'project' | 'schedules'
/** Vistas de trabajo: a una de ellas se vuelve al salir de una vista auxiliar. */
/** Flujos dejó de ser un modo de arriba: vive en el panel lateral (#43). */
export type WorkspaceView = Extract<View, 'chat' | 'board'>
/** `connection` es el nombre viejo de «Resumen»: ahí está ahora la conexión (#97). */
export type ProviderTab = 'summary' | 'connection' | 'models' | 'usage' | 'diagnostics'
/**
 * Proveedor que Ajustes > Proveedores debe abrir al entrar, y en qué pestaña.
 * Se busca por id: el alias puede haber cambiado desde que se guardó el
 * aviso. Es una referencia de navegación; no activa ni cambia nada.
 */
export interface ProviderFocus {
  providerId?: string
  alias?: string
  tab: ProviderTab
}

/** Alcance de la vista Flujos: un proyecto registrado o una sesión suelta. Preferencia, no dato. */
export interface FlowScope {
  kind: 'project' | 'session'
  id: string
}

/** Secciones de Ajustes. Las marcadas con * llegan en fases posteriores. */
export type SettingsSection =
  | 'general'
  | 'shortcuts'
  | 'appearance'
  | 'providers'
  | 'models'
  | 'vision'
  | 'dictation'
  | 'browser'
  | 'notifications'
  | 'context'
  | 'memory'
  | 'agents'
  | 'soul'
  | 'skills'
  | 'mcp'
  | 'plugins'
  | 'tools'
  | 'profiles'
  | 'terminal'
  | 'advanced'
  | 'servers'
  | 'library'
  | 'about'
  | 'presence'
  | 'conversation'

export type ShortcutAction = 'newChat' | 'palette' | 'settings' | 'sidebar' | 'sidePanel' | 'boards' | 'flows' | 'collapsePane' | 'expandPane' | 'projectPicker' | 'nextNeedsYou'
export type ShortcutBindings = Record<ShortcutAction, string>

/**
 * Ctrl+B oculta y vuelve a mostrar el panel lateral (decisión del dueño, #47);
 * la barra lateral pasa a Ctrl+Alt+B (Ctrl+Shift+B es Boards). Cambiarlos es
 * cambiar estas dos líneas (y el acelerador del menú nativo, `native/menu.ts`).
 */
export const SIDE_PANEL_SHORTCUT = 'Ctrl+B'
export const SIDEBAR_SHORTCUT = 'Ctrl+Alt+B'

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindings = {
  newChat: 'Ctrl+N',
  palette: 'Ctrl+K',
  settings: 'Ctrl+,',
  sidebar: SIDEBAR_SHORTCUT,
  sidePanel: SIDE_PANEL_SHORTCUT,
  boards: 'Ctrl+Shift+B',
  flows: 'Ctrl+Shift+L',
  // Colapso/expansión del panel enfocado en Boards; sin acelerador nativo.
  collapsePane: 'Ctrl+Alt+[',
  expandPane: 'Ctrl+Alt+]',
  // El proyecto de una conversación nueva, desde el chip del composer (#42).
  projectPicker: 'Ctrl+Shift+O',
  // Boards: el siguiente panel que te necesita (plan-boards B.4.1).
  nextNeedsYou: 'Ctrl+J',
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key)
    if (v === null) return fallback
    return v === '1'
  } catch {
    return fallback
  }
}

function writeBool(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0')
  } catch {
    /* ignore */
  }
}

function readLang(): Language {
  try {
    return localStorage.getItem('rinari.lang') === 'en' ? 'en' : 'es'
  } catch {
    return 'es'
  }
}

function readCollapsed(): boolean {
  return readBool('rinari.sidebarCollapsed', false)
}

/** Ancho de la barra lateral izquierda desplegada: se arrastra su borde y se recuerda. */
export const SIDEBAR_WIDTH = { min: 220, initial: 278, max: 440 } as const
const SIDEBAR_WIDTH_KEY = 'rinari.sidebarWidth'
const clampSidebarWidth = (width: number) => Math.round(Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, width)))

function readSidebarWidth(): number {
  try {
    const stored = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    return Number.isFinite(stored) && stored > 0 ? clampSidebarWidth(stored) : SIDEBAR_WIDTH.initial
  } catch {
    return SIDEBAR_WIDTH.initial
  }
}

const FLOW_SCOPE_KEY = 'rinari.flowScope'
/** Namespace mientras el hello no ha dicho cuál es el home real. */
export const DEFAULT_FLOW_HOME = 'default'

/** Alcance guardado por Engine home: dos homes distintos tienen ids distintos. */
export type FlowScopeByHome = Record<string, FlowScope>

function asFlowScope(value: unknown): FlowScope | null {
  const parsed = value as Partial<FlowScope> | null
  if (!parsed || (parsed.kind !== 'project' && parsed.kind !== 'session')) return null
  if (typeof parsed.id !== 'string' || !parsed.id) return null
  return { kind: parsed.kind, id: parsed.id }
}

export function readFlowScopes(): FlowScopeByHome {
  try {
    const parsed = JSON.parse(localStorage.getItem(FLOW_SCOPE_KEY) ?? 'null') as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    // Forma antigua: un único alcance sin home. Se adopta bajo el namespace
    // por defecto en vez de tirarlo, y el hello lo reindexa al home real.
    const flat = asFlowScope(parsed)
    if (flat) return { [DEFAULT_FLOW_HOME]: flat }
    const scopes: FlowScopeByHome = {}
    for (const [home, value] of Object.entries(parsed as Record<string, unknown>)) {
      const scope = asFlowScope(value)
      if (home && scope) scopes[home] = scope
    }
    return scopes
  } catch {
    return {}
  }
}

function writeFlowScopes(scopes: FlowScopeByHome): void {
  try {
    if (Object.keys(scopes).length === 0) localStorage.removeItem(FLOW_SCOPE_KEY)
    else localStorage.setItem(FLOW_SCOPE_KEY, JSON.stringify(scopes))
  } catch {
    /* preferencia opcional */
  }
}

function readShortcutBindings(): ShortcutBindings {
  try {
    const stored = JSON.parse(localStorage.getItem('rinari.shortcutBindings') ?? '{}') as Partial<ShortcutBindings>
    // Guardados antes de que existiera el atajo del panel lateral: la barra
    // lateral dejó Ctrl+B, así que no se queda con el atajo del panel.
    if (stored.sidePanel === undefined && stored.sidebar?.toUpperCase() === SIDE_PANEL_SHORTCUT.toUpperCase()) delete stored.sidebar
    return { ...DEFAULT_SHORTCUT_BINDINGS, ...stored }
  } catch {
    return DEFAULT_SHORTCUT_BINDINGS
  }
}

function writeShortcutBindings(bindings: ShortcutBindings): void {
  try {
    localStorage.setItem('rinari.shortcutBindings', JSON.stringify(bindings))
  } catch {
    /* ignore */
  }
}

interface UIState {
  view: View
  /**
   * Alcance elegido en Flujos; se persiste como preferencia
   * (`rinari.flowScope`) **por Engine home**: un id de proyecto solo
   * significa algo dentro del home que lo emitió.
   */
  flowScope: FlowScope | null
  /**
   * El alcance lo eligió una persona en esta ejecución («Ver flujo» o el
   * selector). Un alcance sólo restaurado del disco no cuenta: la vista
   * prefiere lo que se está trabajando ahora, y sólo cae en lo persistido
   * cuando no hay nada activo que mostrar. En memoria, no se persiste.
   */
  flowScopeExplicit: boolean
  /** Home al que pertenece el alcance actual; llega con el hello. */
  flowHomeId: string
  flowScopes: FlowScopeByHome
  /** `explicit: false` para el alcance que resuelve la propia vista al abrirse. */
  setFlowScope: (scope: FlowScope | null, explicit?: boolean) => void
  setFlowHomeId: (homeId: string | null) => void
  /** Última vista de trabajo (Normal, Boards o Flujos); en memoria, no persistida. */
  lastWorkspaceView: WorkspaceView
  settingsSection: SettingsSection
  lang: Language
  sidebarOpen: boolean
  /** Rail colapsado en desktop (solo iconos). Persistido. */
  sidebarCollapsed: boolean
  /** La barra lateral no se dibuja (Presencia a pantalla completa). No se guarda. */
  sidebarHidden: boolean
  setSidebarHidden: (hidden: boolean) => void
  sidebarWidth: number
  paletteOpen: boolean
  theme: Theme
  accent: Accent
  reduceMotion: boolean
  /** Preferencias de chat. Persistidas. */
  enterToSend: boolean
  autoFollow: boolean
  showSuggestions: boolean
  /** Revela identificadores de protocolo junto a las etiquetas narrativas. */
  showTechnicalActivityNames: boolean
  /** Buscar actualizaciones al abrir la app (Avanzado → Actualizaciones). */
  autoCheckUpdates: boolean
  shortcutBindings: ShortcutBindings
  /** Home del proyecto abierto (root). Solo con view 'project'. */
  projectRoot: string | null
  /** Which project that page is: two environments can have the same folder. */
  projectId: string | null
  /** Skill cuya ficha abre la biblioteca al entrar (aviso «Revisar»); en memoria. */
  skillFocus: string | null
  /** Ajustes > Skills con la ficha de `name` abierta, en el entorno `engine` (el que esté en uso, si no se dice). */
  openSkill: (name: string, engine?: string | null) => void
  clearSkillFocus: () => void
  /** Ajustes > Proveedores con esa tarjeta abierta en `tab`; en memoria. */
  providerFocus: ProviderFocus | null
  openProvider: (focus: ProviderFocus, engine?: string | null) => void
  clearProviderFocus: () => void
  /** Ajustes > Conectores con el detalle de ese servidor abierto (la tarjeta del Resumen); en memoria. */
  connectorFocus: string | null
  openConnector: (name: string, engine?: string | null) => void
  clearConnectorFocus: () => void
  /** Abre el selector de modelo del compositor de esa sesión (p. ej. tras un error de créditos); en memoria. */
  modelPickerRequest: { sessionId: string; seq: number } | null
  requestModelPicker: (sessionId: string) => void
  /** Vuelve a la última vista de trabajo (Normal, Boards o Flujos). */
  goBackToWork: () => void
  goChat: () => void
  /** Selección idempotente de Normal (alias de `goChat`). */
  goNormal: () => void
  /** Selección idempotente de Boards. */
  goBoard: () => void
  /** Alterna Normal ↔ Boards; desde una vista auxiliar entra a la alternativa de la última vista de trabajo. */
  toggleBoards: () => void
  goEngine: () => void
  /** Tareas programadas (`scheduled_tasks_v1`). */
  goSchedules: () => void
  /** The task that screen opens with (a notice about it); in memory. */
  scheduleFocus: string | null
  /** Tareas programadas with that task chosen, or just the list, in the environment `engine`. */
  openSchedule: (taskId: string | null, engine?: string | null) => void
  clearScheduleFocus: () => void
  /** Asks the bell to open: a new number, a new request; in memory. */
  bellRequest: number
  openBell: () => void
  goWorkspace: () => void
  goProject: (root: string, projectId?: string | null) => void
  /** `engine`: el entorno cuyos ajustes se abren; sin él, el que esté en uso. */
  goSettings: (section?: SettingsSection, engine?: string | null) => void
  setSettingsSection: (section: SettingsSection) => void
  setLang: (lang: Language) => void
  setSidebarOpen: (open: boolean) => void
  setSidebarCollapsed: (collapsed: boolean) => void
  setSidebarWidth: (width: number) => void
  toggleSidebarCollapsed: () => void
  setPaletteOpen: (open: boolean) => void
  togglePalette: () => void
  setTheme: (theme: Theme) => void
  setAccent: (accent: Accent) => void
  setReduceMotion: (reduce: boolean) => void
  setEnterToSend: (on: boolean) => void
  setAutoFollow: (on: boolean) => void
  setShowSuggestions: (on: boolean) => void
  setShowTechnicalActivityNames: (on: boolean) => void
  setAutoCheckUpdates: (on: boolean) => void
  setShortcutBinding: (action: ShortcutAction, shortcut: string) => void
  resetShortcutBindings: () => void
}

const initialAccent = typeof window === 'undefined' ? 'nebula' : getStoredAccent()
const initialMotion = typeof window === 'undefined' ? false : getStoredReduceMotion()
if (typeof window !== 'undefined') {
  applyAccent(initialAccent)
  applyReduceMotion(initialMotion)
}

/** What a card or a notice names (a skill, a connector) is looked for where it lives. */
function editIn(engine: string | null | undefined): void {
  if (engine) useEnvironments.getState().setSettingsEngine(engine)
}

/** Estado de shell (vista, sidebar, paleta, tema, prefs). Lo caliente (sesiones, streaming) sigue en los servicios. */
export const useUIStore = create<UIState>((set) => ({
  view: 'chat',
  lastWorkspaceView: 'chat',
  projectRoot: null,
  projectId: null,
  settingsSection: 'general',
  lang: typeof window === 'undefined' ? 'es' : readLang(),
  sidebarOpen: false,
  sidebarCollapsed: typeof window === 'undefined' ? false : readCollapsed(),
  sidebarWidth: typeof window === 'undefined' ? SIDEBAR_WIDTH.initial : readSidebarWidth(),
  paletteOpen: false,
  theme: typeof window === 'undefined' ? 'system' : getStoredTheme(),
  accent: initialAccent,
  reduceMotion: initialMotion,
  enterToSend: typeof window === 'undefined' ? true : readBool('rinari.enterToSend', true),
  autoFollow: typeof window === 'undefined' ? true : readBool('rinari.autoFollow', true),
  showSuggestions:
    typeof window === 'undefined' ? true : readBool('rinari.showSuggestions', true),
  showTechnicalActivityNames:
    typeof window === 'undefined' ? false : readBool('rinari.showTechnicalActivityNames', false),
  autoCheckUpdates: typeof window === 'undefined' ? true : readBool('rinari.autoCheckUpdates', true),
  shortcutBindings: typeof window === 'undefined' ? DEFAULT_SHORTCUT_BINDINGS : readShortcutBindings(),
  goChat: () => set({ view: 'chat', lastWorkspaceView: 'chat', sidebarOpen: false, projectRoot: null }),
  goNormal: () => set({ view: 'chat', lastWorkspaceView: 'chat', sidebarOpen: false, projectRoot: null }),
  goBoard: () => set({ view: 'board', lastWorkspaceView: 'board', sidebarOpen: false, projectRoot: null }),
  flowHomeId: DEFAULT_FLOW_HOME,
  flowScopes: typeof window === 'undefined' ? {} : readFlowScopes(),
  flowScope:
    typeof window === 'undefined' ? null : readFlowScopes()[DEFAULT_FLOW_HOME] ?? null,
  flowScopeExplicit: false,
  setFlowScope: (flowScope, explicit = true) => set((s) => {
    const scopes = { ...s.flowScopes }
    if (flowScope) scopes[s.flowHomeId] = flowScope
    else delete scopes[s.flowHomeId]
    writeFlowScopes(scopes)
    return { flowScope, flowScopes: scopes, flowScopeExplicit: explicit && flowScope !== null }
  }),
  setFlowHomeId: (homeId) => set((s) => {
    const next = homeId || DEFAULT_FLOW_HOME
    if (s.flowHomeId === next) return s
    const scopes = { ...s.flowScopes }
    // Lo elegido antes del hello quedó bajo el namespace por defecto: se
    // adopta al home real, sin pisar lo que ese home ya tuviera.
    if (s.flowHomeId === DEFAULT_FLOW_HOME && next !== DEFAULT_FLOW_HOME && scopes[DEFAULT_FLOW_HOME]) {
      if (!scopes[next]) scopes[next] = scopes[DEFAULT_FLOW_HOME]
      delete scopes[DEFAULT_FLOW_HOME]
      writeFlowScopes(scopes)
    }
    // El alcance del home nuevo viene del disco, no de una elección de ahora.
    return { flowHomeId: next, flowScopes: scopes, flowScope: scopes[next] ?? null, flowScopeExplicit: false }
  }),
  toggleBoards: () => set((s) => {
    const current = s.view === 'chat' || s.view === 'board' ? s.view : s.lastWorkspaceView
    const next: WorkspaceView = current === 'board' ? 'chat' : 'board'
    return { view: next, lastWorkspaceView: next, sidebarOpen: false, projectRoot: null }
  }),
  goEngine: () => set({ view: 'engine', sidebarOpen: false, projectRoot: null }),
  goSchedules: () => {
    set({ view: 'schedules', sidebarOpen: false, projectRoot: null, scheduleFocus: null })
    // Asked for from the app they are the ones of the environment in use, also
    // when a notice had left another's on screen.
    useEnvironments.getState().setSettingsEngine(null)
  },
  scheduleFocus: null,
  openSchedule: (taskId, engine) => {
    set({ view: 'schedules', sidebarOpen: false, projectRoot: null, scheduleFocus: taskId })
    editIn(engine)
  },
  clearScheduleFocus: () => set({ scheduleFocus: null }),
  bellRequest: 0,
  openBell: () => set((s) => ({ bellRequest: s.bellRequest + 1 })),
  goWorkspace: () => set({ view: 'workspace', sidebarOpen: false, projectRoot: null }),
  goProject: (root, projectId = null) => set({ view: 'project', sidebarOpen: false, projectRoot: root, projectId }),
  goSettings: (section = 'general', engine) => {
    set({ view: 'settings', sidebarOpen: false, settingsSection: section, projectRoot: null })
    editIn(engine)
  },
  skillFocus: null,
  openSkill: (name, engine) => {
    set({ view: 'settings', sidebarOpen: false, settingsSection: 'skills', projectRoot: null, skillFocus: name })
    editIn(engine)
  },
  clearSkillFocus: () => set({ skillFocus: null }),
  providerFocus: null,
  openProvider: (focus, engine) => {
    set({ view: 'settings', sidebarOpen: false, settingsSection: 'providers', projectRoot: null, providerFocus: focus })
    editIn(engine)
  },
  clearProviderFocus: () => set({ providerFocus: null }),
  connectorFocus: null,
  openConnector: (name, engine) => {
    set({ view: 'settings', sidebarOpen: false, settingsSection: 'mcp', projectRoot: null, connectorFocus: name })
    editIn(engine)
  },
  clearConnectorFocus: () => set({ connectorFocus: null }),
  modelPickerRequest: null,
  requestModelPicker: (sessionId) =>
    set((s) => ({ modelPickerRequest: { sessionId, seq: (s.modelPickerRequest?.seq ?? 0) + 1 } })),
  goBackToWork: () => set((s) => ({ view: s.lastWorkspaceView, sidebarOpen: false, projectRoot: null })),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setLang: (lang) => {
    try {
      localStorage.setItem('rinari.lang', lang)
    } catch {
      /* ignore */
    }
    set({ lang })
  },
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  sidebarHidden: false,
  setSidebarHidden: (hidden) => set({ sidebarHidden: hidden }),
  setSidebarCollapsed: (collapsed) => {
    writeBool('rinari.sidebarCollapsed', collapsed)
    set({ sidebarCollapsed: collapsed })
  },
  setSidebarWidth: (width) => {
    const next = clampSidebarWidth(width)
    try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next)) } catch { /* sin almacenamiento: solo en memoria */ }
    set({ sidebarWidth: next })
  },
  toggleSidebarCollapsed: () =>
    set((s) => {
      writeBool('rinari.sidebarCollapsed', !s.sidebarCollapsed)
      return { sidebarCollapsed: !s.sidebarCollapsed }
    }),
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  togglePalette: () => set((s) => ({ paletteOpen: !s.paletteOpen })),
  setTheme: (theme) => {
    storeTheme(theme)
    applyTheme(theme)
    set({ theme })
  },
  setAccent: (accent) => {
    storeAccent(accent)
    applyAccent(accent)
    set({ accent })
  },
  setReduceMotion: (reduce) => {
    storeReduceMotion(reduce)
    applyReduceMotion(reduce)
    set({ reduceMotion: reduce })
  },
  setEnterToSend: (on) => {
    writeBool('rinari.enterToSend', on)
    set({ enterToSend: on })
  },
  setAutoFollow: (on) => {
    writeBool('rinari.autoFollow', on)
    set({ autoFollow: on })
  },
  setShowSuggestions: (on) => {
    writeBool('rinari.showSuggestions', on)
    set({ showSuggestions: on })
  },
  setShowTechnicalActivityNames: (on) => {
    writeBool('rinari.showTechnicalActivityNames', on)
    set({ showTechnicalActivityNames: on })
  },
  setAutoCheckUpdates: (on) => {
    writeBool('rinari.autoCheckUpdates', on)
    set({ autoCheckUpdates: on })
  },
  setShortcutBinding: (action, shortcut) => set((state) => {
    const shortcutBindings = { ...state.shortcutBindings, [action]: shortcut }
    writeShortcutBindings(shortcutBindings)
    return { shortcutBindings }
  }),
  resetShortcutBindings: () => {
    writeShortcutBindings(DEFAULT_SHORTCUT_BINDINGS)
    set({ shortcutBindings: DEFAULT_SHORTCUT_BINDINGS })
  },
}))

// The environment being edited belongs to the screen that edits it: another
// screen lets it go, even when that one was left before it got to load.
useUIStore.subscribe((state, before) => {
  if (state.view !== before.view) useEnvironments.getState().setSettingsEngine(null)
})
