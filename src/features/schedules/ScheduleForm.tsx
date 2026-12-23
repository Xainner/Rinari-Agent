import { isUnlisted, offersModel } from '../../lib/modelOffer'
import { BellOff, BellRing, Bot, X } from 'lucide-react'
import { Select } from '../../components/ui/select'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { useI18n } from '../../i18n'
import { inputClass, labelClass } from '../../lib/ui'
import { commandMessage, engineApi, type ScheduleNotify, type ScheduleSpec, type ScheduledTaskInput } from '../../services/engine'
import { useEngineData } from '../engine/EngineContext'
import { FullAccessDialog } from '../permissions/FullAccessDialog'
import { SCHEDULES_CHANGED_EVENT, draftProblem, emptyCommand, runsHere, useScheduleForm } from './scheduleModel'
import SchedulePreviewTimes from './SchedulePreviewTimes'
import { useCapabilities } from '../engine/capabilities'
import { Switch } from '../../components/ui/switch'
import ScheduleSpecField from './ScheduleSpecField'
import NotifyField, { quietReminder } from './NotifyField'

const KINDS = ['agent', 'command', 'reminder'] as const
const KIND_KEYS = {
  agent: ['schedules.kind.agent', 'schedules.kind.agentHint'],
  command: ['schedules.kind.command', 'schedules.kind.commandHint'],
  reminder: ['schedules.kind.reminder', 'schedules.kind.reminderHint'],
} as const
const ON_RESULT = ['notify_failure', 'nothing', 'agent'] as const
const ON_RESULT_ICONS = { notify_failure: BellRing, nothing: BellOff, agent: Bot } as const
/**
 * Un comando avisa según lo que se hace con su resultado (H-21): el Engine
 * calla las vueltas que salen bien con «Avisarme si falla» y todas con
 * «Nada». Sus «Avisos» se guardan a juego para no decir dos cosas distintas;
 * solo «Pasárselo a Rinari» deja elegirlos, para lo que haga Rinari.
 */
const ON_RESULT_NOTIFY: Record<Exclude<typeof ON_RESULT[number], 'agent'>, ScheduleNotify> = { notify_failure: 'problems', nothing: 'none' }
const PERMISSION_LABEL = { 'read-only': 'perm.readOnly', workspace: 'perm.workspace', 'full-access': 'perm.fullAccess' } as const

/**
 * Crear o editar una tarea programada, o confirmar la que propuso Rinari.
 * Lo que se permite de antemano lo decide aquí el dueño: una propuesta
 * llega sin permisos.
 */
export default function ScheduleForm() {
  const { t } = useI18n()
  const open = useScheduleForm((state) => state.open)
  const close = useScheduleForm((state) => state.close)
  const data = useEngineData()
  const [draft, setDraft] = useState<ScheduledTaskInput | null>(null)
  const [grantInput, setGrantInput] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmFull, setConfirmFull] = useState(false)

  const can = useCapabilities(open?.engine)

  useEffect(() => {
    setDraft(open ? open.draft : null)
    setError('')
    setGrantInput('')
  }, [open])

  if (!open || !draft) return null
  const update = (patch: Partial<ScheduledTaskInput>) => setDraft((current) => (current ? { ...current, ...patch } : current))
  const spec = draft.schedule
  const setSpec = (next: ScheduleSpec) => update({ schedule: next })
  const grants = draft.grants ?? []
  const command = draft.command ?? emptyCommand()
  const setCommand = (patch: Partial<typeof command>) => update({ command: { ...command, ...patch } })
  // «Repetir aquí»: la conversación pone el modelo, el modo y los permisos.
  const here = draft.kind === 'agent' && runsHere(draft)
  const quiet = quietReminder(draft)
  const runsTurn = draft.kind === 'agent' || (draft.kind === 'command' && command.on_result === 'agent')

  const save = async () => {
    const problem = draftProblem(draft, t)
    if (problem) {
      setError(problem)
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ScheduledTaskInput = { ...draft, name: draft.name.trim(), prompt: draft.prompt.trim() }
      if (payload.kind === 'command') {
        payload.command = { ...command, command: command.command.trim(), cwd: command.cwd?.trim() || null }
        const onResult = command.on_result ?? 'notify_failure'
        if (onResult !== 'agent') payload.notify = ON_RESULT_NOTIFY[onResult]
      } else delete payload.command
      // Only a task that runs a turn has a previous result to be given.
      if (!runsTurn) delete payload.use_last_result
      if (payload.session_id && !here) payload.target = 'new_session'
      // Aquí no se ven el proyecto, el modelo, los permisos ni las skills: no
      // se manda lo que quedó de antes en el borrador.
      if (here) Object.assign(payload, { project_id: null, model: null, permission_profile: null, skills: [], grants: [] })
      if (open.taskId) await engineApi.scheduleUpdate(open.taskId, payload, open.engine)
      else await engineApi.scheduleCreate(payload, open.engine)
      toast.success(open.taskId ? t('schedules.saved') : t('schedules.created', { name: payload.name }))
      window.dispatchEvent(new Event(SCHEDULES_CHANGED_EVENT))
      close()
    } catch (err) {
      setError(commandMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const addGrant = () => {
    const capability = grantInput.trim()
    if (!capability || grants.some((grant) => grant.capability === capability && !grant.target)) return
    update({ grants: [...grants, { capability, target: null }] })
    setGrantInput('')
  }

  return (
    <Dialog open onOpenChange={(value) => { if (!value) close() }}>
      <DialogContent className="max-w-xl">
        <DialogTitle>{open.taskId ? t('schedules.form.editTitle') : open.proposed ? t('schedules.form.proposedTitle') : t('schedules.form.newTitle')}</DialogTitle>
        <DialogDescription>{open.proposed ? t('schedules.form.proposedHint') : t('schedules.form.hint')}</DialogDescription>
        <div className="mt-4 max-h-[65vh] space-y-4 overflow-y-auto pr-1">
          <label className="block">
            <span className={labelClass}>{t('schedules.form.name')}</span>
            <input value={draft.name} maxLength={80} onChange={(event) => update({ name: event.target.value })} className={inputClass} />
          </label>

          <div role="radiogroup" aria-label={t('schedules.form.kind')} className="grid grid-cols-3 gap-2">
            {KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={draft.kind === kind}
                onClick={() => update(kind === 'command' ? { kind, command: draft.command ?? emptyCommand() } : { kind })}
                className={`flex flex-col justify-start rounded-xl border px-3 py-2 text-left text-sm transition-colors ${draft.kind === kind ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)]'}`}
              >
                <span className="block font-medium">{t(KIND_KEYS[kind][0])}</span>
                <span className="block text-xs text-[var(--text-subtle)]">{t(KIND_KEYS[kind][1])}</span>
              </button>
            ))}
          </div>

          {draft.kind === 'command' && (
            <section className="space-y-3">
              <label className="block">
                <span className={labelClass}>{t('schedules.form.command')}</span>
                <textarea
                  value={command.command}
                  rows={3}
                  maxLength={4000}
                  spellCheck={false}
                  placeholder="npm run backup"
                  onChange={(event) => setCommand({ command: event.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block sm:col-span-3">
                  <span className={labelClass}>{t('schedules.form.cwd')}</span>
                  <input value={command.cwd ?? ''} placeholder={t('schedules.form.cwdPlaceholder')} onChange={(event) => setCommand({ cwd: event.target.value })} className={`${inputClass} font-mono`} />
                </label>
                <label className="block">
                  <span className={labelClass}>{t('schedules.form.shell')}</span>
                  <Select<NonNullable<typeof command.shell>>
                    label={t('schedules.form.shell')}
                    value={command.shell ?? 'default'}
                    onChange={(shell) => setCommand({ shell })}
                    options={[
                      { value: 'default', label: t('schedules.shell.default') },
                      { value: 'powershell', label: 'PowerShell' },
                      { value: 'cmd', label: 'cmd' },
                      { value: 'bash', label: 'bash' },
                    ]}
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>{t('schedules.form.timeout')}</span>
                  <input type="number" min={1} max={3600} value={command.timeout_s ?? 600} onChange={(event) => setCommand({ timeout_s: Number(event.target.value) })} className={inputClass} />
                </label>
              </div>
              {/* Lo que pasa con el resultado y cómo avisa, en un solo sitio (H-21). */}
              <div className="grid gap-1.5" data-testid="schedule-on-result">
                <span className="field-label mt-0">{t('schedules.form.onResult')}</span>
                <Select
                  value={command.on_result ?? 'notify_failure'}
                  label={t('schedules.form.onResult')}
                  options={ON_RESULT.map((value) => {
                    const Icon = ON_RESULT_ICONS[value]
                    return { value, label: t(`schedules.onResult.${value}`), detail: t(`schedules.onResult.${value}Hint`), icon: <Icon size={14} aria-hidden="true" /> }
                  })}
                  onChange={(on_result) => update({
                    command: { ...command, on_result },
                    ...(on_result === 'agent' ? {} : { notify: ON_RESULT_NOTIFY[on_result] }),
                  })}
                  testId="schedule-on-result-select"
                />
              </div>
            </section>
          )}

          {(draft.kind !== 'command' || command.on_result === 'agent') && (
            <label className="block">
              <span className={labelClass}>{t(draft.kind === 'reminder' ? 'schedules.form.reminderText' : draft.kind === 'command' ? 'schedules.form.agentPrompt' : 'schedules.form.prompt')}</span>
              <textarea value={draft.prompt} rows={4} maxLength={8000} onChange={(event) => update({ prompt: event.target.value })} className={inputClass} />
            </label>
          )}

          <ScheduleSpecField spec={spec} onChange={setSpec} />
          {can.schedule_times_v1 && <SchedulePreviewTimes spec={spec} engine={open.engine} />}

          {runsTurn && can.schedule_continuity_v1 && (
            <label className="flex items-start gap-3 text-sm text-[var(--text)]">
              <span className="min-w-0 flex-1">
                <span className="block">{t('schedules.form.lastResult')}</span>
                <span className="block text-xs text-[var(--text-subtle)]">{t('schedules.form.lastResultHint')}</span>
              </span>
              <Switch aria-label={t('schedules.form.lastResult')} checked={draft.use_last_result === true} onCheckedChange={(use_last_result) => update({ use_last_result })} />
            </label>
          )}

          {draft.kind !== 'command' ? (
            <NotifyField value={draft.notify ?? 'all'} onChange={(notify) => update({ notify })} />
          ) : command.on_result === 'agent' && (
            <NotifyField value={draft.notify ?? 'all'} onChange={(notify) => update({ notify })} label={t('schedules.notify.agentLabel')} />
          )}
          {quiet && <p className="field-hint" role="status">{t(quiet)}</p>}

          {draft.session_id && draft.kind === 'agent' && (
            <fieldset className="space-y-2" data-testid="schedule-target">
              <legend className={labelClass}>{t('schedules.form.where')}</legend>
              <div role="radiogroup" aria-label={t('schedules.form.where')} className="grid grid-cols-2 gap-2">
                {(['this_conversation', 'new_session'] as const).map((target) => {
                  const on = (draft.target ?? 'new_session') === target
                  return (
                    <button
                      key={target}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      data-testid={`schedule-target-${target}`}
                      onClick={() => update({ target })}
                      className={`flex flex-col justify-start rounded-xl border px-3 py-2 text-left text-sm transition-colors ${on ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)]'}`}
                    >
                      <span className="block font-medium">{t(`schedules.target.${target}`)}</span>
                      <span className="block text-xs text-[var(--text-subtle)]">{t(`schedules.target.${target}Hint`)}</span>
                    </button>
                  )
                })}
              </div>
            </fieldset>
          )}

          {(draft.kind === 'agent' || (draft.kind === 'command' && command.on_result === 'agent')) && !here && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block sm:col-span-3">
                  <span className={labelClass}>{t('schedules.form.project')}</span>
                  <Select
                    label={t('schedules.form.project')}
                    value={draft.project_id ?? ''}
                    onChange={(id) => update({ project_id: id || null })}
                    options={[{ value: '', label: t('schedules.form.noProject') }, ...data.projects.map((project) => ({ value: project.id, label: project.name }))]}
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>{t('schedules.form.mode')}</span>
                  <Select<NonNullable<ScheduledTaskInput['mode']>>
                    label={t('schedules.form.mode')}
                    value={draft.mode ?? 'build'}
                    onChange={(mode) => update({ mode })}
                    options={[
                      { value: 'plan', label: 'PLAN' },
                      { value: 'build', label: 'BUILD' },
                      { value: 'review', label: 'REVIEW' },
                    ]}
                  />
                </label>
                <label className="block sm:col-span-2 schedule-permission" data-mode={draft.permission_profile ?? 'project'}>
                  <span className={labelClass}>{t('schedules.form.permission')}</span>
                  <Select<NonNullable<ScheduledTaskInput['permission_profile']> | ''>
                    label={t('schedules.form.permission')}
                    value={draft.permission_profile ?? ''}
                    testId="schedule-permission"
                    onChange={(value) => {
                      if (value === 'full-access') setConfirmFull(true)
                      else update({ permission_profile: value || null })
                    }}
                    options={[
                      { value: '', label: t('schedules.form.permissionDefault', { mode: t(PERMISSION_LABEL[data.projects.find((project) => project.id === draft.project_id)?.permission_profile ?? 'workspace']) }) },
                      { value: 'read-only', label: t('perm.readOnly') },
                      { value: 'workspace', label: t('perm.workspace') },
                      { value: 'full-access', label: t('perm.fullAccess') },
                    ]}
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className={labelClass}>{t('schedules.form.model')}</span>
                  <Select
                    label={t('schedules.form.model')}
                    value={draft.model ?? ''}
                    onChange={(alias) => update({ model: alias || null })}
                    // La tarea guarda el alias: dos modelos con el mismo alias son una sola opción.
                    options={[{ value: '', label: t('schedules.form.defaultModel') }, ...[...new Set(data.models.filter((model) => model.saved !== false && (model.alias === draft.model || offersModel(model, 'chat'))).map((model) => model.alias))].map((alias) => ({
                      value: alias,
                      label: data.models.filter((model) => model.alias === alias).every(isUnlisted) ? `${alias} · ${t('models.unlisted.short')}` : alias,
                    }))]}
                  />
                </label>
              </div>

              <section className="space-y-2 rounded-xl border border-[var(--border)] p-3">
                <p className="text-sm font-medium text-[var(--text)]">{t('schedules.grants.title')}</p>
                <p className="text-xs text-[var(--text-subtle)]">{t('schedules.grants.hint')}</p>
                {grants.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {grants.map((grant) => (
                      <li key={`${grant.capability}:${grant.target ?? ''}`} className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                        {grant.target ? `${grant.capability}: ${grant.target}` : grant.capability}
                        <button type="button" aria-label={t('schedules.grants.remove', { name: grant.capability })} onClick={() => update({ grants: grants.filter((item) => item !== grant) })} className="text-[var(--text-subtle)] hover:text-[var(--text)]">
                          <X size={11} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex gap-2">
                  <input
                    value={grantInput}
                    aria-label={t('schedules.grants.add')}
                    placeholder="shell.exec"
                    onChange={(event) => setGrantInput(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addGrant() } }}
                    className={`${inputClass} font-mono`}
                  />
                  <button type="button" onClick={addGrant} className="rounded-lg border border-[var(--border)] px-3 text-xs text-[var(--text-muted)] hover:text-[var(--text)]">{t('schedules.grants.add')}</button>
                </div>
              </section>
            </>
          )}

          {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={close} className="rounded-lg px-3 py-2 text-sm text-[var(--text-muted)] hover:text-[var(--text)]">{t('common.cancel')}</button>
          <button type="button" disabled={saving} onClick={() => void save()} className="btn btn-primary">
            {open.taskId ? t('schedules.form.save') : t('schedules.form.create')}
          </button>
        </div>
        <FullAccessDialog
          open={confirmFull}
          onCancel={() => setConfirmFull(false)}
          onConfirm={() => {
            setConfirmFull(false)
            update({ permission_profile: 'full-access' })
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
