import { useCallback, useSyncExternalStore } from 'react'
import { onEngineEvent, type EngineEventMsg } from '../../services/engine'
import { LOCAL_ENGINE, homeOfSession, onSessionEngine } from '../../platform/environments'
import { environmentOf, onEnvironmentReady } from '../../stores/environments'

/**
 * Something a conversation's Rinari keeps and only says when asked: its
 * questions, the messages that wait. One load per conversation, shared by
 * whoever looks at it, from the first one until the last one leaves. It is asked
 * again when an event touches it, and when its environment is back: what
 * changed meanwhile had nobody to tell it to. With `home` and `about` it is
 * something of anything else that has an id, like an environment itself.
 */
export interface SessionResource<T> {
  subscribe: (sessionId: string, listener: () => void) => () => void
  /** `undefined` while nobody has answered. The same reference until it changes. */
  get: (sessionId: string) => T | undefined
  refresh: (sessionId: string) => void
  use: (sessionId: string) => T | undefined
  resetForTests: () => void
}

interface Entry<T> {
  value: T | undefined
  listeners: Set<() => void>
  /** The last time it was asked: an answer to an earlier one arrives late. */
  asked: number
  /** An answer is on its way. */
  waiting: boolean
  /** The environment it was last meant for. */
  home: string
}

const sessionOf = (event: EngineEventMsg): unknown => event.payload.session_id
const isReady = (engine: string) => environmentOf(engine)?.state === 'ready'

export function sessionResource<T>({ ask, touchedBy, onFailure, home: homeOf = homeOfSession, about = sessionOf }: {
  ask: (sessionId: string) => Promise<T>
  /** Whether an event of that conversation can have changed it. */
  touchedBy: (event: EngineEventMsg) => boolean
  onFailure?: (error: unknown) => void
  /** The environment that keeps it. */
  home?: (id: string) => string
  /** The id of what an event is about. */
  about?: (event: EngineEventMsg) => unknown
}): SessionResource<T> {
  const entries = new Map<string, Entry<T>>()
  let stop: (() => void) | null = null

  function refresh(sessionId: string): void {
    const entry = entries.get(sessionId)
    const engine = homeOf(sessionId)
    if (!entry) return
    entry.home = engine
    // A server that does not answer now is asked when it is back.
    if (engine !== LOCAL_ENGINE && !isReady(engine)) return
    entry.waiting = true
    const asked = ++entry.asked
    const current = () => entries.get(sessionId) === entry && entry.asked === asked
    ask(sessionId).then((value) => {
      if (!current()) return
      entry.waiting = false
      if (Object.is(entry.value, value)) return
      entry.value = value
      for (const listener of [...entry.listeners]) listener()
    }).catch((error) => {
      if (!current()) return
      entry.waiting = false
      // Asked before its Rinari was ready, it is asked again when it is.
      if (isReady(engine)) onFailure?.(error)
    })
  }

  function listen(): () => void {
    let stopped = false
    let unlisten: (() => void) | undefined
    void onEngineEvent((event) => {
      const sessionId = about(event)
      if (!stopped && typeof sessionId === 'string' && entries.has(sessionId) && touchedBy(event)) refresh(sessionId)
    }).then((off) => {
      if (stopped) off()
      else unlisten = off
    })
    const unwatch = onEnvironmentReady((engine) => {
      for (const sessionId of [...entries.keys()]) if (homeOf(sessionId) === engine) refresh(sessionId)
    })
    // Learnt after it was asked (a list that arrives late): asked where it is.
    const unmoved = onSessionEngine(() => {
      for (const [sessionId, entry] of [...entries]) if (homeOf(sessionId) !== entry.home) refresh(sessionId)
    })
    return () => {
      stopped = true
      unmoved()
      unlisten?.()
      unwatch()
    }
  }

  function subscribe(sessionId: string, listener: () => void): () => void {
    if (!sessionId) return () => {}
    let entry = entries.get(sessionId)
    if (!entry) {
      entry = { value: undefined, listeners: new Set(), asked: 0, waiting: false, home: homeOf(sessionId) }
      entries.set(sessionId, entry)
      stop ??= listen()
      refresh(sessionId)
    } else if (entry.value === undefined && !entry.waiting) {
      // The last ask got nothing: whoever arrives now tries again.
      refresh(sessionId)
    }
    const { listeners } = entry
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size > 0) return
      // Released later: whoever mounts again at once (StrictMode, another
      // identity of the same subscriber) finds it as it was, without asking.
      queueMicrotask(() => {
        if (listeners.size > 0 || entries.get(sessionId)?.listeners !== listeners) return
        entries.delete(sessionId)
        if (entries.size > 0) return
        stop?.()
        stop = null
      })
    }
  }

  const get = (sessionId: string) => entries.get(sessionId)?.value

  function use(sessionId: string): T | undefined {
    // A stable identity per conversation: React only subscribes again when it changes.
    const subscribeTo = useCallback((listener: () => void) => subscribe(sessionId, listener), [sessionId])
    const snapshot = useCallback(() => get(sessionId), [sessionId])
    return useSyncExternalStore(subscribeTo, snapshot, () => undefined)
  }

  return {
    subscribe,
    get,
    refresh,
    use,
    resetForTests: () => {
      entries.clear()
      stop?.()
      stop = null
    },
  }
}
