import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info, KeyRound, Laptop, Monitor, Server } from 'lucide-react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import type { EngineStatus } from '../../platform/engineStatus'
import { commandMessage } from '../../services/engine'
import { useConfirm } from '../../components/ui/useConfirm'
import { ProgressBar } from '../../components/ui/progress-bar'
import { Section, inputClass, labelClass } from '../../components/settings/parts'
import type { EnginesView, RemoteEngine } from '../../../electron/shared/contracts'
import { useEnvironments, useRemoteName } from '../../stores/environments'
import OutsideSettings from './OutsideSettings'
import PresenceHome from '../presence/PresenceHome'
import { PresenceRecover } from '../presence/PresenceCopyKeeper'
import PresenceDirect from '../presence/PresenceDirect'

const LOCAL = 'local'

/**
 * Ajustes → Entornos (plan «Entornos», E2). La app trabaja a la vez con
 * Rinari en este equipo y en cada servidor con Rinari Gateway, emparejado con
 * el código de su panel. Cada uno muestra su conexión; «Usar para nuevas»
 * solo elige dónde nace una conversación nueva (nadie se desconecta). Lo que
 * se muestra es lo que el host confirma.
 */
export default function ServerSettings() {
  const { t } = useI18n()
  const nameOf = useRemoteName()
  const [view, setView] = useState<EnginesView | null>(null)
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [server, setServer] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [paired, setPaired] = useState<RemoteEngine | null>(null)
  const { ask, dialog } = useConfirm()

  const refresh = useCallback(async () => {
    const [engines, engine] = await Promise.all([platform().engines.list(), platform().engine.status()])
    setView(engines)
    setStatus(engine)
    setLoadError(null)
    useEnvironments.getState().applyView(engines)
  }, [])

  const load = useCallback(() => {
    void refresh().catch((err) => setLoadError(commandMessage(err)))
  }, [refresh])

  useEffect(() => {
    load()
    // El estado de la conexión cambia solo (conectando, reconectando): cada
    // aviso de un entorno se pinta al momento y el repaso es el respaldo.
    const timer = setInterval(load, 3000)
    let alive = true
    let stop: (() => void) | null = null
    void platform()
      .events.onEnvironmentStatus((next) => {
        const engine = next.engine ?? LOCAL
        if (engine === LOCAL) setStatus(next)
        setView((current) => current && {
          ...current,
          statuses: [...(current.statuses ?? []).filter((item) => (item.engine ?? LOCAL) !== engine), next as NonNullable<EnginesView['statuses']>[number]],
        })
      })
      .then((unsubscribe) => {
        if (alive) stop = unsubscribe
        else unsubscribe()
      })
      .catch(() => undefined)
    return () => {
      alive = false
      clearInterval(timer)
      stop?.()
    }
  }, [load])

  async function use(id: string) {
    setBusy(id)
    try {
      setView(await platform().engines.use(id))
      setPaired(null)
      await refresh()
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(null)
    }
  }

  async function forget(remote: RemoteEngine) {
    const confirmed = await ask({
      title: t('servers.forgetTitle', { name: nameOf(remote.id, remote.name) }),
      body: t('servers.forgetBody'),
      confirmLabel: t('servers.forget'),
      cancelLabel: t('common.cancel'),
    })
    if (!confirmed) return
    setBusy(remote.id)
    try {
      setView(await platform().engines.forget(remote.id))
      if (paired?.id === remote.id) setPaired(null)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(null)
    }
  }

  async function pair() {
    setBusy('pair')
    setError(null)
    try {
      const remote = await platform().engines.pair(
        link.trim() ? { link: link.trim() } : { server: server.trim(), code: code.trim() },
      )
      setPaired(remote)
      setLink('')
      setCode('')
      await refresh()
    } catch (err) {
      setError(commandMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const header = (
    <div>
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[var(--text)]">
        <Server size={17} aria-hidden="true" /> {t('settings.nav.servers')}
      </h2>
      <p className="mt-1 text-sm text-[var(--text-muted)]">{t('servers.desc')}</p>
    </div>
  )

  if (!view) {
    return (
      <section className="space-y-6" data-testid="server-settings">
        {header}
        <Section title={t('servers.title')}>
          {loadError ? (
            <div className="server-notice" data-tone="danger" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span className="min-w-0 flex-1">{t('servers.loadFailed', { reason: loadError })}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={load}>
                {t('servers.retry')}
              </button>
            </div>
          ) : (
            <ProgressBar label={t('servers.loading')} />
          )}
        </Section>
      </section>
    )
  }

  const statusOf = (id: string) => view.statuses?.find((item) => (item.engine ?? LOCAL) === id) ?? (id === LOCAL ? status : null)
  const localStatus = statusOf(LOCAL)
  const canPair = Boolean(link.trim() || (server.trim() && code.trim()))

  return (
    <section className="space-y-6" data-testid="server-settings">
      {header}

      <Section title={t('servers.title')}>
        <ul className="server-list" aria-label={t('servers.listLabel')}>
          <EngineRow
            icon={<Laptop size={16} aria-hidden="true" />}
            name={t('servers.thisComputer')}
            detail={t('servers.thisComputerDesc')}
            plainDetail
            active={view.active === LOCAL}
            busy={busy === LOCAL}
            disabled={busy !== null}
            status={localStatus ? connectionText(localStatus, t) : null}
            onUse={() => void use(LOCAL)}
          />
          {view.remotes.map((remote) => (
            <EngineRow
              key={remote.id}
              icon={<Server size={16} aria-hidden="true" />}
              name={nameOf(remote.id, remote.name)}
              detail={remote.server}
              active={view.active === remote.id}
              busy={busy === remote.id}
              disabled={busy !== null}
              status={(() => {
                const remoteStatus = statusOf(remote.id)
                return remoteStatus ? connectionText(remoteStatus, t) : null
              })()}
              onUse={() => void use(remote.id)}
              onForget={() => void forget(remote)}
            />
          ))}
          {(view.pcs ?? []).map((pc) => {
            const via = view.remotes.find((remote) => remote.id === pc.remote)
            const pcStatus = statusOf(pc.id)
            return (
              <EngineRow
                key={pc.id}
                icon={<Monitor size={16} aria-hidden="true" />}
                name={pc.name}
                detail={t('servers.pcVia', { name: via ? nameOf(via.id, via.name) : pc.remote })}
                plainDetail
                active={view.active === pc.id}
                busy={busy === pc.id}
                disabled={busy !== null || pc.state !== 'online'}
                status={pc.state !== 'online' ? { text: t('servers.state.offline'), tone: 'bad' } : pcStatus ? connectionText(pcStatus, t) : null}
                onUse={() => void use(pc.id)}
              />
            )
          })}
          {view.remotes.length === 0 && (
            <li className="server-empty" data-testid="server-empty">
              <Server size={15} aria-hidden="true" />
              <span>{t('servers.noRemotes')}</span>
            </li>
          )}
        </ul>
        {view.remotes.length > 0 && (
          <p className="server-hint">
            <Info size={13} aria-hidden="true" />
            <span>{t('servers.remoteLimits')}</span>
          </p>
        )}
        <PresenceRecover />
        <PresenceHome />
        <PresenceDirect />
      </Section>

      <OutsideSettings remotes={view.remotes} />

      <Section title={t('servers.pairTitle')} desc={t('servers.pairDesc')}>
        <div>
          <label className={labelClass} htmlFor="server-link">
            {t('servers.link')}
          </label>
          <input
            id="server-link"
            className={inputClass}
            value={link}
            placeholder="rinari://pair?url=…&code=…"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setLink(event.target.value)}
          />
        </div>
        <p className="server-or" role="separator" aria-orientation="horizontal">
          <span>{t('servers.orManual')}</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <div>
            <label className={labelClass} htmlFor="server-address">
              {t('servers.address')}
            </label>
            <input
              id="server-address"
              className={inputClass}
              value={server}
              placeholder="https://rinari.example.com"
              spellCheck={false}
              autoComplete="off"
              disabled={Boolean(link.trim())}
              onChange={(event) => setServer(event.target.value)}
            />
          </div>
          <div>
            <label className={labelClass} htmlFor="server-code">
              {t('servers.code')}
            </label>
            <input
              id="server-code"
              className={`${inputClass} font-mono uppercase`}
              value={code}
              spellCheck={false}
              autoComplete="off"
              maxLength={64}
              disabled={Boolean(link.trim())}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="server-notice" data-tone="danger">
            <AlertCircle size={15} aria-hidden="true" />
            <span className="min-w-0 flex-1">{error}</span>
          </p>
        )}
        {paired && (
          <div role="status" className="server-notice" data-tone="success">
            <CheckCircle2 size={15} aria-hidden="true" />
            <span className="min-w-0 flex-1">{t('servers.paired', { name: paired.name })}</span>
            {view.active !== paired.id && (
              <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => void use(paired.id)}>
                {t('servers.useNow')}
              </button>
            )}
          </div>
        )}
        <div className="server-pair-footer">
          <p className="server-hint">
            <KeyRound size={13} aria-hidden="true" />
            <span>{t('servers.revokeHint')}</span>
          </p>
          <button type="button" className="btn btn-primary" disabled={!canPair || busy !== null} onClick={() => void pair()}>
            {busy === 'pair' ? t('servers.pairing') : t('servers.pair')}
          </button>
        </div>
      </Section>
      {dialog}
    </section>
  )
}

function connectionText(status: EngineStatus, t: ReturnType<typeof useI18n>['t']): { text: string; tone: 'ok' | 'wait' | 'bad' } {
  if (status.state === 'ready') return { text: t('servers.state.ready'), tone: 'ok' }
  if (status.state === 'failed') {
    if (status.detail?.startsWith('REMOTE_UNPAIRED')) return { text: t('servers.state.unpaired'), tone: 'bad' }
    if (status.detail?.startsWith('ENVIRONMENT_OFFLINE')) return { text: t('servers.state.offline'), tone: 'bad' }
    return { text: t('servers.state.failed'), tone: 'bad' }
  }
  if (status.state === 'degraded') return { text: t('servers.state.reconnecting'), tone: 'wait' }
  return { text: t('servers.state.connecting'), tone: 'wait' }
}

function EngineRow({
  icon,
  name,
  detail,
  active,
  busy,
  disabled,
  status,
  plainDetail = false,
  onUse,
  onForget,
}: {
  icon: ReactNode
  name: string
  detail: string
  active: boolean
  busy: boolean
  disabled: boolean
  status?: { text: string; tone: 'ok' | 'wait' | 'bad' } | null
  /** Una descripción, no una dirección: sin monoespaciada. */
  plainDetail?: boolean
  onUse: () => void
  onForget?: () => void
}) {
  const { t } = useI18n()
  const tone = status?.tone === 'ok' ? 'success' : status?.tone === 'bad' ? 'danger' : 'warning'
  return (
    <li className="server-row" data-active={active || undefined}>
      <span className="server-row-icon">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="server-row-name truncate">{name}</p>
        <p className={`server-row-detail truncate${plainDetail ? '' : ' font-mono'}`}>{detail}</p>
      </div>
      <div className="server-row-end">
        {status && (
          <span className="r-chip" data-tone={tone} role="status">
            {status.text}
          </span>
        )}
        {active && <span className="r-chip" data-tone="accent">{t('servers.inUse')}</span>}
        {!active && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={onUse}>
            {busy ? t('servers.switching') : t('servers.use')}
          </button>
        )}
        {onForget && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={onForget}>
            {t('servers.forget')}
          </button>
        )}
      </div>
    </li>
  )
}
