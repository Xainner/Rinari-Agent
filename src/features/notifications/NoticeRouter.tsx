import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { onNoticePlace, onNotificationReplied } from '../../services/notifications'
import type { NotificationTarget } from '../../stores/notificationCenter'
import { useUIStore } from '../../stores/ui'

/** Past it, the app opens what it can: a click or an answer does not wait for ever for Rinari to start. */
export const LISTEN_ANYWAY_MS = 60_000

/**
 * A click on a system notice opens what it talks about, on the screen that
 * already has it: a task, a connector, a conversation, the replies that wait,
 * or the bell for one about several things. A conversation's turn and a
 * proposed reply are opened by whoever sends those.
 *
 * The click may be what started Rinari, so the host keeps it until `ready`:
 * what it names has to be known here first.
 */
export default function NoticeRouter({ ready, onOpen, onOpenReplies }: {
  ready: boolean
  onOpen: (target: NotificationTarget) => void
  onOpenReplies: () => void
}) {
  const { t } = useI18n()
  const latest = useRef({ t, onOpen, onOpenReplies })
  latest.current = { t, onOpen, onOpenReplies }

  useEffect(() => {
    let disposed = false
    const stops: Array<() => void> = []
    const keep = (stop: () => void) => { if (disposed) stop(); else stops.push(stop) }
    const openBell = () => useUIStore.getState().openBell()
    void onNoticePlace(({ kind, sessionId, taskId, runId, name, engine }) => {
      const { onOpen: open, onOpenReplies: openReplies } = latest.current
      if (kind === 'replies') openReplies()
      else if (kind === 'schedules') open({ kind, taskId, engine })
      else if (kind === 'connector' && name) open({ kind, name, engine })
      else if (kind !== 'bell' && sessionId) open({ kind: 'session', sessionId, engine, ...(runId ? { runId } : {}) })
      else openBell()
    }).then(keep).catch(() => undefined)
    void onNotificationReplied(({ target, text }) => {
      if (target.sessionId || target.proposalId) return
      // Nobody knows any more what that notice was about: what was written in
      // it went nowhere, so it is said and given back.
      openBell()
      toast.warning(latest.current.t('notify.replyKept.title'), { description: text, duration: 30_000 })
    }).then(keep).catch(() => undefined)
    return () => {
      disposed = true
      for (const stop of stops.splice(0)) stop()
    }
  }, [])

  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), LISTEN_ANYWAY_MS)
    return () => window.clearTimeout(timer)
  }, [])
  // Once said it stays: with the connection lost later, what a click opens
  // fails and is told as it is from anywhere else.
  const listening = ready || waited
  const said = useRef(false)
  useEffect(() => {
    if (!listening || said.current) return
    said.current = true
    void platform().notifications.setListening(true).catch(() => { said.current = false })
  }, [listening])

  return null
}
