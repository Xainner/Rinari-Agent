/**
 * Tu biblioteca (plan «Entornos», E7b, D24–D29): lo que es tuyo y te sigue a
 * todos los entornos. El servidor es el centro; el Gateway sincroniza solo.
 * Aquí se reúne lo que cada entorno conectado dice de su copia, para mostrar
 * lo que importa: cuándo se sincronizó, lo que pide una decisión y lo que
 * falta conectar donde las claves no viajaron.
 */

import { hasTranslation, type I18nKey } from '../../i18n'
import { commandMessage, engineApi, isCommandError, type LibraryItem, type LibraryTrashItem, type LibraryView } from '../../services/engine'
import { environmentLabel, type EnvironmentView } from '../../stores/environments'
import { LOCAL_ENGINE } from '../../platform/environments'

export const LIBRARY_CAPABILITY = 'library_sync_v1'
/** Copiar una clave sellada de un entorno a otro (E7c, D30): los dos lados lo necesitan. */
export const SECRET_COPY_CAPABILITY = 'secret_copy_v1'

/** Lo que se cuenta, en este orden. `skill_state` y `memory_forget` son internos. */
export const SHOWN_KINDS = ['soul', 'skill', 'profile', 'memory', 'project_memory', 'provider', 'mcp_remote', 'settings'] as const
export type ShownKind = (typeof SHOWN_KINDS)[number]

/** Los tipos que se muestran con sus nombres; el resto, solo cuántos. */
const NAMED: ReadonlySet<string> = new Set(['soul', 'skill', 'profile', 'provider', 'mcp_remote'])
/** El alma activa, su intensidad y las preferencias van juntas como «Ajustes». */
const SETTINGS: ReadonlySet<string> = new Set(['active_soul', 'soul_intensity', 'preference'])

export interface EnvironmentLibrary {
  engine: string
  label: string
  /** `null`: no se pudo leer ahora (`error` dice por qué). */
  view: LibraryView | null
  error?: string
}

export interface KindSummary {
  kind: ShownKind
  count: number
  /** Solo los tipos con nombre propio. */
  names: string[]
}

export interface MissingConnection {
  engine: string
  where: string
  kind: 'provider' | 'mcp_remote'
  /** La clave de biblioteca (proveedor) o el nombre (conector): con ella se copia. */
  key: string
  name: string
  /** Los entornos donde sí está conectado y desde los que se puede copiar su clave. */
  sources: Array<{ engine: string; where: string }>
}

export interface TooBig {
  name: string
  size: number
  where: string[]
}

export interface TrashEntry extends LibraryTrashItem {
  engine: string
  where: string
}

/** Los entornos que saben sincronizar y están en línea: este equipo primero. */
export function libraryEnvironments(environments: EnvironmentView[]): EnvironmentView[] {
  return environments
    .filter((item) => item.state === 'ready' && item.capabilities[LIBRARY_CAPABILITY] === true)
    .sort((a, b) => Number(b.engine === LOCAL_ENGINE) - Number(a.engine === LOCAL_ENGINE))
}

/** Lo que dice cada uno. Uno que no responde no tumba a los demás. */
export async function gatherLibraries(environments: EnvironmentView[], thisComputer: string): Promise<EnvironmentLibrary[]> {
  return Promise.all(
    libraryEnvironments(environments).map(async (environment) => {
      const label = environmentLabel(environment, thisComputer)
      try {
        return { engine: environment.engine, label, view: await engineApi.libraryView(environment.engine) }
      } catch (error) {
        return { engine: environment.engine, label, view: null, error: error instanceof Error ? error.message : String(error) }
      }
    }),
  )
}

/** Cuántas piezas hay de cada tipo, con los nombres de las que lo tienen. */
export function summarize(items: LibraryItem[]): KindSummary[] {
  const byKind = new Map<ShownKind, KindSummary>()
  for (const item of items) {
    const kind = (SETTINGS.has(item.kind) ? 'settings' : item.kind) as ShownKind
    if (!SHOWN_KINDS.includes(kind)) continue
    const entry = byKind.get(kind) ?? { kind, count: 0, names: [] }
    entry.count += 1
    if (NAMED.has(kind)) entry.names.push(item.label || item.key)
    byKind.set(kind, entry)
  }
  return SHOWN_KINDS.flatMap((kind) => {
    const entry = byKind.get(kind)
    return entry ? [{ ...entry, names: [...entry.names].sort((a, b) => a.localeCompare(b)) }] : []
  })
}

/** Proveedores y conectores que llegaron sin su clave: hay que conectarlos allí. */
function needsKey(item: LibraryItem): boolean {
  return (item.kind === 'provider' && item.connected === false) || (item.kind === 'mcp_remote' && item.needs_secret === true)
}

function hasKey(item: LibraryItem): boolean {
  return (item.kind === 'provider' && item.connected === true) || (item.kind === 'mcp_remote' && item.needs_secret === false)
}

/**
 * Lo que llegó sin su clave, y desde dónde se puede copiar: otro entorno que
 * lo tiene conectado. `canCopy` dice si un entorno sabe copiar claves; sin él,
 * no se ofrece copiar.
 */
export function missingConnections(libraries: EnvironmentLibrary[], canCopy: (engine: string) => boolean = () => false): MissingConnection[] {
  const found: MissingConnection[] = []
  for (const library of libraries) {
    for (const item of library.view?.items ?? []) {
      if (!needsKey(item) || (item.kind !== 'provider' && item.kind !== 'mcp_remote')) continue
      const sources = canCopy(library.engine)
        ? libraries
            .filter((other) => other.engine !== library.engine && canCopy(other.engine))
            .filter((other) => (other.view?.items ?? []).some((candidate) => candidate.kind === item.kind && candidate.key === item.key && hasKey(candidate)))
            .map((other) => ({ engine: other.engine, where: other.label }))
        : []
      found.push({ engine: library.engine, where: library.label, kind: item.kind, key: item.key, name: item.label || item.key, sources })
    }
  }
  return found
}

/** Skills de más de 20 MB: no viajan. Se dice dónde está cada una. */
export function tooBig(libraries: EnvironmentLibrary[]): TooBig[] {
  const byName = new Map<string, TooBig>()
  for (const library of libraries) {
    for (const item of library.view?.items ?? []) {
      if (!item.too_big) continue
      const entry = byName.get(item.key) ?? { name: item.label || item.key, size: item.size ?? 0, where: [] }
      entry.where.push(library.label)
      byName.set(item.key, entry)
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Las copias por decidir: viajan a todos, así que basta con las de un entorno. */
export function conflicts(view: LibraryView | null): Array<{ name: string; of: string; from: string }> {
  return (view?.items ?? [])
    .filter((item) => item.kind === 'skill' && item.conflict)
    .map((item) => ({ name: item.key, of: item.conflict!.of, from: item.conflict!.from }))
}

/** La papelera de skills de cada entorno: la de cada uno es suya. */
export function trash(libraries: EnvironmentLibrary[]): TrashEntry[] {
  return libraries
    .flatMap((library) => (library.view?.trash ?? []).map((item) => ({ ...item, engine: library.engine, where: library.label })))
    .sort((a, b) => b.deleted_at - a.deleted_at)
}

/** «hace 5 minutos», sin pasar a segundos: la sincronización no es tan fina. */
export function ago(at: number, lang: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  const format = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  if (minutes < 60) return format.format(-minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 24) return format.format(-hours, 'hour')
  return format.format(-Math.round(hours / 24), 'day')
}

/** 24,3 MB. */
export function megabytes(size: number, lang: string): string {
  return `${new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(size / (1024 * 1024))} MB`
}

/** Por qué no se pudo copiar, en palabras del dueño; lo desconocido, con el mensaje tal cual. */
export function copyErrorText(t: (key: I18nKey, vars?: Record<string, string | number>) => string, error: unknown): string {
  const code = isCommandError(error) ? error.code : null
  const key = code ? `library.copyError.${code}` : ''
  if (key && hasTranslation(key)) return t(key as I18nKey)
  return t('library.copyError.unknown', { error: commandMessage(error) })
}
