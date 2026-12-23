import { BellRing, Building2, CalendarClock, CheckCheck, Library, TriangleAlert, X } from 'lucide-react'
import { sayRunSeen } from '../schedules/seenRuns'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { hasTranslation, useI18n, type I18nKey } from '../../i18n'
import { art } from '../rinari/art'
import { cn } from '../../lib/utils'
import {
  NOTIFICATION_MODULES,
  useNotificationCenter,
  visibleIn,
  type CenterNotification,
  type NotificationModule,
  type NotificationTarget,
} from '../../stores/notificationCenter'
import BoardAttentionSection from '../board/BoardAttentionSection'
import ConversationAttentionSection, { useConversationAttentionTotal } from './ConversationAttentionSection'
import { unreadTurnIds, useBoardAttentionStore } from '../../stores/boardAttention'
import { useSessionReads } from '../../stores/sessionReads'
import { markEverythingRead } from './attentionCommands'
import { useSessionPendingStore } from './attentionIndicators'
import { canRead } from './readMarks'
import { useProfileStore } from '../profiles/profileStore'
import { useUIStore } from '../../stores/ui'

const MODULE_TITLE: Record<NotificationModule, I18nKey> = {
  schedules: 'notifications.module.schedules',
  agency: 'notifications.module.agency',
  skills: 'notifications.module.skills',
  system: 'notifications.module.system',
}
const MODULE_ICON = { schedules: CalendarClock, agency: Building2, skills: Library, system: TriangleAlert } as const
const TONE_DOT: Record<NonNullable<CenterNotification['tone']>, string> = {
  info: 'bg-[var(--accent)]',
  success: 'bg-[var(--success)]',
  warning: 'bg-[var(--warning)]',
  error: 'bg-[var(--danger)]',
}
const PER_MODULE = 8

export interface NotificationCenterProps {
  labelFor: (sessionId: string) => string
  projectFor?: (sessionId: string) => string | null
  goBoard: () => void
  onOpenTarget: (target: NotificationTarget) => void
  disabled?: boolean
}

function ago(at: number, lang: string): string {
  const minutes = Math.round((Date.now() - at) / 60_000)
  const format = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  if (minutes < 60) return format.format(-minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 24) return format.format(-hours, 'hour')
  return format.format(-Math.round(hours / 24), 'day')
}

/**
 * La campana: un solo sitio para lo que la app avisó, por módulo. Boards se
 * deriva en vivo de los paneles; tareas programadas y skills se guardan aquí
 * cuando llegan, además del aviso emergente.
 */
export default function NotificationCenter({ labelFor, projectFor, goBoard, onOpenTarget, disabled = false }: NotificationCenterProps) {
  const { t, lang } = useI18n()
  const titleOf = (item: CenterNotification) => (item.titleKey && hasTranslation(item.titleKey) ? t(item.titleKey, item.titleParams) : item.title)
  const [open, setOpen] = useState(false)
  // Cada perfil ve sus avisos y los de toda la app (#13 de la auditoría de la Agency).
  const activeProfile = useProfileStore((state) => state.activeId)
  const allItems = useNotificationCenter((state) => state.items)
  const items = useMemo(() => allItems.filter((item) => visibleIn(item, activeProfile)), [allItems, activeProfile])
  const dismiss = useNotificationCenter((state) => state.dismiss)
  // Conversaciones que piden algo (todas, también las de Boards) + avisos sin leer.
  const conversationsTotal = useConversationAttentionTotal()
  const pendingSessions = useSessionPendingStore((state) => state.bySession)
  // «Mark all» also covers what only the Engine knows is unread (it ended far
  // away, or a read it did not accept); one that is offline cannot be marked.
  const unreadResults = useBoardAttentionStore((state) => Object.entries(state.sessions).some(([id, session]) => unreadTurnIds(session).length > 0 && canRead(id)))
  const unreadMarks = useSessionReads((state) => Object.entries(state.marks).some(([id, marks]) => marks.unread && canRead(id, marks)))
  const unread = items.filter((item) => !item.read).length
  // Un aviso que espera al dueño en una conversación que ya cuenta como
  // «te necesita» no suma dos veces.
  const counted = items.filter((item) => !item.read && !(item.needsYou && item.target?.kind === 'session' && pendingSessions[item.target.sessionId])).length
  const total = conversationsTotal + counted
  // Lo que la campana enseña de cada módulo: los más recientes, y el resto con
  // «Ver más» (como los fijados de la barra lateral).
  const [expanded, setExpanded] = useState<ReadonlySet<NotificationModule>>(() => new Set())
  const groups = useMemo(
    () => NOTIFICATION_MODULES.map((module) => {
      const all = items.filter((item) => item.module === module)
      return { module, entries: expanded.has(module) ? all : all.slice(0, PER_MODULE), hidden: Math.max(all.length - PER_MODULE, 0) }
    }),
    [items, expanded],
  )
  const toggleModule = (module: NotificationModule) => setExpanded((current) => {
    const next = new Set(current)
    if (!next.delete(module)) next.add(module)
    return next
  })

  // Abrir la campana es ver lo que enseña: al cerrarla, por la vía que sea,
  // eso queda leído. Lo que no cupo sigue sin leer, y lo que espera al dueño
  // también, hasta que se resuelva.
  const shown = useRef(new Set<string>())
  useEffect(() => {
    if (!open) return
    for (const group of groups) for (const item of group.entries) shown.current.add(item.id)
  }, [open, groups])
  const close = () => {
    setOpen(false)
    setExpanded(new Set())
    const ids = shown.current
    shown.current = new Set()
    if (ids.size > 0) useNotificationCenter.getState().markShownRead(ids)
  }
  const go = (item: CenterNotification) => {
    close()
    // Opening its row is being shown that run.
    seen([item])
    if (item.target) onOpenTarget(item.target)
  }
  // Opening a row is being shown its run; so is taking it off the bell, or
  // the next start would tell it again.
  const seen = (rows: CenterNotification[]) => {
    for (const { scheduleRun } of rows) if (scheduleRun) void sayRunSeen(scheduleRun.engine, scheduleRun.runId)
  }
  // A system notice about several things opens it: each one has its row here.
  const request = useUIStore((state) => state.bellRequest)
  const attended = useRef(request)
  useEffect(() => {
    if (attended.current === request) return
    attended.current = request
    setOpen(true)
  }, [request])

  return (
    <Popover
      open={open}
      onOpenChange={(value) => (value ? setOpen(true) : close())}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="app-topbar-icon app-topbar-attention"
          aria-label={t('notifications.open', { n: total })}
          title={t('notifications.open', { n: total })}
          disabled={disabled}
          data-testid="notification-center-trigger"
        >
          <BellRing size={16} aria-hidden="true" />
          {total > 0 && <span className="app-topbar-attention-badge" aria-hidden="true">{total > 99 ? '99+' : total}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="notify-pop max-h-[70vh] w-96 overflow-y-auto p-2" aria-label={t('notifications.title')}>
        <div className="flex items-center gap-2 px-2 pt-1 pb-2">
          <span className="mr-auto font-display text-[15px] font-bold text-[var(--text)]">{t('notifications.title')}</span>
          {(unread > 0 || unreadResults || unreadMarks) && (
            <button type="button" className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-2)] hover:underline" onClick={() => markEverythingRead()}>
              <CheckCheck size={12} aria-hidden="true" /> {t('notifications.markAll')}
            </button>
          )}
          {items.length > 0 && (
            <button type="button" className="btn btn-quiet btn-xs" onClick={() => { seen(items); useNotificationCenter.getState().clear(undefined, activeProfile) }}>
              {t('notifications.clearAll')}
            </button>
          )}
        </div>
        {conversationsTotal === 0 && items.length === 0 && (
          <div className="notify-empty"><img src={art.chibi('sleep')} alt="" draggable={false} /><p>{t('notifications.empty')}</p></div>
        )}
        <div className="space-y-3">
          <ConversationAttentionSection
            labelFor={labelFor}
            projectFor={projectFor}
            onOpen={(sessionId, turnId) => { close(); onOpenTarget({ kind: 'session', sessionId, turnId }) }}
          />
          <BoardAttentionSection labelFor={labelFor} goBoard={goBoard} onNavigate={close} />
          {groups.map(({ module, entries, hidden }) => {
            if (entries.length === 0) return null
            const Icon = MODULE_ICON[module]
            return (
              <section key={module} aria-label={t(MODULE_TITLE[module])} className="border-t border-[var(--line-1)] pt-2">
                <p className="flex items-center gap-1.5 px-1 pb-1.5 text-[11px] font-semibold tracking-wide text-[var(--text-subtle)] uppercase">
                  <Icon size={12} aria-hidden="true" /> {t(MODULE_TITLE[module])}
                </p>
                <ul className="space-y-0.5">
                  {entries.map((item) => (
                    <li key={item.id} className="notify-item group flex items-start gap-1 rounded-[var(--r-sm)] hover:bg-[var(--bg-hover)]" data-unread={!item.read || undefined}>
                      <button type="button" onClick={() => go(item)} className="flex min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-left">
                        <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', item.read ? 'bg-transparent' : TONE_DOT[item.tone ?? 'info'])} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs text-[var(--text)]">{titleOf(item)}</span>
                          {item.body && <span className="block truncate text-[11px] text-[var(--text-muted)]">{item.body}</span>}
                          <span className="block text-[10px] text-[var(--text-subtle)]">{ago(item.at, lang)}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={t('notifications.dismiss', { title: titleOf(item) })}
                        onClick={() => { seen([item]); dismiss(item.id) }}
                        className="mt-1 mr-1 rounded p-1 text-[var(--text-subtle)] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[var(--text)]"
                      >
                        <X size={11} />
                      </button>
                    </li>
                  ))}
                </ul>
                {hidden > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleModule(module)}
                    aria-expanded={expanded.has(module)}
                    className="mt-0.5 px-2 text-[11px] text-[var(--text-subtle)] transition-colors hover:text-[var(--text-muted)]"
                    data-testid={`notifications-more-${module}`}
                  >
                    {expanded.has(module) ? t('notifications.showLess') : t('notifications.showMore', { n: hidden })}
                  </button>
                )}
              </section>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
