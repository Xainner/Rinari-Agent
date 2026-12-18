/**
 * Registro de los canales IPC del main (documento 02 §3.1 y §6.1).
 *
 * El despachador genérico vive **aquí**, no en el preload: acepta solo
 * comandos del inventario vigente (AGENTS.md, «Comandos e intenciones») y
 * valida sus argumentos en ejecución. No es una puerta pública para cualquier canal o método que
 * llegue desde una página.
 *
 * Todo handler comprueba primero el emisor, y después los datos. Un fallo
 * vuelve como resultado con código, no como excepción serializada: el
 * renderer necesita el código de máquina para decidir.
 */

import { ipcMain, type IpcMainInvokeEvent } from 'electron'

import { assertOrbTranscript, assertOrbView, type OrbSettings, type OrbTranscript, type OrbView } from '../../shared/orb'
import { assertHandsView, type HandsView } from '../../shared/hands'
import { WAKE_FRAME_BYTES, WAKE_THRESHOLD_MAX, WAKE_THRESHOLD_MIN } from '../../shared/wake'

import {
  CHANNEL,
  CONTEXT_MENU_ROLES,
  type BridgeResult,
  type ContextMenuItemWire,
  type ContextMenuRequest,
  type ContextMenuRole,
  type BrowserSlotLayoutRequest,
  type BrowserSlotLease,
  type BackgroundPatch,
  type BackgroundSettings,
  type HostSettings,
  type ReviewExportRequest,
  type HostSettingsPatch,
  type DiagnosticsExportResult,
  type DiagnosticsPreview,
  type KeepFileRequest,
  type KeptFile,
  type OpenExternalFileRequest,
  type WorkspaceMedia,
  type OpenFilesRequest,
  type OpenJsonRequest,
  type OpenJsonResult,
  type SaveJsonRequest,
  type SaveJsonResult,
  type NotificationActionId,
  type SystemNotificationRequest,
  type FlowScopeRequest,
  type EnginesView,
  type OutsidePatch,
  type OutsideView,
  type PairServerRequest,
  type RemoteEngine,
  type SecretCopyRequest,
  type SecretCopyResult,
  type SignInRelayRequest,
  type SignInRelayStart,
} from '../../shared/contracts'
import {
  ValidationError,
  assertClipboardText,
  assertCommandName,
  assertCommandParams,
  assertFiniteNumber,
  assertFlowScope,
  assertOpenableUrl,
  assertString,
} from '../../shared/validation'
import type { SenderRegistry } from './validateSender'
import { assertBackgroundPatch } from '../native/background'
import { assertHostSettingsPatch } from '../native/hostSettings'
import { assertIndicators, type AttentionIndicators } from '../native/indicators'
import { assertOpenJson, assertSaveJson } from '../native/jsonFiles'
import {
  MIGRATION_ALLOWED_KEYS,
  MIGRATION_MAX_ENTRIES,
  MIGRATION_MAX_TOTAL_BYTES,
  MIGRATION_MAX_VALUE_BYTES,
} from '../../shared/migration'

const MIGRATION_KEYS = new Set<string>(MIGRATION_ALLOWED_KEYS)

function assertMigrationPreferences(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError('preferences must be an object')
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > MIGRATION_MAX_ENTRIES) throw new ValidationError('too many preference entries')
  let total = 0
  const result: Record<string, string> = Object.create(null) as Record<string, string>
  for (const [key, raw] of entries) {
    if (!MIGRATION_KEYS.has(key)) throw new ValidationError(`preference key is not allowed: ${key}`)
    if (typeof raw !== 'string') throw new ValidationError(`preference value must be text: ${key}`)
    const bytes = Buffer.byteLength(raw, 'utf8')
    if (bytes > MIGRATION_MAX_VALUE_BYTES) throw new ValidationError(`preference value is too large: ${key}`)
    total += bytes + Buffer.byteLength(key, 'utf8')
    if (total > MIGRATION_MAX_TOTAL_BYTES) throw new ValidationError('preference export is too large')
    result[key] = raw
  }
  return result
}

/** `local` o el id (UUID) de un servidor emparejado. */
export function assertEngineId(value: unknown): string {
  if (value === 'local') return value
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) {
    throw new ValidationError('engine id must be "local" or a paired server id')
  }
  return value
}

const LIBRARY_KEY = /^[^\u0000-\u001f]{1,300}$/

/** De qué entorno a cuál, qué y cuál: nunca la clave pública, que pone main. */
export function assertSecretCopy(value: unknown): SecretCopyRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('secret copy must be an object')
  const raw = value as Record<string, unknown>
  const from = assertEngineId(raw.from)
  const to = assertEngineId(raw.to)
  if (from === to) throw new ValidationError('secret copy needs two environments')
  if (raw.kind !== 'provider' && raw.kind !== 'mcp_remote') throw new ValidationError('secret copy kind must be provider or mcp_remote')
  if (typeof raw.key !== 'string' || !LIBRARY_KEY.test(raw.key)) throw new ValidationError('secret copy key is not valid')
  return { from, to, kind: raw.kind, key: raw.key }
}

/** El entorno y el conector de un inicio de sesión con el navegador de este equipo. */
export function assertSignInRelay(value: unknown): SignInRelayRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('sign-in relay must be an object')
  const raw = value as Record<string, unknown>
  const engine = assertEngineId(raw.engine)
  if (engine === 'local') throw new ValidationError('this computer signs in on its own')
  if (typeof raw.name !== 'string' || !raw.name.trim() || !LIBRARY_KEY.test(raw.name)) throw new ValidationError('connector name is not valid')
  if (raw.kind !== undefined && raw.kind !== 'mcp' && raw.kind !== 'provider') throw new ValidationError('sign-in relay kind must be mcp or provider')
  return raw.kind === 'provider' ? { engine, name: raw.name, kind: 'provider' } : { engine, name: raw.name }
}

/** `remote`: `null` (apagado) o el id de un servidor emparejado; `keepAwake`: booleano. */
export function assertOutsidePatch(value: unknown): OutsidePatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('outside patch must be an object')
  const raw = value as Record<string, unknown>
  for (const key of Object.keys(raw)) {
    if (key !== 'remote' && key !== 'keepAwake') throw new ValidationError(`unknown outside field: ${key}`)
  }
  const patch: OutsidePatch = {}
  if ('remote' in raw) {
    if (raw.remote === null) patch.remote = null
    else if (typeof raw.remote === 'string' && /^[0-9a-f-]{36}$/i.test(raw.remote)) patch.remote = raw.remote
    else throw new ValidationError('remote must be null or a paired server id')
  }
  if ('keepAwake' in raw) {
    if (typeof raw.keepAwake !== 'boolean') throw new ValidationError('keepAwake must be a boolean')
    patch.keepAwake = raw.keepAwake
  }
  return patch
}

/** Solo cadenas cortas y las claves conocidas: main valida la forma, la dirección la valida el emparejamiento. */
export function assertPairRequest(value: unknown): PairServerRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('pair request must be an object')
  const out: PairServerRequest = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (key !== 'link' && key !== 'server' && key !== 'code' && key !== 'name') {
      throw new ValidationError(`unknown pair field: ${key}`)
    }
    if (raw === undefined || raw === null) continue
    if (typeof raw !== 'string' || raw.length > 2048) throw new ValidationError(`${key} must be a string up to 2048 chars`)
    out[key] = raw
  }
  return out
}

/** Lo que el main sabe hacer; lo aporta `index.ts` al registrar. */
export interface HostServices {
  engine: {
    status(): unknown
    start(): Promise<unknown>
    shutdown(): Promise<unknown>
    restart(): Promise<unknown>
    /** `engine`: el entorno que nombra el renderer (`local` o un servidor); si falta, lo decide main. */
    request(method: string, params?: Record<string, unknown>, engine?: string): Promise<unknown>
  }
  /** «Conectar a mi servidor». El token nunca vuelve al renderer. */
  engines: {
    list(): EnginesView
    pair(request: PairServerRequest): Promise<RemoteEngine>
    use(id: string): Promise<EnginesView>
    forget(id: string): Promise<EnginesView>
    /** «Usar este equipo desde fuera» (E3). */
    outside(): OutsideView
    setOutside(patch: OutsidePatch): Promise<OutsideView>
    /** Tu biblioteca (E7c): la clave viaja sellada de un Engine a otro; aquí solo vuelve lo que se llenó. */
    copySecret(request: SecretCopyRequest): Promise<SecretCopyResult>
    signInRelayStart(request: SignInRelayRequest): Promise<SignInRelayStart>
    signInRelayCancel(request: SignInRelayRequest): Promise<void>
  }
  window: {
    minimize(): void
    toggleMaximize(): void
    requestClose(): void
    clampToWorkArea(): Promise<void>
  }
  dialog: {
    openFiles(options: OpenFilesRequest): Promise<string[] | null>
    saveJson(request: SaveJsonRequest): Promise<SaveJsonResult>
    openJson(request: OpenJsonRequest): Promise<OpenJsonResult | null>
  }
  opener: { openUrl(url: string): Promise<void> }
  files: {
    openExternal(request: OpenExternalFileRequest): Promise<void>
    revealInFolder(request: OpenExternalFileRequest): Promise<void>
    media(request: OpenExternalFileRequest): Promise<WorkspaceMedia>
    keep(request: KeepFileRequest): Promise<KeptFile>
  }
  clipboard: { writeText(text: string): void | Promise<void> }
  images: {
    copy(request: OpenExternalFileRequest): Promise<void>
    save(request: OpenExternalFileRequest): Promise<{ saved: boolean }>
  }
  diagnostics: {
    preview(): Promise<DiagnosticsPreview>
    export(): Promise<DiagnosticsExportResult>
    exportReview(request: ReviewExportRequest): Promise<DiagnosticsExportResult>
  }
  /**
   * El orbe de Presencia (idea-orbe.md §3): el renderer publica en qué anda
   * ella y responde al dictado de la burbuja; Ajustes enciende o apaga el orbe.
   */
  orb: {
    publish(view: OrbView): void
    transcript(reply: OrbTranscript): void
    settings(): OrbSettings
    setShown(shown: boolean): OrbSettings
  }
  /** «Rinari está usando tu PC»: el renderer publica qué chats usan las manos. */
  hands: {
    publish(view: HandsView): void
  }
  /** «Oye Rinari»: el detector local (electron/main/voice/wake.ts). */
  wake: {
    start(threshold: number): void
    stop(): void
    frame(pcm: ArrayBuffer): void
  }
  /** Bandeja al cerrar e inicio con el sistema: preferencias que main necesita antes que el renderer. */
  app: {
    background(): BackgroundSettings
    setBackground(patch: BackgroundPatch): BackgroundSettings
    /** Idioma de la interfaz para lo que pinta main (menú, bandeja, diálogos). */
    setLanguage(language: 'es' | 'en'): void
    /** Número de chats pendientes y marca de la bandeja (indicators.ts). */
    setIndicators(state: AttentionIndicators): void
    /** Abre un lugar conocido: la carpeta de Rinari, sus registros o el RINARI.md global. */
    openFolder(place: 'home' | 'logs' | 'instructions'): Promise<void>
    hostSettings(): HostSettings
    setHostSettings(patch: HostSettingsPatch): HostSettings
    relaunch(): Promise<void>
    stableReturnPreview(): Promise<import('../../shared/contracts').StableReturnPreview>
    /** Restaura la copia elegida con el Engine apagado, abre la normal y cierra la Nightly. */
    stableReturnApply(name: string): Promise<void>
  }
  contextMenu: { show(request: ContextMenuRequest): Promise<void> }
  notifications: {
    support(): { canSend: boolean; canActivateTarget: boolean }
    send(notification: SystemNotificationRequest): boolean
  }
  updates: {
    check(): Promise<unknown>
    snapshot(): unknown
    download(): Promise<unknown>
    apply(confirmed?: boolean): Promise<void>
  }
  migration: {
    status(): Promise<unknown>
    stage(): Promise<unknown>
    commit(token: string, preferences: Record<string, string>): Promise<unknown>
    verify(token: string): Promise<unknown>
    fail(token: string | undefined, message: string): Promise<unknown>
    retry(): Promise<unknown>
  }
  handoff: { initial(): { project: string | null; session: string | null } }
  /** Flujos de un proyecto o de una sesión (`project_flow_v1`). */
  flow: { get(scope: FlowScopeRequest): Promise<unknown> }
  /**
   * Browser nativo (documento 03 §6.1). Intenciones, no primitivas: el
   * renderer no nombra una ventana, un `webContentsId` ni un método CDP.
   */
  browser: {
    context(sessionId: string): Promise<unknown>
    prepare(sessionId: string): Promise<unknown>
    attachSlot(sessionId: string): Promise<BrowserSlotLease>
    updateSlot(request: BrowserSlotLayoutRequest): Promise<void>
    detachSlot(slotId: string): Promise<void>
    selectTarget(sessionId: string, targetId: string): Promise<unknown>
    setControl(
      sessionId: string,
      owner: 'agent' | 'user',
      expectedRevision?: number,
      automatic?: boolean,
    ): Promise<unknown>
    navigate(sessionId: string, url: string): Promise<unknown>
    history(sessionId: string, action: BrowserHistoryAction): Promise<unknown>
    newTab(sessionId: string, url: string | undefined): Promise<unknown>
    closeTab(sessionId: string, targetId: string): Promise<unknown>
    clearData(): Promise<void>
    preview(sessionId: string): Promise<unknown>
    diagnostics(): { layoutSlots: number }
  }
}

function failure(code: string, message: string): BridgeResult<never> {
  return { ok: false, error: { code, message } }
}

function toResult(error: unknown): BridgeResult<never> {
  if (error instanceof ValidationError) return failure(error.code, error.message)
  const code = (error as { code?: unknown })?.code
  const message = error instanceof Error ? error.message : String(error)
  const result = failure(typeof code === 'string' ? code : 'HOST_ERROR', message)
  // What the Engine said about the error travels with it: whether retrying
  // helps and its data (provider that failed, HTTP status…).
  const { retryable, details } = (error ?? {}) as { retryable?: unknown; details?: unknown }
  if (!result.ok && typeof retryable === 'boolean') result.error.retryable = retryable
  if (!result.ok && details && typeof details === 'object' && !Array.isArray(details)) {
    result.error.details = details as Record<string, unknown>
  }
  return result
}

/**
 * Envuelve un handler: comprueba el emisor, ejecuta y normaliza el resultado.
 * Un mensaje de un emisor no autorizado se rechaza sin llegar al servicio.
 */
export function guarded<T>(
  registry: SenderRegistry,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T> | T,
): (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<BridgeResult<T>> {
  return async (event, ...args) => {
    const verdict = registry.check({
      id: event.sender.id,
      isMainFrame: event.senderFrame?.parent === null,
      url: event.senderFrame?.url ?? '',
    })
    if (!verdict.allowed) {
      // No se detalla qué falló: es información útil solo para quien sondea.
      console.warn(`[rinari] IPC rechazado (${verdict.reason})`)
      return failure('FORBIDDEN', 'sender is not authorized')
    }
    try {
      return { ok: true, value: await handler(event, ...args) }
    } catch (error) {
      return toResult(error)
    }
  }
}

function assertContextMenu(value: unknown): ContextMenuRequest {
  if (!value || typeof value !== 'object') throw new ValidationError('context menu request must be an object')
  const raw = value as Record<string, unknown>
  const items = raw.items
  if (!Array.isArray(items) || items.length === 0 || items.length > 40) {
    throw new ValidationError('context menu needs between 1 and 40 items')
  }
  const roles = new Set<string>(CONTEXT_MENU_ROLES)
  const parsed: ContextMenuItemWire[] = items.map((item) => {
    if (!item || typeof item !== 'object') throw new ValidationError('context menu item must be an object')
    const entry = item as Record<string, unknown>
    const text = assertString(entry.text, 'item.text', 200)
    if (entry.kind === 'role') {
      if (typeof entry.role !== 'string' || !roles.has(entry.role)) {
        throw new ValidationError('unknown context menu role')
      }
      return { kind: 'role', role: entry.role as ContextMenuRole, text }
    }
    if (entry.kind === 'action') {
      return { kind: 'action', text, id: assertString(entry.id, 'item.id', 64) }
    }
    throw new ValidationError('unknown context menu item kind')
  })
  return { items: parsed, x: assertFiniteNumber(raw.x, 'x'), y: assertFiniteNumber(raw.y, 'y') }
}

/**
 * Una notificación acotada: el cuerpo lo compone el renderer y podría llevar
 * texto del modelo, así que se recorta en vez de dejarlo crecer.
 */
function assertNotification(value: unknown): SystemNotificationRequest {
  if (!value || typeof value !== 'object') throw new ValidationError('notification must be an object')
  const raw = value as Record<string, unknown>
  const target = raw.target
  if (target !== undefined && (typeof target !== 'object' || target === null || Array.isArray(target))) {
    throw new ValidationError('notification target must be an object')
  }
  const entry = (target ?? {}) as Record<string, unknown>
  const actions = raw.actions === undefined ? undefined : (() => {
    if (!Array.isArray(raw.actions) || raw.actions.length > 2) throw new ValidationError('notification actions must be a list of at most 2')
    return raw.actions.map((item) => {
      const action = (item ?? {}) as Record<string, unknown>
      if (action.id !== 'open' && action.id !== 'review-plan' && action.id !== 'send-reply') throw new ValidationError('unknown notification action')
      return { id: action.id as NotificationActionId, label: assertString(action.label, 'label', 40) }
    })
  })()
  const reply = raw.reply === undefined ? undefined : (() => {
    const value = (raw.reply ?? {}) as Record<string, unknown>
    return { placeholder: assertString(value.placeholder, 'placeholder', 80) }
  })()
  return {
    title: assertString(raw.title, 'title', 120),
    body: assertString(raw.body, 'body', 400),
    silent: raw.silent === true,
    target: {
      sessionId: entry.sessionId === undefined ? undefined : assertString(entry.sessionId, 'sessionId', 128),
      turnId: entry.turnId === undefined ? undefined : assertString(entry.turnId, 'turnId', 128),
      proposalId: entry.proposalId === undefined ? undefined : assertString(entry.proposalId, 'proposalId', 128),
    },
    ...(actions ? { actions } : {}),
    ...(reply ? { reply } : {}),
  }
}

/** La ruta no se valida aquí: la valida el Engine antes de abrirla. */
/** Una ruta vacía nunca llega al Engine (#67): el renderer dice «Este enlace no apunta a un archivo». */
function assertNonEmptyPath(value: unknown): string {
  const path = assertString(value, 'path', 4096)
  if (!path.trim()) throw new ValidationError('path must not be empty')
  return path
}

function assertOpenExternal(value: unknown): OpenExternalFileRequest {
  if (!value || typeof value !== 'object') throw new ValidationError('request must be an object')
  const raw = value as Record<string, unknown>
  return {
    session_id: assertString(raw.session_id, 'session_id', 128),
    path: assertNonEmptyPath(raw.path),
    turn_id: raw.turn_id === undefined || raw.turn_id === null ? undefined : assertString(raw.turn_id, 'turn_id', 128),
  }
}


function assertKeepFile(value: unknown): KeepFileRequest {
  if (!value || typeof value !== 'object') throw new ValidationError('request must be an object')
  const raw = value as Record<string, unknown>
  return { path: assertNonEmptyPath(raw.path), slot: assertString(raw.slot, 'slot', 64) }
}

function assertOpenFiles(value: unknown): OpenFilesRequest {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError('dialog options must be an object')
  }
  const raw = value as Record<string, unknown>
  for (const flag of ['multiple', 'directory'] as const) {
    if (raw[flag] !== undefined && typeof raw[flag] !== 'boolean') {
      throw new ValidationError(`${flag} must be a boolean`)
    }
  }
  return {
    multiple: raw.multiple as boolean | undefined,
    directory: raw.directory as boolean | undefined,
    title: raw.title === undefined ? undefined : assertString(raw.title, 'title', 200),
  }
}

function assertRect(value: unknown, field: string): {
  x: number
  y: number
  width: number
  height: number
} {
  if (!value || typeof value !== 'object') throw new ValidationError(`${field} must be an object`)
  const raw = value as Record<string, unknown>
  return {
    x: assertFiniteNumber(raw.x, `${field}.x`),
    y: assertFiniteNumber(raw.y, `${field}.y`),
    width: assertFiniteNumber(raw.width, `${field}.width`),
    height: assertFiniteNumber(raw.height, `${field}.height`),
  }
}

/**
 * Geometría del slot. Se valida aquí **y** en el coordinador: este extremo
 * comprueba la forma, y aquel las reglas de admisión —revisión creciente,
 * dentro de la ventana—. Ninguno confía en que el otro lo haya hecho.
 */
function assertSlotLayout(value: unknown): BrowserSlotLayoutRequest {
  if (!value || typeof value !== 'object') throw new ValidationError('layout must be an object')
  const raw = value as Record<string, unknown>
  const revision = assertFiniteNumber(raw.layout_revision, 'layout_revision')
  const depth = assertFiniteNumber(raw.overlay_depth, 'overlay_depth')
  if (!Number.isInteger(revision) || revision < 0) {
    throw new ValidationError('layout_revision must be a non-negative integer')
  }
  if (!Number.isInteger(depth) || depth < 0) {
    throw new ValidationError('overlay_depth must be a non-negative integer')
  }
  if (typeof raw.shown !== 'boolean') throw new ValidationError('shown must be a boolean')
  const occlusions = raw.occlusions
  if (occlusions !== undefined && (!Array.isArray(occlusions) || occlusions.length > 6)) {
    throw new ValidationError('occlusions must be an array of at most 6 rectangles')
  }
  const parsedOcclusions = Array.isArray(occlusions)
    ? occlusions.map((rect, index) => assertRect(rect, `occlusions[${index}]`))
    : undefined
  if (parsedOcclusions?.some((rect) => rect.width <= 0 || rect.height <= 0)) {
    throw new ValidationError('occlusions must have positive area')
  }
  return {
    slot_id: assertString(raw.slot_id, 'slot_id', 128),
    logical_bounds: assertRect(raw.logical_bounds, 'logical_bounds'),
    visible_bounds: assertRect(raw.visible_bounds, 'visible_bounds'),
    shown: raw.shown,
    layout_revision: revision,
    overlay_depth: depth,
    occlusions: parsedOcclusions,
  }
}

export type BrowserHistoryAction = 'back' | 'forward' | 'reload' | 'stop'

/** Solo estas cuatro: la toolbar no navega a ningún sitio que no haya visitado. */
function assertHistoryAction(value: unknown): BrowserHistoryAction {
  if (value !== 'back' && value !== 'forward' && value !== 'reload' && value !== 'stop') {
    throw new ValidationError('action must be "back", "forward", "reload" or "stop"')
  }
  return value
}

function assertControlOwner(value: unknown): 'agent' | 'user' {
  if (value !== 'agent' && value !== 'user') {
    throw new ValidationError('owner must be "agent" or "user"')
  }
  return value
}

function assertOptionalBoolean(value: unknown, name: string): boolean | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'boolean') throw new ValidationError(`${name} must be a boolean`)
  return value
}

function assertExpectedRevision(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  // `true` es un número en muchas comprobaciones laxas; aquí no.
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ValidationError('expected_revision must be a non-negative integer')
  }
  return value
}

/** Registra todos los canales. Devuelve la función que los retira. */
/** Lo que llega del renderer para el paquete de revisión: solo texto y un nombre de archivo. */
function assertReviewExport(value: unknown): ReviewExportRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('review export must be an object')
  const raw = value as Record<string, unknown>
  const files = raw.files
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new ValidationError('files must be an object')
  const clean: Record<string, string> = {}
  let size = 0
  for (const [name, text] of Object.entries(files)) {
    if (!/^[\w.-]{1,80}$/.test(name) || typeof text !== 'string') throw new ValidationError('files must map simple names to text')
    size += text.length
    clean[name] = text
  }
  if (size > 200 * 1024 * 1024) throw new ValidationError('review export is too large')
  const stamp = (field: unknown) => (typeof field === 'string' && field.length <= 40 ? field : null)
  const suggested = typeof raw.suggestedName === 'string' && /^[\w.-]{1,120}\.zip$/.test(raw.suggestedName) ? raw.suggestedName : 'rinari-revision.zip'
  return { files: clean, from: stamp(raw.from), to: stamp(raw.to), includeLogs: raw.includeLogs === true, suggestedName: suggested }
}

export function registerIpc(registry: SenderRegistry, services: HostServices): () => void {
  const handlers: Array<[string, Parameters<typeof ipcMain.handle>[1]]> = [
    [CHANNEL.engineStatus, guarded(registry, () => services.engine.status())],
    [CHANNEL.engineStart, guarded(registry, () => services.engine.start())],
    [CHANNEL.engineShutdown, guarded(registry, () => services.engine.shutdown())],
    [CHANNEL.engineRestart, guarded(registry, () => services.engine.restart())],
    [CHANNEL.enginesList, guarded(registry, () => services.engines.list())],
    [CHANNEL.enginesPair, guarded(registry, (_event, request) => services.engines.pair(assertPairRequest(request)))],
    [CHANNEL.enginesUse, guarded(registry, (_event, id) => services.engines.use(assertEngineId(id)))],
    [CHANNEL.enginesForget, guarded(registry, (_event, id) => services.engines.forget(assertEngineId(id)))],
    [CHANNEL.enginesOutsideGet, guarded(registry, () => services.engines.outside())],
    [CHANNEL.enginesOutsideSet, guarded(registry, (_event, patch) => services.engines.setOutside(assertOutsidePatch(patch)))],
    [CHANNEL.enginesCopySecret, guarded(registry, (_event, request) => services.engines.copySecret(assertSecretCopy(request)))],
    [CHANNEL.enginesSignInRelayStart, guarded(registry, (_event, request) => services.engines.signInRelayStart(assertSignInRelay(request)))],
    [CHANNEL.enginesSignInRelayCancel, guarded(registry, (_event, request) => services.engines.signInRelayCancel(assertSignInRelay(request)))],
    [
      CHANNEL.command,
      guarded(registry, (_event, name, params, engine) =>
        services.engine.request(
          assertCommandName(name),
          assertCommandParams(params),
          engine === undefined || engine === null ? undefined : assertEngineId(engine),
        ),
      ),
    ],
    [CHANNEL.windowMinimize, guarded(registry, () => services.window.minimize())],
    [CHANNEL.windowToggleMaximize, guarded(registry, () => services.window.toggleMaximize())],
    [CHANNEL.windowRequestClose, guarded(registry, () => services.window.requestClose())],
    [CHANNEL.windowClampToWorkArea, guarded(registry, () => services.window.clampToWorkArea())],
    [
      CHANNEL.dialogOpenFiles,
      guarded(registry, (_event, options) => services.dialog.openFiles(assertOpenFiles(options))),
    ],
    // El renderer entrega texto y un nombre, nunca una ruta: se escribe o se
    // lee solo lo que la persona eligió en el diálogo (jsonFiles.ts).
    [
      CHANNEL.dialogSaveJson,
      guarded(registry, (_event, request) => services.dialog.saveJson(assertSaveJson(request))),
    ],
    [
      CHANNEL.dialogOpenJson,
      guarded(registry, (_event, request) => services.dialog.openJson(assertOpenJson(request))),
    ],
    [
      CHANNEL.openerOpenUrl,
      guarded(registry, (_event, url) => services.opener.openUrl(assertOpenableUrl(url))),
    ],
    [
      CHANNEL.filesOpenExternal,
      guarded(registry, (_event, request) => services.files.openExternal(assertOpenExternal(request))),
    ],
    [
      CHANNEL.filesRevealInFolder,
      guarded(registry, (_event, request) => services.files.revealInFolder(assertOpenExternal(request))),
    ],
    [
      CHANNEL.filesMedia,
      guarded(registry, (_event, request) => services.files.media(assertOpenExternal(request))),
    ],
    [
      CHANNEL.filesKeep,
      guarded(registry, (_event, request) => services.files.keep(assertKeepFile(request))),
    ],
    [
      CHANNEL.clipboardWriteText,
      guarded(registry, (_event, value) => services.clipboard.writeText(assertClipboardText(value))),
    ],
    [
      CHANNEL.imagesCopy,
      guarded(registry, (_event, request) => services.images.copy(assertOpenExternal(request))),
    ],
    [
      CHANNEL.imagesSave,
      guarded(registry, (_event, request) => services.images.save(assertOpenExternal(request))),
    ],
    [CHANNEL.diagnosticsPreview, guarded(registry, () => services.diagnostics.preview())],
    [
      CHANNEL.diagnosticsExport,
      guarded(registry, () => services.diagnostics.export()),
    ],
    [
      CHANNEL.diagnosticsExportReview,
      guarded(registry, (_event, request) => services.diagnostics.exportReview(assertReviewExport(request))),
    ],
    [CHANNEL.appBackgroundGet, guarded(registry, () => services.app.background())],
    [
      CHANNEL.appBackgroundSet,
      guarded(registry, (_event, patch) => services.app.setBackground(assertBackgroundPatch(patch))),
    ],
    [
      CHANNEL.appLanguageSet,
      guarded(registry, (_event, language) => {
        if (language !== 'es' && language !== 'en') throw new ValidationError('language must be "es" or "en"')
        services.app.setLanguage(language)
      }),
    ],
    [
      CHANNEL.appOpenFolder,
      guarded(registry, async (_event, place) => {
        if (place !== 'home' && place !== 'logs' && place !== 'instructions') {
          throw new ValidationError('place must be "home", "logs" or "instructions"')
        }
        await services.app.openFolder(place)
      }),
    ],
    [CHANNEL.appHostSettingsGet, guarded(registry, () => services.app.hostSettings())],
    [CHANNEL.appHostSettingsSet, guarded(registry, (_event, patch) => services.app.setHostSettings(assertHostSettingsPatch(patch)))],
    [CHANNEL.appRelaunch, guarded(registry, () => services.app.relaunch())],
    [CHANNEL.appStableReturnPreview, guarded(registry, () => services.app.stableReturnPreview())],
    [CHANNEL.appStableReturnApply, guarded(registry, (_event, name) => {
      if (typeof name !== 'string' || !/^antes-de-migrar-[\w-]+$/.test(name)) throw new Error('Invalid backup name')
      return services.app.stableReturnApply(name)
    })],
    [
      CHANNEL.appIndicatorsSet,
      guarded(registry, (_event, state) => {
        services.app.setIndicators(assertIndicators(state))
      }),
    ],
    [
      CHANNEL.orbPublish,
      guarded(registry, (_event, view) => {
        services.orb.publish(assertOrbView(view))
      }),
    ],
    [
      CHANNEL.orbTranscript,
      guarded(registry, (_event, reply) => {
        services.orb.transcript(assertOrbTranscript(reply))
      }),
    ],
    [CHANNEL.orbSettingsGet, guarded(registry, () => services.orb.settings())],
    [
      CHANNEL.wakeStart,
      guarded(registry, (_event, threshold) => {
        if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < WAKE_THRESHOLD_MIN || threshold > WAKE_THRESHOLD_MAX) {
          throw new ValidationError('threshold must be a number between 0.5 and 1')
        }
        services.wake.start(threshold)
      }),
    ],
    [CHANNEL.wakeStop, guarded(registry, () => services.wake.stop())],
    [
      CHANNEL.wakeFrame,
      guarded(registry, (_event, pcm) => {
        // Un bloque que no es audio de 80 ms se ignora: no es un error del dueño.
        if (pcm instanceof ArrayBuffer && pcm.byteLength === WAKE_FRAME_BYTES) services.wake.frame(pcm)
        else if (pcm instanceof Uint8Array && pcm.byteLength === WAKE_FRAME_BYTES) {
          services.wake.frame(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer)
        }
      }),
    ],
    [
      CHANNEL.handsPublish,
      guarded(registry, (_event, view) => {
        services.hands.publish(assertHandsView(view))
      }),
    ],
    [
      CHANNEL.orbSettingsSetShown,
      guarded(registry, (_event, shown) => {
        if (typeof shown !== 'boolean') throw new ValidationError('shown must be a boolean')
        return services.orb.setShown(shown)
      }),
    ],
    [
      CHANNEL.contextMenuShow,
      guarded(registry, (_event, request) => services.contextMenu.show(assertContextMenu(request))),
    ],
    [CHANNEL.notificationsSupport, guarded(registry, () => services.notifications.support())],
    [
      CHANNEL.notificationsSend,
      guarded(registry, (_event, request) => services.notifications.send(assertNotification(request))),
    ],
    [CHANNEL.updatesCheck, guarded(registry, () => services.updates.check())],
    [CHANNEL.updatesDownload, guarded(registry, () => services.updates.download())],
    [CHANNEL.updatesSnapshot, guarded(registry, () => services.updates.snapshot())],
    // El renderer ya preguntó con su diálogo: no se vuelve a preguntar en main.
    [CHANNEL.updatesApply, guarded(registry, () => services.updates.apply(true))],
    [CHANNEL.migrationStatus, guarded(registry, () => services.migration.status())],
    [CHANNEL.migrationStage, guarded(registry, () => services.migration.stage())],
    [
      CHANNEL.migrationCommit,
      guarded(registry, (_event, token, preferences) =>
        services.migration.commit(
          assertString(token, 'token', 128),
          assertMigrationPreferences(preferences),
        ),
      ),
    ],
    [
      CHANNEL.migrationVerify,
      guarded(registry, (_event, token) => services.migration.verify(assertString(token, 'token', 128))),
    ],
    [
      CHANNEL.migrationFail,
      guarded(registry, (_event, token, message) =>
        services.migration.fail(
          token === undefined ? undefined : assertString(token, 'token', 128),
          assertString(message, 'message', 2_000),
        ),
      ),
    ],
    [CHANNEL.migrationRetry, guarded(registry, () => services.migration.retry())],
    [CHANNEL.initialOpenRequest, guarded(registry, () => services.handoff.initial())],

    // Flujos. El renderer nombra un alcance, no un método del Engine: si
    // pudiera nombrarlo, `command()` volvería a ser un `invoke` con otro
    // nombre. Los ids se validan aquí, no se confía en el tipo de TypeScript.
    [
      CHANNEL.flowGet,
      guarded(registry, (_event, scope) => services.flow.get(assertFlowScope(scope))),
    ],

    // Browser nativo. Cada canal lleva una intención y nada más: no hay
    // passthrough de métodos, ni de canales, ni de identificadores del host.
    [
      CHANNEL.browserContext,
      guarded(registry, (_event, sessionId) =>
        services.browser.context(assertString(sessionId, 'session_id', 128)),
      ),
    ],
    [
      CHANNEL.browserPrepare,
      guarded(registry, (_event, sessionId) =>
        services.browser.prepare(assertString(sessionId, 'session_id', 128)),
      ),
    ],
    [
      CHANNEL.browserAttachSlot,
      guarded(registry, (_event, sessionId) =>
        services.browser.attachSlot(assertString(sessionId, 'session_id', 128)),
      ),
    ],
    [
      CHANNEL.browserUpdateSlot,
      guarded(registry, (_event, layout) => services.browser.updateSlot(assertSlotLayout(layout))),
    ],
    [
      CHANNEL.browserDetachSlot,
      guarded(registry, (_event, slotId) =>
        services.browser.detachSlot(assertString(slotId, 'slot_id', 128)),
      ),
    ],
    [
      CHANNEL.browserSelectTarget,
      guarded(registry, (_event, sessionId, targetId) =>
        services.browser.selectTarget(
          assertString(sessionId, 'session_id', 128),
          assertString(targetId, 'target_id', 256),
        ),
      ),
    ],
    [
      CHANNEL.browserSetControl,
      guarded(registry, (_event, sessionId, owner, expectedRevision, automatic) =>
        services.browser.setControl(
          assertString(sessionId, 'session_id', 128),
          assertControlOwner(owner),
          assertExpectedRevision(expectedRevision),
          assertOptionalBoolean(automatic, 'automatic'),
        ),
      ),
    ],
    [
      CHANNEL.browserNavigate,
      guarded(registry, (_event, sessionId, url) =>
        services.browser.navigate(
          assertString(sessionId, 'session_id', 128),
          // Mismo filtro de esquemas que la toolbar necesita; a dónde se puede
          // navegar lo sigue decidiendo la policy de red del Engine.
          assertOpenableUrl(url),
        ),
      ),
    ],
    [
      CHANNEL.browserHistory,
      guarded(registry, (_event, sessionId, action) =>
        services.browser.history(assertString(sessionId, 'session_id', 128), assertHistoryAction(action)),
      ),
    ],
    [
      CHANNEL.browserNewTab,
      guarded(registry, (_event, sessionId, url) =>
        services.browser.newTab(
          assertString(sessionId, 'session_id', 128),
          url === undefined || url === null ? undefined : assertOpenableUrl(url),
        ),
      ),
    ],
    [
      CHANNEL.browserCloseTab,
      guarded(registry, (_event, sessionId, targetId) =>
        services.browser.closeTab(
          assertString(sessionId, 'session_id', 128),
          assertString(targetId, 'target_id', 256),
        ),
      ),
    ],
    [
      CHANNEL.browserClearData,
      guarded(registry, () => services.browser.clearData()),
    ],
    [
      CHANNEL.browserPreview,
      guarded(registry, (_event, sessionId) =>
        services.browser.preview(assertString(sessionId, 'session_id', 128)),
      ),
    ],
  ]

  for (const [channel, handler] of handlers) ipcMain.handle(channel, handler)
  return () => {
    for (const [channel] of handlers) ipcMain.removeHandler(channel)
  }
}
