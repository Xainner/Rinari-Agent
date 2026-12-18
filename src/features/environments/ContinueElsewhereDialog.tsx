import { useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft, CircleAlert, Copy, Laptop, LoaderCircle, PackageCheck, Server } from 'lucide-react'
import { toast } from 'sonner'
import { create } from 'zustand'

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { Select, type SelectOption } from '../../components/ui/select'
import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { commandMessage, type SessionSummary } from '../../services/engine'
import { environmentLabel, useEnvironments } from '../../stores/environments'
import type { EnginesView } from '../../../electron/shared/contracts'
import { copyErrorText } from '../library/library'
import { continueIn, continueTargets, packageTooBig, planContinue, uploadLimitFor, type ContinuePlan } from './continueElsewhere'
import { copyProviderKey } from './providerKey'

interface ContinueElsewhereState {
  target: { sessionId: string; engine: string } | null
  open: (sessionId: string, engine: string) => void
  close: () => void
}

/** «Seguir en otro entorno…» (E6b): desde el menú de la conversación en la lista. */
export const useContinueElsewhere = create<ContinueElsewhereState>((set) => ({
  target: null,
  open: (sessionId, engine) => set({ target: { sessionId, engine } }),
  close: () => set({ target: null }),
}))

function size(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1000))} KB`
}

/**
 * Elegir dónde sigue, ver antes qué viaja y qué no (D21), y seguir. La
 * conversación nueva nace allí con esta como historial; esta se queda con
 * «siguió en …» y su objetivo en pausa.
 */
export default function ContinueElsewhereDialog({ onOpened }: { onOpened: (session: SessionSummary) => void }) {
  const { t } = useI18n()
  const target = useContinueElsewhere((state) => state.target)
  const close = useContinueElsewhere((state) => state.close)
  const environments = useEnvironments((state) => state.environments)
  const thisComputer = t('servers.thisComputer')
  const targets = useMemo(() => continueTargets(environments, target?.engine), [environments, target?.engine])
  const [destination, setDestination] = useState<string | null>(null)
  const [plan, setPlan] = useState<ContinuePlan | null>(null)
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pool, setPool] = useState<EnginesView | null>(null)
  const [copying, setCopying] = useState(false)

  useEffect(() => {
    if (!target) return
    setDestination(targets[0]?.engine ?? null)
    setPlan(null)
    setFailed(null)
    setBusy(false)
    // Los límites de subida de los servidores, para decir antes si el paquete no cabe.
    setPool(null)
    void Promise.resolve(platform().engines?.list())
      .then((view) => setPool(view ?? null))
      .catch(() => setPool(null))
    // Solo al abrir: la lista de destinos puede cambiar mientras está abierto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])

  useEffect(() => {
    if (!target || !destination) return
    let live = true
    setChecking(true)
    setFailed(null)
    planContinue(target.sessionId, destination, thisComputer)
      .then((next) => { if (live) setPlan(next) })
      .catch((error) => { if (live) { setPlan(null); setFailed(commandMessage(error)) } })
      .finally(() => { if (live) setChecking(false) })
    return () => { live = false }
  }, [target, destination])

  const where = environmentLabel(environments.find((item) => item.engine === destination), thisComputer)
  const options: SelectOption[] = targets.map((item) => ({
    value: item.engine,
    label: environmentLabel(item, thisComputer),
    icon: item.kind === 'local' ? <Laptop size={13} aria-hidden="true" /> : <Server size={13} aria-hidden="true" />,
  }))
  const check = plan?.check
  const there = plan?.there
  const limit =
    check && target && destination
      ? packageTooBig(check.package_bytes, [uploadLimitFor(pool, target.engine), uploadLimitFor(pool, destination)])
      : null
  const stopped = check
    ? check.turn_running
      ? t('continue.turnRunning')
      : check.blocked
        ? t('continue.blocked')
        : limit !== null
          ? t('continue.tooBig', { size: size(check.package_bytes ?? 0), limit: size(limit) })
          : null
    : null

  // Su modelo sigue allí pero sin clave: se copia sellada antes de seguir (E7c).
  const key = plan?.key ?? null
  const copyKey = async () => {
    if (!key) return
    setCopying(true)
    try {
      await copyProviderKey(key)
      toast.success(t('library.connect.copied', { name: key.name, where: key.where }))
      setPlan((current) => (current ? { ...current, key: null } : current))
    } catch (error) {
      toast.error(copyErrorText(t, error))
    } finally {
      setCopying(false)
    }
  }

  const run = async () => {
    if (!target || !destination || !plan || stopped) return
    setBusy(true)
    try {
      const made = await continueIn(target.sessionId, destination, thisComputer)
      toast.success(t('continue.done', { where }))
      close()
      onOpened(made)
    } catch (error) {
      toast.error(commandMessage(error))
      setBusy(false)
    }
  }

  const stays = check
    ? [
        check.stays.grants ? t('continue.staysGrants', { count: check.stays.grants }) : null,
        check.stays.children ? t('continue.staysChildren', { count: check.stays.children }) : null,
        check.stays.schedules ? t('continue.staysSchedules', { count: check.stays.schedules }) : null,
      ].filter((item): item is string => item !== null)
    : []

  return (
    <Dialog open={target !== null} onOpenChange={(next) => { if (!next && !busy) close() }}>
      <DialogContent className="continue-elsewhere max-w-md" data-testid="continue-elsewhere">
        <div className="review-export-head">
          <span className="review-export-icon" aria-hidden="true"><ArrowRightLeft size={18} /></span>
          <div className="min-w-0">
            <DialogTitle>{t('continue.title')}</DialogTitle>
            <DialogDescription className="review-export-scope">{t('continue.scope')}</DialogDescription>
          </div>
        </div>
        {targets.length === 0 ? (
          <p className="continue-elsewhere-note" data-tone="warning">
            <CircleAlert size={14} aria-hidden="true" /><span>{t('continue.noTarget')}</span>
          </p>
        ) : (
          <>
            <div className="continue-elsewhere-where">
              <span className="field-label">{t('continue.where')}</span>
              <Select value={destination} options={options} onChange={setDestination} label={t('continue.where')} disabled={busy} testId="continue-target" />
            </div>
            {checking && !check && (
              <p className="continue-elsewhere-loading"><LoaderCircle size={14} className="motion-safe:animate-spin" aria-hidden="true" />{t('continue.checking')}</p>
            )}
            {failed && (
              <p className="continue-elsewhere-note" data-tone="danger"><CircleAlert size={14} aria-hidden="true" /><span>{failed}</span></p>
            )}
            {check && there && (
              <div className="continue-elsewhere-plan" data-testid="continue-plan">
                <div className="review-export-option" data-on>
                  <PackageCheck size={15} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="adv-row-title">{t('continue.travels')}</p>
                    <p className="adv-row-hint" data-testid="continue-travels">
                      {[
                        t(check.travels.messages === 1 ? 'continue.messagesOne' : 'continue.messages', { count: check.travels.messages }),
                        check.travels.files ? t(check.travels.files === 1 ? 'continue.filesOne' : 'continue.files', { count: check.travels.files, size: size(check.travels.bytes) }) : null,
                        check.travels.compacted ? t('continue.summary') : null,
                        check.travels.checklist ? t('continue.checklist') : null,
                        t('continue.modeAndAccess'),
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
                {stays.length > 0 && (
                  <p className="continue-elsewhere-note" data-testid="continue-stays">
                    <span>{t('continue.stays', { list: stays.join(', ') })}</span>
                  </p>
                )}
                {check.goal && (
                  <p className="continue-elsewhere-note" data-tone="warning" data-testid="continue-goal">
                    <span>{t('continue.goal', { goal: check.goal.objective })}</span>
                  </p>
                )}
                {check.project && (
                  <p className="continue-elsewhere-note" data-tone={there.project?.found && there.project.same_commit ? undefined : 'warning'} data-testid="continue-project">
                    <span>
                      {!there.project?.found
                        ? t('continue.projectMissing', { project: check.project.name })
                        : there.project.same_commit
                          ? t('continue.projectThere', { project: check.project.name })
                          : t('continue.projectOtherCommit', { project: check.project.name, commit: (there.project.commit ?? '').slice(0, 7) || '?' })}
                    </span>
                  </p>
                )}
                {check.project?.dirty && (
                  <p className="continue-elsewhere-note" data-tone="warning" data-testid="continue-dirty">
                    <span>{t('continue.projectDirty')}</span>
                  </p>
                )}
                <p className="continue-elsewhere-note" data-tone={there.model.kept ? undefined : 'warning'} data-testid="continue-model">
                  <span>
                    {there.model.kept
                      ? t('continue.modelKept', { model: check.model?.model ?? '' })
                      : !there.model.model
                        ? t('continue.modelNone')
                        : there.model.model === check.model?.model
                          ? t('continue.modelSameName', { model: there.model.model })
                          : t('continue.modelOther', { model: check.model?.model ?? t('continue.itsModel'), other: there.model.model })}
                  </span>
                </p>
                {key && (
                  <div className="continue-elsewhere-note" data-tone="warning" data-testid="continue-key">
                    <CircleAlert size={14} aria-hidden="true" />
                    <span>{t(key.sources[0] ? 'continue.keyMissing' : 'continue.keyType', { provider: key.name, where: key.where })}</span>
                    {key.sources[0] && (
                      <button type="button" className="btn btn-secondary btn-sm" disabled={copying} data-testid="continue-copy-key" onClick={() => void copyKey()}>
                        {copying ? <LoaderCircle size={13} className="r-spin" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                        {t('library.connect.copy', { where: key.sources[0].where })}
                      </button>
                    )}
                  </div>
                )}
                {stopped && (
                  <p className="continue-elsewhere-note" data-tone="danger" data-testid="continue-stopped">
                    <CircleAlert size={14} aria-hidden="true" /><span>{stopped}</span>
                  </p>
                )}
              </div>
            )}
          </>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={close} disabled={busy}>{t('common.cancel')}</button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || checking || !plan || stopped !== null || targets.length === 0}
            onClick={() => void run()}
            data-testid="continue-go"
          >
            {busy && <LoaderCircle size={13} className="motion-safe:animate-spin" aria-hidden="true" />}
            {busy ? t('continue.going') : t('continue.go', { where })}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
