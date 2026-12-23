import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n'
import { commandMessage, engineApi, type ScheduleSpec, type SchedulePreview } from '../../services/engine'
import { formatTime, localOffset, specProblem } from './scheduleModel'

/** How long the schedule stays still before its Engine is asked. */
const DEBOUNCE_MS = 400

/**
 * When the schedule being written would run, or why it cannot: worked out by
 * the Engine that will run it. What the form itself says on saving is not asked.
 */
export default function SchedulePreviewTimes({ spec, engine }: { spec: ScheduleSpec; engine?: string }) {
  const { t, lang } = useI18n()
  const locale = lang === 'es' ? 'es' : 'en'
  const [answer, setAnswer] = useState<{ key: string; preview?: SchedulePreview; error?: string } | null>(null)
  const ready = specProblem(spec, t) === null
  const key = JSON.stringify(spec)

  useEffect(() => {
    if (!ready) return
    let alive = true
    const timer = setTimeout(() => {
      engineApi.schedulePreview(JSON.parse(key) as ScheduleSpec, engine).then(
        (preview) => { if (alive) setAnswer({ key, preview }) },
        (error) => { if (alive) setAnswer({ key, error: commandMessage(error) }) },
      )
    }, DEBOUNCE_MS)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [key, ready, engine])

  // An answer about an earlier schedule says nothing of this one.
  if (!ready || answer?.key !== key) return null
  if (answer.error) return <p role="alert" className="text-xs text-[var(--danger)]">{answer.error}</p>
  const times = answer.preview?.next_runs ?? []
  if (times.length === 0) return null
  const zone = answer.preview!.timezone
  const foreign = zone.utc_offset !== localOffset()
  return (
    <p className="field-hint" role="status" data-testid="schedule-preview">
      {t('schedules.form.next', { times: times.map((time) => formatTime(time, locale, foreign, spec)).join(' · ') })}
      {foreign ? ` — ${t('schedules.clock', { offset: zone.utc_offset })}` : ''}
    </p>
  )
}
