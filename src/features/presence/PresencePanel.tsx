import { Bell, CalendarClock, LoaderCircle, Sun } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useI18n } from '../../i18n'
import { engineApi, type ScheduledTask } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import type { NotificationTarget } from '../../stores/notificationCenter'
import { clockLabel, startOfDay, type DayEntry } from './briefing'
import { isOpenProposal } from './autonomy'
import PresenceAutonomy from './PresenceAutonomy'
import { ProposalCard } from './PresenceReplies'
import WaitingReplies from './WaitingReplies'

export interface PresenceChat {
  id: string
  title: string
  /** Proyecto de la conversación, si tiene. */
  project: string | null
  /** Desde cuándo trabaja (ms epoch), si se sabe. */
  since?: number | null
}

/** Las tareas programadas que se muestran en «Vigilando». */
const WATCHING = 3
const REFRESH_MS = 60_000

/**
 * «Su día» (idea-presencia.md §3.5), el panel al entrar del todo: lo que te
 * espera, lo que trabaja, la línea de hoy y lo que vigila (tus tareas
 * programadas). Cada fila lleva a lo suyo. Solo lo que la app ya sabe.
 * Con autonomía, también lo que hizo sola, lo que te guardó y sus encargos.
 */
export default function PresencePanel({ waiting, working, today, schedules, onOpen, onOpenTarget, onOpenSchedules }: {
  waiting: PresenceChat[]
  working: PresenceChat[]
  today: DayEntry[]
  /** El Engine tiene tareas programadas: «Vigilando» las muestra. */
  schedules: boolean
  onOpen: (sessionId: string, turnId?: string) => void
  onOpenTarget: (target: NotificationTarget) => void
  onOpenSchedules: () => void
}) {
  const { t, lang } = useI18n()
  const now = useNow()
  const watching = useWatching(schedules)
  // Las respuestas que propuso también te esperan (plan 0.4.6 §11.2).
  const replies = usePresenceStore((state) => state.replies)
  const proposals = replies.filter(isOpenProposal)
  const waits = waiting.length + proposals.length
  return (
    <aside className="presence-panel" aria-label={t('presence.panel')} data-testid="presence-panel">
      <header className="presence-day-head">
        <h2>{t('presence.day.title')}</h2>
        <p>{t('presence.day.subtitle')}</p>
      </header>

      <Group testId="presence-waiting" icon={<Bell size={13} aria-hidden="true" />} title={t('presence.panel.waiting')} count={waits} index={0}>
        {proposals.map((proposal) => <ProposalCard key={proposal.id} proposal={proposal} />)}
        {waits === 0 ? <p className="presence-empty">{t('presence.panel.waitingEmpty')}</p> : waiting.map((chat) => (
          <div key={chat.id} className="presence-waiting-item">
            <button type="button" className="presence-card" data-tone="warning" onClick={() => onOpen(chat.id)}>
              <span className="presence-card-dot" aria-hidden="true" />
              <span className="presence-card-text">
                <b>{chat.title || t('sidebar.newChat')}</b>
                <span>{chat.project ?? t('presence.day.waitsYou')}</span>
              </span>
            </button>
            {/* Lo que espera se contesta aquí, sin abrir el chat (plan 0.4.6 §11.1). */}
            <WaitingReplies sessionId={chat.id} />
          </div>
        ))}
      </Group>

      <Group
        testId="presence-working"
        icon={<LoaderCircle size={13} aria-hidden="true" className={working.length > 0 ? 'motion-safe:animate-spin' : undefined} />}
        title={t('presence.panel.working')}
        count={working.length}
        index={1}
      >
        {working.length === 0 ? <p className="presence-empty">{t('presence.panel.workingEmpty')}</p> : working.map((chat) => (
          <button key={chat.id} type="button" className="presence-card" data-tone="live" onClick={() => onOpen(chat.id)}>
            <span className="presence-card-dot" aria-hidden="true" />
            <span className="presence-card-text">
              <b>{chat.title || t('sidebar.newChat')}</b>
              <span>{[chat.project, chat.since ? sinceLabel(chat.since, now, t) : null].filter(Boolean).join(' · ') || t('presence.day.working')}</span>
            </span>
          </button>
        ))}
      </Group>

      <PresenceAutonomy index={2} />

      <Group testId="presence-today" icon={<Sun size={13} aria-hidden="true" />} title={t('presence.day.today')} index={3}>
        {today.length === 0 ? <p className="presence-empty">{t('presence.day.todayEmpty')}</p> : (
          <ol className="presence-line-list">
            {today.map((entry) => {
              const open = entry.kind === 'done' || entry.kind === 'failed'
                ? () => onOpen(entry.sessionId, entry.turnId)
                : entry.kind === 'notice' && entry.target ? () => onOpenTarget(entry.target!) : undefined
              const body = <><time>{clockLabel(entry.at, lang)}</time><span>{dayText(entry, t)}</span></>
              return (
                <li key={entry.id} data-kind={entry.kind}>
                  {open ? <button type="button" onClick={open}>{body}</button> : <div>{body}</div>}
                </li>
              )
            })}
            <li data-kind="now"><div><time>{t('presence.day.now')}</time><span>{nowText(waits, working.length, t)}</span></div></li>
          </ol>
        )}
      </Group>

      {schedules && (
        <Group testId="presence-watching" icon={<CalendarClock size={13} aria-hidden="true" />} title={t('presence.day.watching')} index={4}>
          {watching === null ? null : watching.length === 0 ? (
            <p className="presence-empty">{t('presence.day.watchingEmpty')}</p>
          ) : watching.map((task) => (
            <button key={task.id} type="button" className="presence-card" data-tone="calm" onClick={onOpenSchedules}>
              <span className="presence-card-icon" aria-hidden="true"><CalendarClock size={13} /></span>
              <span className="presence-card-text">
                <b>{task.name}</b>
                <span>{nextLabel(task.next_run_at!, now, lang, t)}</span>
              </span>
            </button>
          ))}
        </Group>
      )}
    </aside>
  )
}

function Group({ testId, icon, title, count, index, children }: {
  testId: string
  icon: ReactNode
  title: string
  count?: number
  index: number
  children: ReactNode
}) {
  return (
    <section className="presence-group" data-testid={testId} style={{ animationDelay: `${80 + index * 60}ms` }}>
      <h3 className="presence-group-title">
        {icon}
        <span>{title}</span>
        {count !== undefined && count > 0 && <span className="presence-count">{count}</span>}
      </h3>
      <div className="presence-list">{children}</div>
    </section>
  )
}

type Translate = ReturnType<typeof useI18n>['t']

function dayText(entry: DayEntry, t: Translate): string {
  if (entry.kind === 'you') return t('presence.day.you', { text: entry.text })
  if (entry.kind === 'done') return t('presence.brief.done', { title: entry.text })
  if (entry.kind === 'failed') return t('presence.brief.failed', { title: entry.text })
  return entry.text
}

function nowText(waiting: number, working: number, t: Translate): string {
  if (waiting > 0) return t(waiting === 1 ? 'presence.day.nowWaitingOne' : 'presence.day.nowWaiting', { n: waiting })
  if (working > 0) return t(working === 1 ? 'presence.day.nowWorkingOne' : 'presence.day.nowWorking', { n: working })
  return t('presence.day.nowCalm')
}

function sinceLabel(since: number, now: number, t: Translate): string {
  const minutes = Math.max(0, Math.floor((now - since) / 60_000))
  return minutes < 1 ? t('presence.day.sinceNow') : t('presence.day.since', { n: minutes })
}

/** «a las 18:00», «mañana 09:00» o «vie 18:00». */
export function nextLabel(epochSeconds: number, now: number, lang: string, t: Translate): string {
  const at = epochSeconds * 1000
  const time = clockLabel(at, lang)
  const today = startOfDay(now)
  const day = startOfDay(at)
  if (day === today) return t('presence.day.nextToday', { time })
  if (day - today === 86_400_000) return t('presence.day.nextTomorrow', { time })
  const weekday = new Date(at).toLocaleDateString(lang === 'es' ? 'es' : 'en', { weekday: 'short' })
  return t('presence.day.nextOn', { day: weekday, time })
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** Las próximas tareas programadas encendidas; `null` mientras se preguntan. */
function useWatching(enabled: boolean): ScheduledTask[] | null {
  const [tasks, setTasks] = useState<ScheduledTask[] | null>(null)
  // Presence may live on a server while Normal uses another environment.
  const engine = usePresenceStore((state) => state.engine)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const load = () => {
      engineApi.scheduleList(engine)
        .then((result) => {
          if (!alive) return
          const next = result.tasks
            .filter((task) => task.enabled && task.next_run_at)
            .sort((a, b) => (a.next_run_at ?? 0) - (b.next_run_at ?? 0))
            .slice(0, WATCHING)
          setTasks(next)
        })
        .catch(() => { if (alive) setTasks([]) })
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [enabled, engine])
  return tasks
}
