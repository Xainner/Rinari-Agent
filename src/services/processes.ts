import type { ManagedProcess, ProcessOutput } from '../types/protocol.generated'

import { platform } from '../platform'
import { translate, type I18nKey } from '../i18n'
import { useUIStore } from '../stores/ui'

export interface ProcessListResult {
  processes: ManagedProcess[]
  truncated: boolean
  total?: number
  next_cursor?: string | null
  engine_instance_id?: string
  /** Filas omitidas por formato inválido (cuarentena, no fallo total). */
  invalid?: number
}

export interface ProcessStopResult {
  id: string
  running: boolean
}

/** Proceso de un Engine anterior que sigue vivo (#90). */
export interface OrphanProcess {
  id: string
  session_id: string | null
  handle: string | null
  pid: number
  command: string
  cwd: string | null
  name: string | null
  port: number | null
  persist?: boolean
  started_at?: number | null
}

function isOrphan(value: unknown): value is OrphanProcess {
  return isRecord(value) && typeof value.id === 'string' && typeof value.pid === 'number' && typeof value.command === 'string'
}

export interface ProcessStopPreconditions {
  engine_instance_id: string
  generation: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isOptionalString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string'
}

function isOptionalNumber(value: unknown): value is number | null | undefined {
  return value === undefined || value === null || typeof value === 'number'
}

export function isManagedProcess(value: unknown): value is ManagedProcess {
  if (!isRecord(value)) return false
  if (typeof value.id !== 'string' || value.id === '') return false
  if (typeof value.kind !== 'string' || value.kind === '') return false
  if (typeof value.command !== 'string') return false
  if (typeof value.cwd !== 'string') return false
  if (typeof value.running !== 'boolean') return false
  if (typeof value.can_stop !== 'boolean') return false
  if (!isOptionalString(value.url)) return false
  if (!isOptionalNumber(value.pid)) return false
  if (!isOptionalNumber(value.started_at)) return false
  if (!isOptionalNumber(value.generation)) return false
  if (!isOptionalNumber(value.ended_at)) return false
  if (!isOptionalString(value.exit_reason)) return false
  if (!isOptionalString(value.readiness)) return false
  if (!isOptionalNumber(value.readiness_checked_at)) return false
  const exitCode = (value as Record<string, unknown>).exit_code
  if (!(exitCode === undefined || exitCode === null || typeof exitCode === 'number')) return false
  return true
}

function isOptionalCursor(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string'
}

function isOptionalCount(value: unknown): value is number | null | undefined {
  return value === undefined || value === null || typeof value === 'number'
}

export function isProcessListResult(value: unknown): value is ProcessListResult {
  if (!isRecord(value)) return false
  if (!Array.isArray(value.processes)) return false
  if (typeof value.truncated !== 'boolean') return false
  if (!isOptionalCount(value.total)) return false
  if (!isOptionalCursor(value.next_cursor)) return false
  if (!isOptionalString(value.engine_instance_id)) return false
  return (value.processes as unknown[]).every(isManagedProcess)
}

/** Validez del sobre sin exigir cada fila: permite cuarentena parcial. */
export function isProcessListEnvelope(value: unknown): value is ProcessListResult {
  if (!isRecord(value)) return false
  if (!Array.isArray(value.processes)) return false
  if (typeof value.truncated !== 'boolean') return false
  if (!isOptionalCount(value.total)) return false
  if (!isOptionalCursor(value.next_cursor)) return false
  if (!isOptionalString(value.engine_instance_id)) return false
  return true
}

export function isProcessOutput(value: unknown): value is ProcessOutput {
  if (!isRecord(value)) return false
  if (!isManagedProcess(value.process)) return false
  if (typeof value.stdout !== 'string') return false
  if (typeof value.stderr !== 'string') return false
  if (typeof value.truncated !== 'boolean') return false
  return true
}

export interface ProcessReadResult extends ProcessOutput {
  engine_instance_id?: string
}

export function isProcessReadResult(value: unknown): value is ProcessReadResult {
  if (!isProcessOutput(value)) return false
  if (!isOptionalString((value as unknown as Record<string, unknown>).engine_instance_id)) return false
  return true
}

export function isProcessStopResult(value: unknown): value is ProcessStopResult {
  if (!isRecord(value)) return false
  if (typeof value.id !== 'string' || value.id === '') return false
  if (typeof value.running !== 'boolean') return false
  return true
}

// Los errores llegan tal cual al inspector de procesos: van en el idioma de la
// interfaz, con el prefijo técnico aparte.
const fail = (key: I18nKey, vars?: Record<string, string>): Error =>
  new Error(`processes: ${translate(useUIStore.getState().lang, key, vars)}`)

function requireSession(sessionId: string): void {
  if (typeof sessionId !== 'string' || sessionId === '') {
    throw fail('processes.errorSessionRequired')
  }
}

function requireId(id: string): void {
  if (typeof id !== 'string' || id === '') {
    throw fail('processes.errorIdRequired')
  }
}

/**
 * Fachada tipada al bridge existente. No ejecuta shell ni señales;
 * reenvía sesión + ID opaco con snake_case y valida el envelope
 * antes de que la UI actualice estado.
 */
export const processesApi = {
  async list(
    sessionId: string,
    opts: { cursor?: string; limit?: number } = {},
  ): Promise<ProcessListResult> {
    requireSession(sessionId)
    const raw = await platform().command<unknown>('workspace_process_list', {
      session_id: sessionId,
      ...(opts.cursor !== undefined ? { cursor: opts.cursor } : {}),
      ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
    })
    if (!isProcessListEnvelope(raw)) throw fail('processes.errorMalformed', { op: 'list' })
    // Cuarentena por fila: una fila corrupta no oculta las válidas.
    const processes = (raw.processes as unknown[]).filter(isManagedProcess)
    return { ...raw, processes, invalid: raw.processes.length - processes.length }
  },

  async read(sessionId: string, id: string): Promise<ProcessReadResult> {
    requireSession(sessionId)
    requireId(id)
    const raw = await platform().command<unknown>('workspace_process_read', { session_id: sessionId, id })
    if (!isProcessReadResult(raw)) throw fail('processes.errorMalformed', { op: 'read' })
    return raw
  },

  async stop(
    sessionId: string,
    id: string,
    preconditions?: ProcessStopPreconditions,
  ): Promise<ProcessStopResult> {
    requireSession(sessionId)
    requireId(id)
    const raw = await platform().command<unknown>('workspace_process_stop', {
      session_id: sessionId,
      id,
      ...(preconditions !== undefined
        ? { engine_instance_id: preconditions.engine_instance_id, generation: preconditions.generation }
        : {}),
    })
    if (!isProcessStopResult(raw)) throw fail('processes.errorMalformed', { op: 'stop' })
    return raw
  },

  /** Procesos de un Engine anterior que siguen vivos (#90). `engine`: el entorno, si no es el que está en uso. */
  async orphans(engine?: string): Promise<OrphanProcess[]> {
    const raw = await platform().command<unknown>('process_orphans_list', {}, engine ? { engine } : undefined)
    const rows = isRecord(raw) && Array.isArray(raw.orphans) ? raw.orphans : []
    return rows.filter(isOrphan)
  },

  async stopOrphan(id: string, engine?: string): Promise<boolean> {
    requireId(id)
    const raw = await platform().command<unknown>('process_orphan_stop', { id }, engine ? { engine } : undefined)
    return isRecord(raw) && raw.stopped === true
  },
}

export type ProcessesApi = typeof processesApi
