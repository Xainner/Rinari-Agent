import { LoaderCircle } from 'lucide-react'
import { useI18n, type I18nKey } from '../../i18n'
import { activityState, turnDuration, turnIsActive } from './activityPresentation'
import { toolArguments, toolCategory } from './formatActivity'
import { elapsedLabel } from './TurnMeta'
import TokenUsage from './TokenUsageIndicator'
import type { TurnTimeline } from './types'
import { ActivityText } from './ActivityText'
import { isPaused } from './stopText'

type Translate = ReturnType<typeof useI18n>['t']

/** Lo que Rinari hace ahora mismo, en una línea («Leyendo un archivo…», «Pensando…»). */
export function liveActionLabel(timeline: TurnTimeline, t: Translate, now?: number): string {
  const state = activityState(timeline)
  if (state.kind === 'action') {
    const item = state.item
    if (item.type === 'tool') {
      const category = toolCategory(item.tool)
      // A command that says what it checks: running is not passing, and only its output tells.
      const checks = item.tool === 'shell.exec' ? toolArguments(item).verifies : undefined
      return item.tool === 'agent.wait' ? t('activity.live.agents')
        : item.tool === 'wait.for' ? t('activity.live.wait')
        : checks === 'test' ? t('activity.live.tests')
        : typeof checks === 'string' ? t('activity.live.verify')
        : category === 'other' ? t('activity.live.tool', { tool: item.tool })
          : t(`activity.live.${category}` as I18nKey)
    }
    if (item.type === 'vision') {
      const images = timeline.items.filter(i => i.type === 'vision' && i.route !== 'conversation')
      const total = images.reduce((n, i) => n + (i.type === 'vision' ? Math.max(1, i.images.length) : 0), 0)
      const finished = images.filter(i => 'status' in i && !['running', 'queued', 'preparing'].includes(i.status ?? '')).reduce((n, i) => n + (i.type === 'vision' ? Math.max(1, i.images.length) : 0), 0)
      return t('activity.live.vision', { n: finished, total })
    }
    return t(item.type === 'context' ? 'activity.live.context' : 'activity.live.verification')
  }
  if (state.kind === 'retrying') {
    // Con la espera del Engine, la cuenta atrás hasta el reintento (auditoría 2026-11 A3).
    const left = now !== undefined && state.retry.retryAt !== undefined ? Math.ceil((state.retry.retryAt - now) / 1000) : 0
    return left > 0
      ? t('activity.live.retryingIn', { s: left, n: state.retry.attempt, total: state.retry.maxAttempts })
      : t('activity.live.retrying', { n: state.retry.attempt, total: state.retry.maxAttempts })
  }
  if (state.kind === 'thinking' && state.input) {
    const parts = (state.input.path ?? '').split(/[\\/]/).filter(Boolean)
    const target = parts.length ? parts.slice(-2).join('/') : state.input.tool
    const size = state.input.chars >= 1024 ? `${Math.round(state.input.chars / 1024)} KB` : `${state.input.chars} B`
    return t('activity.live.writingInput', { target, size })
  }
  if (state.kind === 'thinking' && state.reasoning) {
    // Lo que va pensando, en una línea: su última frase o cuánto lleva (C4).
    const tail = state.reasoning.tail ?? ''
    if (tail) return t('activity.live.reasoningTail', { tail: tail.length > 90 ? `…${tail.slice(-89)}` : tail })
    const size = state.reasoning.chars >= 1024 ? `${Math.round(state.reasoning.chars / 1024)} KB` : `${state.reasoning.chars} B`
    return t('activity.live.reasoning', { size })
  }
  return t(`activity.live.${state.kind}` as I18nKey)
}

export function ActivityHeader({ timeline, now, previous = false }: { timeline: TurnTimeline; now: number; previous?: boolean }) {
  const { t } = useI18n()
  if (previous) return <span>{t('activity.previous')}</span>
  const state = activityState(timeline)
  const active = turnIsActive(timeline.status)
  const duration = turnDuration(timeline, now)
  let label: string
  if (state.kind !== 'action' && !active) {
    // G-1: cortado por el límite de salida no es «completada»; parado en un
    // permiso que nadie contestó, no es «detenido»: te espera (A7).
    const ending = timeline.status === 'completed' && timeline.cut ? 'cut'
      : timeline.status === 'stopped' && isPaused(timeline.stopReason) ? 'paused' : timeline.status
    label = t(`activity.terminal.${ending}` as I18nKey)
    if (duration !== null) label = t(`activity.terminal.${ending}Duration` as I18nKey, { duration: elapsedLabel(duration) })
    else label += ` · ${t('activity.durationUnknown')}`
  } else label = liveActionLabel(timeline, t, now)
  return <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
    {active && <span className="w-full tabular-nums">{duration === null ? t('activity.inProgressUnknown') : t('activity.inProgress', { duration: elapsedLabel(duration) })}</span>}
    {active && <LoaderCircle size={13} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" />}
    <ActivityText active={active} role={active ? 'status' : undefined} aria-live={active ? 'polite' : undefined} className="min-w-0 break-words">{label}</ActivityText>
    {active && state.parallel > 0 && <span className="text-xs">{t('activity.parallelAgents', { n: state.parallel })}</span>}
    {state.kind === 'action' && state.simultaneous > 1 && <span className="text-xs">{t('activity.parallelActions', { n: state.simultaneous })}</span>}
    {active && <TokenUsage usage={timeline.usage} />}
  </span>
}
