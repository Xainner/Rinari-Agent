/**
 * Lo que el orbe recuerda entre arranques (`userData/orb.json`): si el dueño
 * lo quiere en el escritorio y su sitio en cada monitor. Sin Electron, para
 * probarlo sin abrir una ventana.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import type { SavedSpot } from './placement'

export interface OrbSettingsFile {
  /** Ajustes → Presencia → «Mostrar el orbe en el escritorio». Encendido por defecto. */
  shown: boolean
  /** Su sitio en cada monitor, por la geometría del monitor. */
  spots: Record<string, SavedSpot>
  /** El último monitor donde estuvo. */
  display: string | null
}

const DEFAULTS: OrbSettingsFile = { shown: true, spots: {}, display: null }
/** Más monitores que esto no se recuerdan: los más viejos salen. */
const MAX_SPOTS = 16

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

function spotOf(value: unknown): SavedSpot | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (typeof raw.right !== 'boolean' || typeof raw.bottom !== 'boolean' || !finite(raw.dx) || !finite(raw.dy)) return null
  return { right: raw.right, bottom: raw.bottom, dx: raw.dx, dy: raw.dy }
}

export function loadOrbSettings(path: string): OrbSettingsFile {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const spots: Record<string, SavedSpot> = {}
    if (raw.spots && typeof raw.spots === 'object') {
      for (const [key, value] of Object.entries(raw.spots as Record<string, unknown>).slice(-MAX_SPOTS)) {
        const spot = spotOf(value)
        if (spot) spots[key] = spot
      }
    }
    return {
      shown: typeof raw.shown === 'boolean' ? raw.shown : DEFAULTS.shown,
      spots,
      display: typeof raw.display === 'string' ? raw.display : null,
    }
  } catch {
    // Ausente o ilegible: los valores por defecto, sin romper el arranque.
    return { ...DEFAULTS, spots: {} }
  }
}

export function saveOrbSettings(path: string, settings: OrbSettingsFile): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.tmp`
  writeFileSync(temp, JSON.stringify(settings, null, 2), 'utf8')
  renameSync(temp, path)
}

/** Guarda el sitio de un monitor; el que se movió pasa a ser el más reciente. */
export function rememberSpot(settings: OrbSettingsFile, display: string, spot: SavedSpot): OrbSettingsFile {
  const spots = Object.fromEntries(Object.entries(settings.spots).filter(([key]) => key !== display))
  const ordered = Object.entries({ ...spots, [display]: spot }).slice(-MAX_SPOTS)
  return { ...settings, spots: Object.fromEntries(ordered), display }
}
