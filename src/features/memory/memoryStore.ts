import { useSyncExternalStore } from 'react'
import { LOCAL_ENGINE } from '../../platform/environments'
import { onEngineEvent, isCommandError } from '../../services/engine'
import { memoryApi } from '../../services/memory'
import type {
  CandidateDecision,
  CandidateEdits,
  CandidateStatus,
  LearnedFactsMode,
  MemoryCandidate,
  MemoryRecord,
  MemorySettings,
} from './types'
import { candidateStatus } from './types'

/**
 * Estado compartido de la memoria personal: lo leen Ajustes → Memoria y las
 * tarjetas del chat, así una propuesta aprobada en un sitio cambia en el otro.
 *
 * El Engine es la fuente: tras cada acción, y ante cualquier evento
 * `memory.*`, se vuelve a consultar (invalidación). Una sola carga y una sola
 * suscripción a eventos para todos los consumidores; se libera con el último.
 * Lo único local es el resultado de una acción mientras llega la recarga.
 *
 * Hay uno por entorno, porque cada uno recuerda lo suyo: un chat de un
 * servidor al lado de uno de este equipo, o Ajustes abierto en otro entorno,
 * no comparten recuerdos ni propuestas.
 */
export interface MemoryState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string
  /** `null` si este Engine no expone `memory.settings.*`. */
  settings: MemorySettings | null
  settingsError: string
  records: MemoryRecord[]
  candidates: MemoryCandidate[]
  /** Resoluciones conocidas antes de que la recarga las traiga. */
  resolutions: Record<string, { status: Exclude<CandidateStatus, 'pending'>; memoryId?: string }>
  /** Recuerdos olvidados desde esta ventana (el aviso «Recordado» pasa a «Olvidado»). */
  forgotten: Record<string, true>
}

const INITIAL: MemoryState = {
  status: 'idle',
  error: '',
  settings: null,
  settingsError: '',
  records: [],
  candidates: [],
  resolutions: {},
  forgotten: {},
}

interface MemoryStore {
  engine: string
  state: MemoryState
  listeners: Set<() => void>
  generation: number
  stopEvents: (() => void) | null
  active: boolean
  /** Stable per environment: React subscribes again only when the environment changes. */
  subscribe: (listener: () => void) => () => void
}

const stores = new Map<string, MemoryStore>()

function storeOf(engine: string): MemoryStore {
  const known = stores.get(engine)
  if (known) return known
  const store: MemoryStore = {
    engine, state: INITIAL, listeners: new Set(), generation: 0, stopEvents: null, active: false,
    subscribe: (listener) => subscribe(store, listener),
  }
  stores.set(engine, store)
  return store
}

function set(store: MemoryStore, patch: Partial<MemoryState>) {
  store.state = { ...store.state, ...patch }
  for (const listener of [...store.listeners]) listener()
}

function message(error: unknown): string {
  return isCommandError(error) ? error.message : String(error)
}

/** Vuelve a leer recuerdos, propuestas y el ajuste. Lo usan todas las acciones. */
export async function refreshMemory(engine: string): Promise<void> {
  const store = storeOf(engine)
  const current = ++store.generation
  if (store.state.status !== 'ready') set(store, { status: 'loading', error: '' })
  const [records, candidates, settings] = await Promise.allSettled([
    memoryApi.list(engine),
    memoryApi.candidates('all', engine),
    memoryApi.settingsGet(engine),
  ])
  if (current !== store.generation) return
  const { state } = store
  const failure = records.status === 'rejected' ? records.reason : candidates.status === 'rejected' ? candidates.reason : null
  const nextCandidates = candidates.status === 'fulfilled' ? candidates.value.candidates ?? [] : state.candidates
  // Una resolución local se conserva solo hasta que el Engine la confirme.
  const resolutions = Object.fromEntries(Object.entries(state.resolutions).filter(([id]) => {
    const known = nextCandidates.find((item) => item.id === id)
    return !known || candidateStatus(known.status) === 'pending'
  }))
  set(store, {
    status: failure ? (state.status === 'ready' ? 'ready' : 'error') : 'ready',
    error: failure ? message(failure) : '',
    records: records.status === 'fulfilled' ? records.value.records ?? [] : state.records,
    candidates: nextCandidates,
    resolutions,
    settings: settings.status === 'fulfilled' ? settings.value : null,
    settingsError: settings.status === 'rejected' ? message(settings.reason) : '',
  })
}

function startEvents(store: MemoryStore) {
  void onEngineEvent((event) => {
    if (!store.active || !event.event.startsWith('memory.')) return
    if ((event.engine ?? LOCAL_ENGINE) !== store.engine) return
    if (event.event === 'memory.candidate.resolved') {
      const id = typeof event.payload.candidate_id === 'string' ? event.payload.candidate_id : ''
      const status = candidateStatus(event.payload.status)
      if (id && status !== 'pending') {
        const memoryId = typeof event.payload.memory_id === 'string' ? event.payload.memory_id : undefined
        set(store, { resolutions: { ...store.state.resolutions, [id]: { status, memoryId } } })
      }
    }
    void refreshMemory(store.engine)
  }).then((stop) => {
    if (store.active) store.stopEvents = stop
    else stop()
  })
}

function subscribe(store: MemoryStore, listener: () => void): () => void {
  store.listeners.add(listener)
  if (!store.active) {
    store.active = true
    startEvents(store)
    void refreshMemory(store.engine)
  }
  return () => {
    store.listeners.delete(listener)
    if (store.listeners.size > 0) return
    // Diferido: un remount inmediato reutiliza la carga en vez de repetirla.
    queueMicrotask(() => {
      if (store.listeners.size > 0 || !store.active) return
      store.active = false
      store.stopEvents?.()
      store.stopEvents = null
      store.generation++
      store.state = INITIAL
    })
  }
}

/** Lo que recuerda el entorno `engine`: el de la conversación en un chat, el que se edita en Ajustes. */
export function useMemoryState(engine: string): MemoryState {
  const store = storeOf(engine)
  return useSyncExternalStore(store.subscribe, () => store.state, () => INITIAL)
}

/** Estado efectivo de una propuesta: lo resuelto aquí, lo que dice el Engine o lo del evento. */
export function effectiveCandidateStatus(
  current: MemoryState,
  candidateId: string,
  fallback: CandidateStatus,
): { status: CandidateStatus; memoryId?: string } {
  const local = current.resolutions[candidateId]
  if (local) return local
  const known = current.candidates.find((item) => item.id === candidateId)
  if (known) return { status: candidateStatus(known.status), memoryId: known.memory_id ?? undefined }
  return { status: fallback }
}

export async function resolveCandidate(engine: string, id: string, decision: CandidateDecision, edits: CandidateEdits = {}, where: { place?: string; project_root?: string } = {}) {
  const store = storeOf(engine)
  const result = await memoryApi.resolveCandidate(id, decision, edits, where, engine)
  const status = candidateStatus(result?.status) === 'pending'
    ? decision === 'deny' ? 'denied' : 'approved'
    : candidateStatus(result.status) as Exclude<CandidateStatus, 'pending'>
  set(store, { resolutions: { ...store.state.resolutions, [id]: { status, memoryId: result?.memory_id ?? undefined } } })
  void refreshMemory(engine)
  return result
}

export async function updateMemory(engine: string, record: MemoryRecord, fields: { text?: string; topic?: string }) {
  const store = storeOf(engine)
  try {
    const { record: next } = await memoryApi.update(record.id, record.revision, fields, engine)
    if (next) set(store, { records: store.state.records.map((item) => (item.id === next.id ? next : item)) })
    return next
  } finally {
    void refreshMemory(engine)
  }
}

/**
 * Olvida un recuerdo. Sin revisión conocida (aviso «Recordado» del chat) se
 * pide la actual: «Deshacer» expresa una intención clara sobre ese recuerdo.
 * Un recuerdo que ya no existe cuenta como olvidado.
 *
 * `undo`: el «Deshacer» de ese aviso, que además recupera lo que el guardado
 * había reemplazado; «Olvidar» en el panel no lo recupera.
 */
export async function forgetMemory(engine: string, id: string, revision?: number, { undo = false }: { undo?: boolean } = {}): Promise<void> {
  const store = storeOf(engine)
  try {
    const expected = revision ?? (await memoryApi.get(id, engine)).record.revision
    try {
      await memoryApi.forget(id, expected, undo, engine)
    } catch (error) {
      // Un Engine anterior no conoce `undo`: allí olvidar ya recuperaba lo reemplazado.
      if (!undo || !(isCommandError(error) && error.code === 'INVALID_PARAMS')) throw error
      await memoryApi.forget(id, expected, false, engine)
    }
  } catch (error) {
    if (!(isCommandError(error) && error.code === 'NOT_FOUND')) {
      void refreshMemory(engine)
      throw error
    }
  }
  set(store, { forgotten: { ...store.state.forgotten, [id]: true }, records: store.state.records.filter((item) => item.id !== id) })
  void refreshMemory(engine)
}

export async function setLearnedFacts(engine: string, mode: LearnedFactsMode): Promise<MemorySettings> {
  const next = await memoryApi.settingsSet(mode, engine)
  set(storeOf(engine), { settings: next, settingsError: '' })
  return next
}

/** Para pruebas: descarta el estado compartido. */
export function resetMemoryStoreForTests(): void {
  for (const store of stores.values()) {
    store.active = false
    store.stopEvents?.()
    store.generation++
  }
  stores.clear()
}
