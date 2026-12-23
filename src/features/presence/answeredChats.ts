import { LOCAL_ENGINE } from '../../platform/environments'
import { desktopApi } from '../../services/desktop'
import { engineApi, isCommandError } from '../../services/engine'
import { useNotificationCenter } from '../../stores/notificationCenter'
import { replyRow, toldRow } from './autonomy'

/** What a chat did that waits for the owner's answer. */
const ASKS = new Set(['approval.requested', 'question.requested'])

/** What may leave a chat waiting for nothing: it was answered, it lapsed, or its turn ended. */
export const MAY_STOP_WAITING = new Set([
  'approval.resolved', 'approval.expired', 'question.resolved', 'question.expired',
  'turn.completed', 'turn.failed', 'turn.cancelled', 'turn.stopped',
])

/** The most the Engine gives of what she keeps at once: a row of the bell may be days old. */
const INBOX = 500

/** One that was deleted asks nothing. */
const hasQuestion = (sessionId: string, engine: string) => desktopApi.questions(sessionId, engine)
  .then(({ questions }) => questions.some((item) => item.status === 'pending'))
  .catch((error: unknown) => {
    if (isCommandError(error) && (error.code === 'NOT_FOUND' || error.code === 'SESSION_NOT_FOUND')) return false
    throw error
  })

/**
 * What Presence told about chats that wait for the owner (a permission, a
 * question) leaves the bell once none of them does, whoever answered and from
 * wherever: the Engine says what waits now. What tells anything else stays,
 * and so does all of it while the Engine cannot say.
 *
 * The row does not carry its chats: they are asked for, once each, so one
 * saved by an earlier window leaves too.
 */
export function followAnsweredChats(): (engine: string, sessionId?: string) => Promise<void> {
  /** The chats each row is about, when all it tells is that they wait. */
  const chats = new Map<string, string[]>()
  return async (engine, sessionId) => {
    const told = useNotificationCenter.getState().items.flatMap(({ id, target }) => (
      id.startsWith(toldRow('')) && !id.startsWith(replyRow('')) && target?.kind === 'session' && (target.engine ?? LOCAL_ENGINE) === engine ? [id] : []
    ))
    const unknown = told.filter((id) => !chats.has(id))
    if (unknown.length > 0) {
      const { items } = await engineApi.presenceInbox({ limit: INBOX }, engine)
      for (const id of unknown) {
        // An action of hers is about what woke her.
        const about = items.filter((item) => toldRow(item.id) === id || (item.action_id && toldRow(item.action_id) === id))
        chats.set(id, about.every((item) => ASKS.has(item.event) && item.session_id) ? about.map((item) => item.session_id!) : [])
      }
    }
    const rows = told.filter((id) => (sessionId ? chats.get(id)!.includes(sessionId) : chats.get(id)!.length > 0))
    if (rows.length === 0) return
    const { approvals } = await engineApi.approvalList(engine)
    const waiting = new Set(approvals.map((item) => item.session_id))
    for (const chat of new Set(rows.flatMap((id) => chats.get(id)!))) {
      if (!waiting.has(chat) && await hasQuestion(chat, engine)) waiting.add(chat)
    }
    for (const id of rows) if (!chats.get(id)!.some((chat) => waiting.has(chat))) useNotificationCenter.getState().dismiss(id)
  }
}
