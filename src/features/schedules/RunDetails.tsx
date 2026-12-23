import { useState } from 'react'
import { toast } from 'sonner'
import { hasTranslation, useI18n, type I18nKey } from '../../i18n'
import { commandMessage, engineApi, type ScheduledRun } from '../../services/engine'
import { useAgencyStore } from '../../stores/agency'
import { PresentedFiles } from '../activity/PresentedFiles'
import type { PresentedFile } from '../activity/types'
import { FileWorkspaceProvider } from '../files/FileWorkspace'
import { wasMissed } from './missedRuns'
import { reasonText } from './runReason'
import { formatWhen } from './scheduleModel'

type Delivery = NonNullable<ScheduledRun['deliveries']>[number]

const KINDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\.(png|jpe?g|gif|webp|bmp|svg)$/i, 'image'],
  [/\.(mp3|wav|ogg|m4a|flac)$/i, 'audio'],
  [/\.(mp4|webm|mov|mkv)$/i, 'video'],
  [/\.pdf$/i, 'pdf'],
  [/\.(docx?|pptx?)$/i, 'office'],
  [/\.(xlsx?|csv|tsv)$/i, 'sheet'],
  [/\.html?$/i, 'html'],
  [/\.(md|markdown)$/i, 'markdown'],
  [/\.(txt|log|json|ya?ml)$/i, 'text'],
  [/\.(zip|7z|tar|gz)$/i, 'archive'],
]

const leaf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

function presented(file: NonNullable<ScheduledRun['files']>[number]): PresentedFile {
  const name = file.name || leaf(file.path)
  if (/^https?:/i.test(file.path)) return { kind: 'web', name, url: file.path }
  return { kind: KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? 'file', name, path: file.path, ...(file.uri ? { uri: file.uri } : {}) }
}

/**
 * What a run left besides its line: where its result got, its files, what was
 * checked and what was not done. A run with nothing of that says nothing.
 */
export default function RunDetails({ run, engine, canDeliver, onRun }: {
  run: ScheduledRun
  engine: string
  /** `schedule_delivery_v1`: send again, confirm and read the whole result. */
  canDeliver: boolean
  /** The run as its Engine answered it. */
  onRun: (run: ScheduledRun) => void
}) {
  const { t, lang } = useI18n()
  const locale = lang === 'es' ? 'es' : 'en'
  const [busy, setBusy] = useState(false)
  const [full, setFull] = useState<{ text: string | null; cut: boolean } | null>(null)
  const names = useAgencyStore((state) => state.byEngine[engine]?.agentNames)
  const files = run.files ?? []
  const there = files.filter((file) => file.change !== 'deleted')
  const deleted = files.filter((file) => file.change === 'deleted')
  const unlisted = Math.max(0, (run.files_total ?? 0) - files.length)
  const left = (run.left ?? []).map((item) => ({ what: String(item.what ?? ''), why: String(item.why ?? '') })).filter((item) => item.what)
  const outcome = typeof run.verification?.outcome === 'string' ? `verification.outcome.${run.verification.outcome}` : ''
  const times = !wasMissed(run) && (run.times ?? 1) > 1 ? run.times! : 0
  // One missed time is what «missed» already says.
  const missed = (run.missed ?? 0) > (wasMissed(run) ? 1 : 0) ? run.missed! : 0
  const long = run.summary_cut === true || (run.summary_cut === false && (run.summary?.length ?? 0) > 200)
  const whole = canDeliver && long

  const act = async (work: () => Promise<{ run: ScheduledRun }>) => {
    setBusy(true)
    try {
      onRun((await work()).run)
    } catch (error) {
      toast.error(commandMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const where = (delivery: Delivery) => {
    if (delivery.kind === 'office') return t('schedules.delivery.office')
    if (delivery.kind === 'connector') return [delivery.server, delivery.tool].filter(Boolean).join(' · ')
    const name = delivery.agent_id ? names?.[delivery.agent_id] : undefined
    return name ?? t('schedules.delivery.agent')
  }

  const readWhole = async () => {
    if (full) return setFull(null)
    try {
      const { result } = await engineApi.scheduleRunGet(run.id, engine)
      setFull({ text: result?.text ?? null, cut: result?.cut ?? false })
    } catch (error) {
      toast.error(commandMessage(error))
    }
  }

  return (
    <div className="mt-1 space-y-1 text-xs text-[var(--text-subtle)] empty:hidden" data-testid="schedule-run-details">
      {(run.deliveries ?? []).map((delivery) => (
        <div key={delivery.destination} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={delivery.status === 'failed' || delivery.status === 'unknown' ? 'text-[var(--warning)]' : undefined}>
            {where(delivery)}: {t(`schedules.delivery.${delivery.status}`)}
            {delivery.status === 'failed' && delivery.reason ? ` (${reasonText(delivery.reason, t)})` : ''}
          </span>
          {canDeliver && delivery.status === 'unknown' && (
            <button type="button" disabled={busy} className="btn btn-quiet btn-xs" onClick={() => void act(() => engineApi.scheduleDeliveryConfirm(run.id, delivery.destination, engine))}>
              {t('schedules.delivery.confirm')}
            </button>
          )}
          {canDeliver && (delivery.status === 'failed' || delivery.status === 'unknown') && (
            <button type="button" disabled={busy} className="btn btn-quiet btn-xs" onClick={() => void act(() => engineApi.scheduleDeliveryRetry(run.id, delivery.destination, delivery.status === 'unknown', engine))}>
              {t('schedules.delivery.retry')}
            </button>
          )}
        </div>
      ))}
      {outcome && hasTranslation(outcome) && <p>{t(outcome as I18nKey)}</p>}
      {left.length > 0 && (
        <p>
          {t('schedules.run.left', { items: left.slice(0, 3).map((item) => (item.why ? `${item.what} (${item.why})` : item.what)).join('; ') })}
          {left.length > 3 ? ` ${t('schedules.run.more', { n: left.length - 3 })}` : ''}
        </p>
      )}
      {times > 0 && <p>{run.since ? t('schedules.run.timesSince', { n: times, when: formatWhen(run.since, locale) }) : t('schedules.run.times', { n: times })}</p>}
      {missed > 0 && <p>{t(missed === 1 ? 'schedules.run.skippedOne' : 'schedules.run.skipped', { n: missed })}</p>}
      {there.length > 0 && (run.session_id ? (
        // No viewer on this screen: a file opens as its place in its folder.
        <FileWorkspaceProvider sessionId={run.session_id} revealOnly>
          <PresentedFiles item={{ id: run.id, type: 'present', activitySeq: 0, occurredAt: (run.finished_at ?? 0) * 1000, files: there.map(presented) }} />
        </FileWorkspaceProvider>
      ) : <p className="break-all">{there.map((file) => file.path).join(', ')}</p>)}
      {deleted.length > 0 && <p className="break-all">{t(deleted.length === 1 ? 'schedules.run.deletedOne' : 'schedules.run.deleted', { names: deleted.map((file) => file.name || leaf(file.path)).join(', ') })}</p>}
      {unlisted > 0 && <p>{t(unlisted === 1 ? 'schedules.run.moreFile' : 'schedules.run.moreFiles', { n: unlisted })}</p>}
      {(run.summary_cut === true || whole) && (
        <p className="flex flex-wrap items-center gap-2">
          {run.summary_cut === true && <span>{t('schedules.run.cut')}</span>}
          {whole && (
            <button type="button" aria-expanded={full !== null} className="btn btn-quiet btn-xs" onClick={() => void readWhole()}>
              {t(full ? 'schedules.run.hide' : 'schedules.run.whole')}
            </button>
          )}
        </p>
      )}
      {full && (full.text === null
        ? <p>{t('schedules.run.notKept')}</p>
        : (
          <>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] p-2 text-[var(--text)]">{full.text}</pre>
            {full.cut && <p>{t('schedules.run.partKept')}</p>}
          </>
        ))}
    </div>
  )
}
