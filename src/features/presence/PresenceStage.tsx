import { useEnvironments } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import { useMemo, type ReactNode } from 'react'
import { hasTranslation, useI18n } from '../../i18n'
import { useBoardAttentionStore } from '../../stores/boardAttention'
import { useNotificationCenter, type CenterNotification, type NotificationTarget } from '../../stores/notificationCenter'
import { useRuntimeStore } from '../engine/EngineContext'
import { useSessionTimelines } from '../engine/sessionSelectors'
import { useSessionPendingStore } from '../notifications/attentionIndicators'
import { useProfileStore } from '../profiles/profileStore'
import { usePresenceStore } from '../../stores/presence'
import { itemText, triggerText } from './autonomy'
import { buildBriefing, buildDay, type BriefItem } from './briefing'
import PresenceBar from './PresenceBar'
import PresenceBrief from './PresenceBrief'
import PresencePanel, { type PresenceChat } from './PresencePanel'
import { PresenceAwayNotice } from './PresenceOutbox'
import { usePresenceAway } from './usePresenceAway'

/**
 * La vista de Presencia (idea-presencia.md §3.5): su conversación con la
 * escena (el orbe y lo que dice), «Mientras no estabas» al volver y, al
 * entrar del todo, «Su día».
 */
export default function PresenceStage({ presenceId, full, onToggleFull, waiting, working, labelFor, schedules, onOpen, onOpenTarget, children }: {
  presenceId: string
  full: boolean
  onToggleFull: () => void
  waiting: PresenceChat[]
  working: PresenceChat[]
  labelFor: (sessionId: string) => string
  /** Whether the environment in use has scheduled tasks: what counts until Presence's says. */
  schedules: boolean
  onOpen: (sessionId: string, turnId?: string) => void
  onOpenTarget: (target: NotificationTarget) => void
  /** La conversación de Presencia (con su escena). */
  children: ReactNode
}) {
  const { t } = useI18n()
  const since = usePresenceAway(true)
  const attention = useBoardAttentionStore((state) => state.sessions)
  const pending = useSessionPendingStore((state) => state.bySession)
  const notifications = useNotificationCenter((state) => state.items)
  const profileId = useProfileStore((state) => state.activeId)
  const noticeTitle = (item: CenterNotification) => (item.titleKey && hasTranslation(item.titleKey) ? t(item.titleKey, item.titleParams) : item.title)
  const actions = usePresenceStore((state) => state.actions)
  const kept = usePresenceStore((state) => state.kept)
  const orders = usePresenceStore((state) => state.orders)
  // Presence may live on a server while Normal uses another environment: its
  // scheduled tasks are that one's, and so is the screen they open.
  const home = usePresenceStore((state) => state.engine)
  const there = useEnvironments((state) => state.environments.find((item) => item.engine === home)?.capabilities)
  const watches = there && Object.keys(there).length > 0 ? there.scheduled_tasks_v1 === true : schedules

  const brief = useMemo(
    () => since === null ? [] : buildBriefing({
      since, presenceId, attention, pending, notifications, profileId, titleOf: labelFor, noticeTitle,
      actions, kept, keptTitle: (item) => itemText(item, t), actionTitle: (action) => triggerText(action, orders, t),
    }),
    // labelFor/noticeTitle change identity each render; what they read moves with these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [since, presenceId, attention, pending, notifications, profileId, actions, kept, orders, t],
  )
  const openBrief = (item: BriefItem) => {
    if (item.kind === 'notice') {
      if (item.target) onOpenTarget(item.target)
    } else if (item.kind === 'kept') {
      if (item.sessionId) onOpen(item.sessionId)
    } else if (item.kind === 'action') {
      onOpen(item.sessionId, item.turnId ?? undefined)
    } else onOpen(item.sessionId, item.kind === 'waiting' ? undefined : item.turnId)
  }

  return (
    <div className="presence-stage" data-full={full ? '' : undefined} data-testid="presence-stage">
      <div className="presence-main">
        <PresenceBar working={working.length} waiting={waiting.length} full={full} onToggleFull={onToggleFull} />
        {since !== null && <PresenceBrief items={brief} since={since} onOpen={openBrief} />}
        <PresenceAwayNotice />
        <div className="presence-chat">{children}</div>
      </div>
      {full && (
        <PresenceDay
          presenceId={presenceId}
          waiting={waiting}
          working={working}
          labelFor={labelFor}
          noticeTitle={noticeTitle}
          schedules={watches}
          onOpen={onOpen}
          onOpenTarget={onOpenTarget}
          onOpenSchedules={() => useUIStore.getState().openSchedule(null, home)}
        />
      )}
    </div>
  )
}

/** «Su día» con sus datos: solo se calcula mientras está abierto. */
function PresenceDay({ presenceId, waiting, working, labelFor, noticeTitle, schedules, onOpen, onOpenTarget, onOpenSchedules }: {
  presenceId: string
  waiting: PresenceChat[]
  working: PresenceChat[]
  labelFor: (sessionId: string) => string
  noticeTitle: (item: CenterNotification) => string
  schedules: boolean
  onOpen: (sessionId: string, turnId?: string) => void
  onOpenTarget: (target: NotificationTarget) => void
  onOpenSchedules: () => void
}) {
  const { t } = useI18n()
  const runtime = useRuntimeStore()
  const turns = useSessionTimelines(runtime, presenceId)
  const attention = useBoardAttentionStore((state) => state.sessions)
  const notifications = useNotificationCenter((state) => state.items)
  const profileId = useProfileStore((state) => state.activeId)
  const today = useMemo(
    () => buildDay({ now: Date.now(), presenceId, presenceTurns: Object.values(turns), attention, notifications, profileId, titleOf: labelFor, noticeTitle }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presenceId, turns, attention, notifications, profileId, t],
  )
  return (
    <PresencePanel
      waiting={waiting}
      working={working}
      today={today}
      schedules={schedules}
      onOpen={onOpen}
      onOpenTarget={onOpenTarget}
      onOpenSchedules={onOpenSchedules}
    />
  )
}
