import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { inputClass, Row, Section } from '../../components/settings/parts'
import { Select } from '../../components/ui/select'
import { Switch } from '../../components/ui/switch'
import { commandMessage, type PresenceAutonomy, type PresenceAutonomyChange } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import { useEnvironments } from '../../stores/environments'
import { costText } from './autonomy'

const PULSES: PresenceAutonomy['pulse_minutes'][] = [0, 15, 30, 60, 120, 240]
const QUIET_DEFAULT = { start: '22:00', end: '07:00' }

/**
 * Ajustes → Presencia → Autonomía (idea-presencia §5): el freno, las horas
 * en que no te interrumpe, los topes de gasto y el vistazo periódico. Sin
 * encargos no actúa sola; los encargos se le piden hablándole.
 */
export default function AutonomySettings() {
  const { t, lang } = useI18n()
  const autonomy = usePresenceStore((state) => state.autonomy)
  const setAutonomy = usePresenceStore((state) => state.setAutonomy)
  const engine = usePresenceStore((state) => state.engine)
  // Apagada no usa el modelo solo en un Engine que lo cumple (presence_off_v1).
  const offStops = useEnvironments((state) => state.environments.find((item) => item.engine === engine)?.capabilities.presence_off_v1 === true)
  const [saving, setSaving] = useState(false)
  if (!autonomy) return null

  const save = async (change: PresenceAutonomyChange) => {
    setSaving(true)
    try {
      await setAutonomy(change)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const pulseLabel = (minutes: number) =>
    minutes === 0
      ? t('presence.settings.pulseOff')
      : minutes === 60
        ? t('presence.settings.pulseHour')
        : minutes > 60
          ? t('presence.settings.pulseHours', { n: minutes / 60 })
          : t('presence.settings.pulseMinutes', { n: minutes })
  const quiet = autonomy.quiet_hours

  return (
    <Section title={t('presence.settings.autoTitle')} desc={t('presence.settings.autoDesc')}>
      <div data-testid="presence-autonomy-settings" className="space-y-4">
        <Row
          title={t('presence.settings.autoPaused')}
          desc={offStops ? `${t('presence.settings.autoPausedHint')} ${t('presence.settings.autoPausedOff')}` : t('presence.settings.autoPausedHint')}
          control={
            <Switch
              checked={autonomy.paused}
              disabled={saving}
              onCheckedChange={(paused) => void save({ paused })}
              aria-label={t('presence.settings.autoPaused')}
              data-testid="presence-autonomy-paused"
            />
          }
        />
        <Row
          title={t('presence.settings.quiet')}
          desc={t('presence.settings.quietHint')}
          control={
            <Switch
              checked={quiet !== null}
              disabled={saving}
              onCheckedChange={(on) => void save({ quiet_hours: on ? QUIET_DEFAULT : null })}
              aria-label={t('presence.settings.quiet')}
              data-testid="presence-autonomy-quiet"
            />
          }
        />
        {quiet && (
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]" data-testid="presence-autonomy-quiet-hours">
            <label className="flex items-center gap-2">
              <span>{t('presence.settings.quietFrom')}</span>
              <input
                type="time"
                className="field-input"
                value={quiet.start}
                disabled={saving}
                aria-label={t('presence.settings.quietFrom')}
                onChange={(event) => {
                  const start = event.target.value
                  if (start && start !== quiet.end) void save({ quiet_hours: { start, end: quiet.end } })
                }}
              />
            </label>
            <label className="flex items-center gap-2">
              <span>{t('presence.settings.quietTo')}</span>
              <input
                type="time"
                className="field-input"
                value={quiet.end}
                disabled={saving}
                aria-label={t('presence.settings.quietTo')}
                onChange={(event) => {
                  const end = event.target.value
                  if (end && end !== quiet.start) void save({ quiet_hours: { start: quiet.start, end } })
                }}
              />
            </label>
          </div>
        )}
        <Row
          title={t('presence.settings.budgetTurn')}
          desc={t('presence.settings.budgetTurnHint')}
          control={<Budget value={autonomy.budget_turn_usd} label={t('presence.settings.budgetTurn')} disabled={saving} onSave={(value) => save({ budget_turn_usd: value })} testId="presence-autonomy-budget-turn" />}
        />
        <Row
          title={t('presence.settings.budgetDay')}
          desc={t('presence.settings.budgetDayHint', { cost: costText(autonomy.spent_today_usd, lang) ?? '$0' })}
          control={<Budget value={autonomy.budget_day_usd} label={t('presence.settings.budgetDay')} disabled={saving} onSave={(value) => save({ budget_day_usd: value })} testId="presence-autonomy-budget-day" />}
        />
        <Row
          title={t('presence.settings.pulse')}
          desc={t('presence.settings.pulseHint')}
          control={
            <Select
              value={String(autonomy.pulse_minutes)}
              options={PULSES.map((minutes) => ({ value: String(minutes), label: pulseLabel(minutes) }))}
              onChange={(next) => void save({ pulse_minutes: Number(next) as PresenceAutonomy['pulse_minutes'] })}
              label={t('presence.settings.pulse')}
              disabled={saving}
              testId="presence-autonomy-pulse"
            />
          }
        />
      </div>
    </Section>
  )
}

/** Un tope en dólares: vacío es sin tope. Se guarda al salir del campo o con Enter. */
function Budget({ value, label, disabled, onSave, testId }: {
  value: number | null
  label: string
  disabled: boolean
  onSave: (value: number | null) => Promise<void>
  testId: string
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(value === null ? '' : String(value))
  useEffect(() => setDraft(value === null ? '' : String(value)), [value])
  const commit = () => {
    const text = draft.trim().replace(',', '.')
    const next = text === '' ? null : Number(text)
    if (next !== null && (!Number.isFinite(next) || next <= 0)) {
      toast.error(t('presence.settings.budgetInvalid'))
      setDraft(value === null ? '' : String(value))
      return
    }
    if (next === value) return
    void onSave(next)
  }
  return (
    <div className="flex items-center gap-1 text-xs text-[var(--text-muted)]">
      <span aria-hidden="true">$</span>
      <input
        type="text"
        inputMode="decimal"
        className={`${inputClass} w-24`}
        value={draft}
        placeholder={t('presence.settings.noBudget')}
        aria-label={label}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') commit() }}
        data-testid={testId}
      />
    </div>
  )
}
