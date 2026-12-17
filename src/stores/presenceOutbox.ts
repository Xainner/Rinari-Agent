import { toast } from 'sonner'
import { create } from 'zustand'

import { translate } from '../i18n'
import { usePresenceStore } from './presence'
import { useUIStore } from './ui'

/**
 * Lo que el dueño le escribe a Rinari mientras su servidor no responde
 * («vivir en el servidor», pieza 3; idea-presencia §7.1): queda aquí, en esta
 * PC, y sale solo al reconectar, en un mensaje. Nunca se abre una segunda
 * Rinari aquí para contestarlo.
 */
export interface OutboxEntry {
  id: string
  sessionId: string
  /** El entorno donde vive ella: solo allí se entrega. */
  engine: string
  text: string
  at: number
}

const KEY = 'rinari.presence.outbox.v1'
/** Más que esto es un texto, no una cola: se avisa en vez de seguir sumando. */
export const OUTBOX_LIMIT = 20

function read(): OutboxEntry[] {
  try {
    const value: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.filter((item): item is OutboxEntry =>
      !!item && typeof item === 'object' &&
      typeof (item as OutboxEntry).id === 'string' &&
      typeof (item as OutboxEntry).sessionId === 'string' &&
      typeof (item as OutboxEntry).engine === 'string' &&
      typeof (item as OutboxEntry).text === 'string')
  } catch {
    return []
  }
}

function write(entries: OutboxEntry[]): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(entries))
  } catch {
    // Sin almacenamiento la cola dura lo que la app abierta.
  }
}

interface OutboxStore {
  entries: OutboxEntry[]
  /** `false` si la cola ya está llena. */
  add: (sessionId: string, engine: string, text: string) => boolean
  drop: (ids: string[]) => void
  clear: (sessionId: string) => void
  /** Lo que esperaba para una conversación pasa a otra (ella siguió en otro sitio). */
  retarget: (fromSessionId: string, toSessionId: string, engine: string) => void
}

export const usePresenceOutbox = create<OutboxStore>((set, get) => ({
  entries: read(),
  add: (sessionId, engine, text) => {
    const mine = get().entries.filter((item) => item.sessionId === sessionId)
    if (mine.length >= OUTBOX_LIMIT) return false
    const entry = { id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, sessionId, engine, text, at: Date.now() }
    const entries = [...get().entries, entry]
    write(entries)
    set({ entries })
    return true
  },
  drop: (ids) => {
    const entries = get().entries.filter((item) => !ids.includes(item.id))
    write(entries)
    set({ entries })
  },
  clear: (sessionId) => {
    const entries = get().entries.filter((item) => item.sessionId !== sessionId)
    write(entries)
    set({ entries })
  },
  retarget: (fromSessionId, toSessionId, engine) => {
    const entries = get().entries.map((item) => (item.sessionId === fromSessionId ? { ...item, sessionId: toSessionId, engine } : item))
    write(entries)
    set({ entries })
  },
}))

/**
 * El entorno de Rinari si `sessionId` es su conversación y su servidor no
 * responde ahora; `null` si el mensaje puede salir ya.
 */
export function presenceAwayEngine(sessionId: string): string | null {
  const presence = usePresenceStore.getState()
  return presence.away && presence.sessionId === sessionId ? presence.engine : null
}

/** Las entradas de una conversación en el orden en que se escribieron. */
export function outboxFor(entries: OutboxEntry[], sessionId: string | null): OutboxEntry[] {
  if (!sessionId) return []
  return entries.filter((item) => item.sessionId === sessionId).sort((a, b) => a.at - b.at)
}

/** Lo que se le manda al reconectar: lo escrito, en orden, como un solo mensaje. */
export function outboxMessage(entries: OutboxEntry[]): string {
  return entries.map((item) => item.text).join('\n\n')
}

/**
 * Lo que se escribe a Rinari mientras su servidor calla: se guarda y el
 * composer se vacía (`'held'`), o no puede esperar y se dice por qué
 * (`'refused'`). `null`: no aplica, el mensaje sale como siempre.
 */
export function holdWhileAway(sessionId: string, text: string, files: number): 'held' | 'refused' | null {
  const engine = presenceAwayEngine(sessionId)
  if (!engine) return null
  const lang = useUIStore.getState().lang
  if (files > 0) {
    toast.error(translate(lang, 'presence.away.noFiles'))
    return 'refused'
  }
  if (!usePresenceOutbox.getState().add(sessionId, engine, text.trim())) {
    toast.error(translate(lang, 'presence.away.full', { count: OUTBOX_LIMIT }))
    return 'refused'
  }
  return 'held'
}
