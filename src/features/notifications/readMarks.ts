import { engineApi, type SessionSummary } from '../../services/engine'
import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'
import { environmentOf } from '../../stores/environments'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { readMarksOf, unreadItems, useSessionReads } from '../../stores/sessionReads'

/**
 * Lo que la app hace con las marcas de lectura del Engine (plan «Entornos»,
 * E5, D13–D15). Las marcas mandan; los recibos locales (`boardAttention`) las
 * siguen para lo que se pinta turno a turno (el «Nuevo», el regreso).
 *
 * - Una conversación leída en otra ventana queda leída aquí: sus recibos y sus
 *   avisos de la campana se dan por vistos.
 * - Leer un resultado aquí se lo dice a su Engine (`session.read`) hasta el
 *   `seq` de ese resultado.
 * - «Marcar todo» manda a cada entorno en línea lo que la lista mostraba sin
 *   leer al pulsar, con su `seq`: lo que llegue después sigue sin leer.
 */

/** Lo que dijo el Engine: una lista, un evento o una respuesta. */
export function applyReadMarks(value: unknown): void {
  const changed = useSessionReads.getState().apply(unreadItems(value))
  for (const sessionId of changed) follow(sessionId)
}

/** Las filas de una lista: las de un Engine con marcas las traen. */
export function rememberReadMarks(rows: SessionSummary[]): void {
  const withMarks = rows.filter((row) => typeof (row as { read_seq?: unknown }).read_seq === 'number')
  if (withMarks.length > 0) applyReadMarks(withMarks)
}

function follow(sessionId: string): void {
  const marks = readMarksOf(sessionId)
  if (!marks) return
  useBoardAttentionStore.getState().followReadMarks(sessionId, marks)
  // Los avisos de la campana de esa conversación siguen la marca (D15).
  if (!marks.unread) useNotificationCenter.getState().markSessionRead(sessionId)
}

function engineOf(sessionId: string): string {
  return engineOfSession(sessionId) ?? LOCAL_ENGINE
}

function online(engine: string): boolean {
  const state = environmentOf(engine)?.state
  return state === 'ready' || state === 'degraded'
}

/**
 * Lee cada conversación hasta su `seq`, en su entorno. Sin marcas (un Engine
 * sin `session_read_v1`) o con la marca ya ahí, no se pide nada.
 */
export function readUpTo(items: Array<{ sessionId: string; seq: number }>): void {
  const byEngine = new Map<string, Array<{ session_id: string; seq: number }>>()
  const optimistic: Array<{ session_id: string; read_seq: number; result_seq: number }> = []
  for (const { sessionId, seq } of items) {
    const marks = readMarksOf(sessionId)
    if (!marks || !Number.isInteger(seq) || seq <= marks.readSeq) continue
    const engine = engineOf(sessionId)
    const list = byEngine.get(engine) ?? []
    list.push({ session_id: sessionId, seq })
    byEngine.set(engine, list)
    optimistic.push({ session_id: sessionId, read_seq: seq, result_seq: marks.resultSeq })
  }
  if (optimistic.length === 0) return
  // Se pinta leído ya; la respuesta del Engine dice lo que de verdad quedó.
  applyReadMarks(optimistic)
  for (const [engine, list] of byEngine) {
    void engineApi.sessionRead(list, engine).then((result) => applyReadMarks(result?.items)).catch(() => undefined)
  }
}

/**
 * «Marcar todo como leído» (o el de un tablero, o el de un panel): lo que se
 * ve sin leer ahora, en los entornos en línea. `sessionIds` lo limita.
 */
export function readAllUnread(sessionIds?: Iterable<string>): void {
  const only = sessionIds ? new Set(sessionIds) : null
  const marks = useSessionReads.getState().marks
  const items: Array<{ sessionId: string; seq: number }> = []
  for (const [sessionId, value] of Object.entries(marks)) {
    if (!value.unread || (only && !only.has(sessionId))) continue
    if (!online(engineOf(sessionId))) continue // sin conexión no se toca
    items.push({ sessionId, seq: value.resultSeq })
  }
  readUpTo(items)
}
