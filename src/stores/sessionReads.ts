import { create } from 'zustand'

/**
 * «No leído» del Engine (plan «Entornos», E5, D13): por conversación, el `seq`
 * de su último resultado y hasta dónde leyó el dueño. Está sin leer mientras
 * `resultSeq > readSeq`. Lo comparten todas las ventanas de ese entorno.
 *
 * Solo hay marcas de las conversaciones de un Engine con `session_read_v1`:
 * las trae su lista, `session.unread.changed` o la respuesta de
 * `session.read`. Sin marcas, la ventana sigue con sus recibos locales
 * (`boardAttention`) para ese entorno.
 *
 * Las marcas solo suben: una lista que llega tarde no deshace una lectura más
 * nueva. Los ids son ULID, únicos entre entornos.
 */
export interface ReadMarks {
  readSeq: number
  resultSeq: number
  unread: boolean
}

/** Una conversación tal como la dicen el Engine y sus eventos. */
export interface UnreadItem {
  session_id: string
  read_seq: number
  result_seq: number
}

interface SessionReadsState {
  marks: Record<string, ReadMarks>
  /** Une lo que llega; devuelve las conversaciones cuyas marcas cambiaron. */
  apply: (items: UnreadItem[]) => string[]
  /** Solo pruebas. */
  reset: () => void
}

function seqOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

/** Lo válido de una lista que viene del Engine (filas, eventos, respuestas). */
export function unreadItems(value: unknown): UnreadItem[] {
  if (!Array.isArray(value)) return []
  const items: UnreadItem[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const sessionId = item.session_id ?? item.id
    const read = seqOf(item.read_seq)
    const result = seqOf(item.result_seq)
    if (typeof sessionId !== 'string' || !sessionId || read === null || result === null) continue
    items.push({ session_id: sessionId, read_seq: read, result_seq: result })
  }
  return items
}

export const useSessionReads = create<SessionReadsState>((set, get) => ({
  marks: {},

  apply: (items) => {
    const marks = get().marks
    let next = marks
    const changed: string[] = []
    for (const item of items) {
      const current = next[item.session_id]
      const readSeq = Math.max(current?.readSeq ?? 0, item.read_seq)
      const resultSeq = Math.max(current?.resultSeq ?? 0, item.result_seq)
      if (current && current.readSeq === readSeq && current.resultSeq === resultSeq) continue
      if (next === marks) next = { ...marks }
      next[item.session_id] = { readSeq, resultSeq, unread: resultSeq > readSeq }
      changed.push(item.session_id)
    }
    if (next !== marks) set({ marks: next })
    return changed
  },

  reset: () => set({ marks: {} }),
}))

/** Las marcas de una conversación; `undefined`: su Engine no las lleva. */
export function readMarksOf(sessionId: string): ReadMarks | undefined {
  return useSessionReads.getState().marks[sessionId]
}
