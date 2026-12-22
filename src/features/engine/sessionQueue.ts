import { engineApi, type QueuedPromptEntry } from '../../services/engine'
import { sessionResource } from './sessionResource'

/**
 * The messages that wait for a conversation's turn to end, as its Rinari keeps
 * them. One that has no queue leaves it unknown: it does not break the chat.
 */
const queues = sessionResource<QueuedPromptEntry[]>({
  ask: async (sessionId) => {
    const result = await engineApi.queueList(sessionId)
    return result.entries
      ?? result.queue.map((message) => ({ message_id: null, message, state: 'queued', origin: { kind: 'user' } }))
  },
  touchedBy: (event) => event.event === 'session.queue.updated',
})

export const subscribeSessionQueue = queues.subscribe
export const refreshSessionQueue = queues.refresh
export const useSessionQueue = queues.use
export const resetSessionQueuesForTests = queues.resetForTests

/** `null`: nobody has said yet. */
export const queuedMessages = (sessionId: string): number | null => queues.get(sessionId)?.length ?? null
