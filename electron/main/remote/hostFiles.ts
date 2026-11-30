/**
 * Archivos de este equipo usados desde fuera (plan «Entornos», E3, D4).
 *
 * Hacia fuera: el Gateway abre un archivo que el Engine autoriza y pide sus
 * bytes por rangos, por la conexión de salida. Aquí solo se lee lo que se
 * pide; si el archivo cambia a mitad, la lectura falla con ese motivo, y en
 * una lectura completa el último trozo lleva el sha256.
 *
 * Hacia dentro: una subida para este Engine se guarda en la carpeta de
 * subidas de la app y devuelve su ruta; el agente la usa desde ahí. Esa
 * carpeta se limpia como la del Gateway: lo de más de un día.
 */

import { createHash, randomUUID, type Hash } from 'node:crypto'
import { mkdir, open, readdir, rm, stat, type FileHandle } from 'node:fs/promises'
import { basename, join } from 'node:path'

export class HostFileError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HostFileError'
  }
}

/** Lo que el Engine dice de un archivo autorizado. */
export interface ResolvedHostFile {
  path: string
  name?: string
  mime?: string
}

export interface HostFilesDeps {
  /** `artifact` o `workspace`, con los parámetros de la URL del Gateway. */
  resolve(kind: string, params: Record<string, unknown>): Promise<ResolvedHostFile>
  uploadsDir: string
  now?: () => number
}

/** Lo más que se lee de una vez, aunque se pida más. */
export const MAX_READ = 1024 * 1024
/** Un archivo abierto que nadie lee se cierra solo. */
export const IDLE_MS = 2 * 60 * 1000
export const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000
const MAX_OPEN = 64

interface OpenFile {
  handle: FileHandle
  size: number
  mtimeMs: number
  /** Hasta dónde va el hash de una lectura que empezó en 0 y sigue en orden. */
  hashedTo: number
  hash: Hash | null
  usedAt: number
}

interface OpenUpload {
  handle: FileHandle
  path: string
  name: string
  folder: string
}

const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*]/g

/** Sin carpetas ni caracteres prohibidos; nunca vacío. */
export function safeUploadName(value: unknown): string {
  const raw = typeof value === 'string' ? value : ''
  const last = raw.split(/[\\/]/).pop() ?? ''
  const name = last.replace(UNSAFE, '_').trim().replace(/^[ .]+|[ .]+$/g, '')
  return name.slice(0, 120) || 'archivo'
}

export class HostFiles {
  private readonly files = new Map<string, OpenFile>()
  private readonly uploads = new Map<string, OpenUpload>()
  private readonly now: () => number

  constructor(private readonly deps: HostFilesDeps) {
    this.now = deps.now ?? Date.now
  }

  // -- hacia fuera -----------------------------------------------------------------

  async open(kind: unknown, params: unknown): Promise<{ handle: string; size: number; mtime: number; name: string; mime: string }> {
    if (kind !== 'artifact' && kind !== 'workspace') throw new HostFileError('INVALID', 'Unknown file kind')
    const values = params !== null && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {}
    await this.closeIdle()
    if (this.files.size >= MAX_OPEN) throw new HostFileError('REMOTE_BUSY', 'Too many open files')
    const resolved = await this.deps.resolve(kind, values)
    const info = await stat(resolved.path).catch(() => null)
    if (!info) throw new HostFileError('NOT_FOUND', 'The file does not exist')
    if (!info.isFile()) throw new HostFileError('NOT_A_FILE', 'That is a folder, not a file')
    const handle = await open(resolved.path, 'r')
    const id = randomUUID()
    this.files.set(id, {
      handle,
      size: info.size,
      mtimeMs: info.mtimeMs,
      hashedTo: 0,
      hash: createHash('sha256'),
      usedAt: this.now(),
    })
    return {
      handle: id,
      size: info.size,
      mtime: info.mtimeMs / 1000,
      name: resolved.name || basename(resolved.path),
      mime: resolved.mime || 'application/octet-stream',
    }
  }

  async read(id: unknown, offset: unknown, length: unknown): Promise<{ data: string; sha256?: string }> {
    const file = typeof id === 'string' ? this.files.get(id) : undefined
    if (!file) throw new HostFileError('NOT_FOUND', 'That file is not open')
    if (!Number.isSafeInteger(offset) || (offset as number) < 0 || !Number.isSafeInteger(length) || (length as number) < 0) {
      throw new HostFileError('INVALID', 'offset and length must be whole numbers')
    }
    const start = offset as number
    file.usedAt = this.now()
    const now = await file.handle.stat()
    if (now.size !== file.size || now.mtimeMs !== file.mtimeMs) {
      throw new HostFileError('FILE_CHANGED', 'The file changed while it was read')
    }
    const wanted = Math.min(length as number, MAX_READ, Math.max(0, file.size - start))
    const buffer = Buffer.alloc(wanted)
    let read = 0
    while (read < wanted) {
      const { bytesRead } = await file.handle.read(buffer, read, wanted - read, start + read)
      if (bytesRead === 0) break
      read += bytesRead
    }
    const data = buffer.subarray(0, read)
    const answer: { data: string; sha256?: string } = { data: data.toString('base64') }
    if (file.hash && start === file.hashedTo) {
      file.hash.update(data)
      file.hashedTo += read
      if (file.hashedTo === file.size) {
        answer.sha256 = file.hash.digest('hex')
        file.hash = null
      }
    }
    return answer
  }

  async close(id: unknown): Promise<void> {
    const file = typeof id === 'string' ? this.files.get(id) : undefined
    if (!file) return
    this.files.delete(id as string)
    await file.handle.close().catch(() => undefined)
  }

  private async closeIdle(): Promise<void> {
    const limit = this.now() - IDLE_MS
    for (const [id, file] of [...this.files]) if (file.usedAt < limit) await this.close(id)
  }

  // -- hacia dentro ----------------------------------------------------------------

  async beginUpload(name: unknown): Promise<string> {
    const folder = join(this.deps.uploadsDir, randomUUID())
    await mkdir(folder, { recursive: true })
    const safe = safeUploadName(name)
    const path = join(folder, safe)
    const handle = await open(path, 'wx')
    const id = randomUUID()
    this.uploads.set(id, { handle, path, name: safe, folder })
    return id
  }

  async chunk(id: unknown, data: unknown): Promise<void> {
    const upload = typeof id === 'string' ? this.uploads.get(id) : undefined
    if (!upload) throw new HostFileError('NOT_FOUND', 'That upload is not open')
    if (typeof data !== 'string') throw new HostFileError('INVALID', 'data must be base64')
    await upload.handle.write(Buffer.from(data, 'base64'))
  }

  async endUpload(id: unknown): Promise<{ path: string; name: string }> {
    const upload = typeof id === 'string' ? this.uploads.get(id) : undefined
    if (!upload) throw new HostFileError('NOT_FOUND', 'That upload is not open')
    this.uploads.delete(id as string)
    await upload.handle.close()
    return { path: upload.path, name: upload.name }
  }

  async abortUpload(id: unknown): Promise<void> {
    const upload = typeof id === 'string' ? this.uploads.get(id) : undefined
    if (!upload) return
    this.uploads.delete(id as string)
    await upload.handle.close().catch(() => undefined)
    await rm(upload.folder, { recursive: true, force: true }).catch(() => undefined)
  }

  /** La conexión se cortó: lo abierto se cierra y lo que se subía a medias se borra. */
  async closeAll(): Promise<void> {
    for (const id of [...this.files.keys()]) await this.close(id)
    for (const id of [...this.uploads.keys()]) await this.abortUpload(id)
  }

  /** Borra las subidas de más de un día. */
  async cleanup(maxAgeMs = UPLOAD_TTL_MS): Promise<number> {
    const entries = await readdir(this.deps.uploadsDir, { withFileTypes: true }).catch(() => [])
    const limit = this.now() - maxAgeMs
    const active = new Set([...this.uploads.values()].map((upload) => upload.folder))
    let removed = 0
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const folder = join(this.deps.uploadsDir, entry.name)
      if (active.has(folder)) continue
      const info = await stat(folder).catch(() => null)
      if (info && info.mtimeMs < limit) {
        await rm(folder, { recursive: true, force: true }).catch(() => undefined)
        removed += 1
      }
    }
    return removed
  }
}
