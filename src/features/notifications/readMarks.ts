import { engineApi, type SessionSummary } from '../../services/engine'
import { LOCAL_ENGINE, engineOfSession } from '../../platform/environments'
import { environmentOf } from '../../stores/environments'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { readMarksOf, unreadItems, useSessionReads, type ReadMarks, type ReadRequest } from '../../stores/sessionReads'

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
 * - What the Engine does not accept is unread again, here too: a later attempt
 *   completes it.
 */

/** How many conversations one `session.read` takes (`READ_ITEMS_MAX` in the Engine). */
export const READ_BATCH_MAX = 500

/**
 * A result the owner read and whose Engine did not accept it (the connection
 * dropped): it is told again when that Engine lists its conversations.
 */
const owed = new Map<string, number>()

/** Lo que dijo el Engine: una lista, un evento o una respuesta. */
export function applyReadMarks(value: unknown): void {
  const changed = useSessionReads.getState().apply(unreadItems(value))
  for (const sessionId of changed) follow(sessionId)
}

/** Las filas de una lista: las de un Engine con marcas las traen. */
export function rememberReadMarks(rows: SessionSummary[]): void {
  const withMarks = rows.filter((row) => typeof (row as { read_seq?: unknown }).read_seq === 'number')
  if (withMarks.length === 0) return
  applyReadMarks(withMarks)
  const again: Array<{ sessionId: string; seq: number }> = []
  for (const { id } of withMarks) {
    const seq = owed.get(id)
    if (seq !== undefined && owed.delete(id)) again.push({ sessionId: id, seq })
  }
  readUpTo(again)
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
 * Tells each Engine what was read, in batches it accepts. It shows as read at
 * once; a batch the Engine refuses goes back to unread, and `refused` gets it.
 */
function tell(items: Array<{ sessionId: string; seq: number }>, refused: (batch: ReadRequest[]) => void): void {
  const byEngine = new Map<string, ReadRequest[]>()
  for (const { sessionId, seq } of items) {
    const marks = readMarksOf(sessionId)
    if (!marks || !Number.isInteger(seq) || seq <= marks.readSeq) continue
    const engine = engineOf(sessionId)
    const list = byEngine.get(engine) ?? []
    list.push({ session_id: sessionId, seq })
    byEngine.set(engine, list)
  }
  for (const [engine, list] of byEngine) {
    for (let from = 0; from < list.length; from += READ_BATCH_MAX) {
      const batch = list.slice(from, from + READ_BATCH_MAX)
      for (const sessionId of useSessionReads.getState().ask(batch)) follow(sessionId)
      void engineApi.sessionRead(batch, engine).then(
        (result) => applyReadMarks(result?.items),
        () => {
          const back = new Set(useSessionReads.getState().refuse(batch))
          refused(batch.filter((item) => back.has(item.session_id)))
        },
      )
    }
  }
}

/**
 * Lee cada conversación hasta su `seq`, en su entorno. Sin marcas (un Engine
 * sin `session_read_v1`) o con la marca ya ahí, no se pide nada.
 */
export function readUpTo(items: Array<{ sessionId: string; seq: number }>): void {
  // The owner is looking at that result: its receipt stays seen (making it
  // unread again would ask in a loop while it is on screen) and is told later.
  tell(items, (batch) => {
    for (const { session_id: id, seq } of batch) owed.set(id, seq)
  })
}

/**
 * «Marcar todo como leído» (o el de un tablero, o el de un panel): lo que se
 * ve sin leer ahora, en los entornos en línea. `sessionIds` lo limita.
 */
export function readAllUnread(sessionIds?: Iterable<string>): void {
  const only = sessionIds ? new Set(sessionIds) : null
  const marks = useSessionReads.getState().marks
  const items: Array<{ sessionId: string; seq: number }> = []
  const offline: string[] = []
  for (const [sessionId, value] of Object.entries(marks)) {
    if (!value.unread || (only && !only.has(sessionId))) continue
    if (online(engineOf(sessionId))) items.push({ sessionId, seq: value.resultSeq })
    else offline.push(sessionId) // sin conexión no se toca
  }
  unreadAgain(offline)
  tell(items, (batch) => unreadAgain(batch.map((item) => item.session_id)))
}

/** Whether «mark all» can read it now: one its Engine has unread needs that Engine online. */
export function canRead(sessionId: string, marks: ReadMarks | undefined = readMarksOf(sessionId)): boolean {
  return !marks?.unread || online(engineOf(sessionId))
}

/**
 * The results of these conversations that their Engine still has unread are
 * unread here too, already announced: opening them reads them like any other.
 */
function unreadAgain(sessionIds: string[]): void {
  const { sessions, hydrate } = useBoardAttentionStore.getState()
  const next = { ...sessions }
  let changed = false
  for (const sessionId of sessionIds) {
    const marks = readMarksOf(sessionId)
    const session = sessions[sessionId]
    if (!marks || !session) continue
    const back = Object.values(session.turns).filter((receipt) => (
      receipt.state === 'seen' && receipt.outcome !== 'cancelled'
      && receipt.seq !== undefined && receipt.seq > marks.readSeq && receipt.seq <= marks.resultSeq
    ))
    if (back.length === 0) continue
    const turns = { ...session.turns }
    for (const receipt of back) turns[receipt.turnId] = { ...receipt, state: 'unread', notificationKey: receipt.notificationKey ?? 'engine' }
    next[sessionId] = { ...session, turns }
    changed = true
  }
  if (changed) hydrate(next)
}
