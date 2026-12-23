import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowLeft, ExternalLink, Folder, LoaderCircle, RotateCcw, ShieldCheck, ShieldAlert } from 'lucide-react'
import {
  commandMessage,
  engineApi,
  type McpCatalog,
  type McpDecision,
  type McpHintKey,
  type McpTest,
  type McpToolPermission,
  type McpToolPermissions,
} from '../../services/engine'
import { useI18n, type I18nKey } from '../../i18n'
import { ProgressBar } from '../../components/ui/progress-bar'
import { Select } from '../../components/ui/select'
import { SearchField } from '../../components/ui/SearchField'
import { platform } from '../../platform'
import { isOAuth, isRemote, isUnbound, type ConnectorCapabilities } from './connectorModel'
import { ConnectorLogo } from './ConnectorLogo'
import { TestResult } from './McpServerDialog'
import { SegChoice } from './SegChoice'
import { SegTabPanel, SegTabs } from './SegTabs'
import { connectorsOf, useConnectorEvents, type ConnectorLogEntry } from './connectorStore'
import { AccountLine, KindChip, PrimaryButton, serverSummary, StateChip, StateHint, type ConnectorActions } from './ConnectorParts'
import type { ConnectorItem } from './useConnectors'

type Tab = 'tools' | 'connection' | 'activity'

/**
 * El detalle de un conector, como página dentro de Ajustes (en un diálogo
 * las herramientas quedaban apretadas en una caja con su propio scroll): sus
 * herramientas con Permitir / Preguntar / Bloquear (C5) y las anotaciones que
 * el dueño puede corregir; la conexión, la cuenta y el ámbito; y lo que esta
 * ventana vio pasar. «Conectores» o Esc vuelven a la lista.
 */
export function ConnectorDetail({ item, caps, actions, testing = null, result, onClose }: {
  item: ConnectorItem | null
  caps: ConnectorCapabilities
  actions: ConnectorActions
  /** El servidor que se está probando (uno a la vez en toda la pantalla). */
  testing?: string | null
  /** El último «Probar» de este conector. */
  result?: McpTest
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const tabs: Tab[] = caps.tools ? ['tools', 'connection', 'activity'] : ['connection', 'activity']
  const [tab, setTab] = useState<Tab>(tabs[0])
  const name = item?.server.name ?? null
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { setTab(tabs[0]) }, [name])
  // Al entrar, el foco va al título: el lector de pantalla anuncia dónde está.
  useEffect(() => { if (name) heading.current?.focus({ preventScroll: true }) }, [name])
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!name) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // Un menú, un desplegable o un diálogo abierto se cierra primero con su propio Esc.
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
      close.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [name])
  if (!item) return null
  const remote = isRemote(item.server)
  const summary = serverSummary(item.server)
  const description = item.entry ? item.entry.description[lang] ?? item.entry.description.es : t(summary.key, { value: summary.value })

  return (
    <section className="connector-page" data-testid="connector-detail" data-connector={name ?? undefined} aria-labelledby="connector-page-title" aria-describedby="connector-page-about">
      <p id="connector-page-about" className="sr-only">{t('connectors.detail.description', { name: item.name })}</p>
      <button type="button" className="btn btn-quiet btn-sm connector-page-back" onClick={onClose}>
        <ArrowLeft size={14} aria-hidden="true" /> {t('connectors.title')}
      </button>
      <header className="connector-page-head">
        <ConnectorLogo name={item.entry?.name ?? item.server.name} logo={item.entry?.logo} tone={item.entry?.category ?? (remote ? 'remote' : 'local')} size={48} />
        <div className="min-w-0 flex-1">
          <h2 id="connector-page-title" ref={heading} tabIndex={-1} className="connector-page-title">{item.name}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StateChip item={item} />
            <KindChip remote={remote} />
            {item.server.scope === 'project' && <span className="connector-kind">{t('connectors.chip.project')}</span>}
          </div>
          {description && <p className="connector-page-desc">{description}</p>}
        </div>
        <div className="connector-page-action">
          <PrimaryButton item={item} caps={caps} actions={actions} size="md" />
        </div>
      </header>
      <StateHint item={item} caps={caps} />
      <SegTabs<Tab>
        value={tab}
        label={t('connectors.detail.tabs')}
        idPrefix="connector"
        options={tabs.map((value) => ({ value, label: t(`connectors.detail.tab.${value}` as I18nKey) }))}
        onChange={setTab}
      />
      <SegTabPanel idPrefix="connector" value={tab}>
        {tab === 'tools' && <ToolsPanel item={item} actions={actions} />}
        {tab === 'connection' && <ConnectionPanel item={item} caps={caps} actions={actions} testing={testing} result={result} />}
        {tab === 'activity' && <ActivityPanel item={item} />}
      </SegTabPanel>
    </section>
  )
}

const DECISIONS: readonly McpDecision[] = ['allow', 'ask', 'deny']
const HINTS: readonly McpHintKey[] = ['readOnlyHint', 'destructiveHint', 'openWorldHint']
type HintChoice = 'server' | 'yes' | 'no'

function ToolsPanel({ item, actions }: { item: ConnectorItem; actions: ConnectorActions }) {
  const { t } = useI18n()
  const { engine, server } = item
  const scope = server.scope === 'project' ? 'project' : undefined
  const [data, setData] = useState<McpToolPermissions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  const tick = useConnectorEvents((state) => connectorsOf(state, engine).tick)
  // Cada lectura lleva su número y un cambio guardado sube el contador: una lectura
  // que empezó antes y vuelve después no deshace lo que el dueño acaba de elegir.
  const version = useRef(0)

  useEffect(() => {
    const id = ++version.current
    engineApi.mcpToolsList(server.name, scope, engine).then((result) => { if (id === version.current) { setData(result.server); setError(null) } }).catch((err) => { if (id === version.current) setError(commandMessage(err)) })
  }, [server.name, scope, tick])

  async function save(key: string, change: () => Promise<{ server: McpToolPermissions }>) {
    setSaving(key)
    try {
      const result = await change()
      version.current += 1
      setData(result.server)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setSaving(null)
    }
  }

  const tools = useMemo(() => {
    const all = data?.tools ?? []
    const q = query.trim().toLowerCase()
    return q ? all.filter((tool) => `${tool.name} ${tool.title ?? ''} ${tool.description}`.toLowerCase().includes(q)) : all
  }, [data, query])

  if (error) return <p role="alert" className="text-[13px] text-[var(--danger)]">{error}</p>
  if (!data) return <ProgressBar label={t('connectors.tools.loading')} />

  const decisionOptions = DECISIONS.map((value) => ({ value, label: t(`connectors.decision.${value}` as I18nKey) }))
  return (
    <div className="space-y-3" data-testid="connector-tools">
      <CatalogNotes catalog={data.catalog ?? server.connection?.catalog} />
      <div className="connector-default">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-[var(--text)]" id="connector-default-label">{t('connectors.tools.default')}</p>
          <p className="text-[12px] text-[var(--text-muted)]">{t('connectors.tools.defaultHint')}</p>
        </div>
        <SegChoice
          value={data.default ?? 'mode'}
          labelledBy="connector-default-label"
          disabled={saving !== null}
          testId="connector-default"
          options={[{ value: 'mode', label: t('connectors.decision.mode') }, ...decisionOptions]}
          onChange={(value) => void save('default', () => engineApi.mcpToolsSetDefault({ name: server.name, decision: value === 'mode' ? null : value, scope }, engine))}
        />
      </div>

      {data.tools.length === 0 ? (
        <div className="text-[13px] text-[var(--text-muted)]">
          <p>{t(server.enabled ? 'connectors.tools.empty' : 'connectors.tools.emptyDisabled')}</p>
          {server.enabled && !item.shadowed && !isUnbound(server) && <button type="button" className="btn btn-secondary btn-sm mt-2" onClick={() => actions.reconnect(item)}><RotateCcw size={13} /> {t('connectors.action.reconnect')}</button>}
        </div>
      ) : (
        <>
          {data.tools.length > 6 && <SearchField label={t('connectors.tools.search')} value={query} onChange={(event) => setQuery(event.target.value)} onClear={() => setQuery('')} />}
          <ul className="connector-tools" aria-label={t('connectors.tools.list')}>
            {tools.map((tool) => (
              <ToolRow key={tool.name} tool={tool} busy={saving === tool.name} options={decisionOptions}
                onDecision={(decision) => void save(tool.name, () => engineApi.mcpToolsSet({ name: server.name, tool: tool.name, decision, scope }, engine))}
                onHint={(hint, choice) => void save(tool.name, () => engineApi.mcpToolsSet({ name: server.name, tool: tool.name, annotations: { [hint]: choice === 'server' ? null : choice === 'yes' }, scope }, engine))}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

/** What the last reading of the tools left short: said here, where the list is. */
function CatalogNotes({ catalog }: { catalog?: McpCatalog | null }) {
  const { t } = useI18n()
  if (!catalog || (!catalog.partial && !catalog.refresh_error && !catalog.left_out?.length)) return null
  return (
    <div className="connector-hint" data-tone="warning" data-testid="connector-catalog">
      {catalog.refresh_error && <p title={catalog.refresh_error.message}>{t('connectors.tools.refreshFailed')}</p>}
      {catalog.partial && <p>{t('connectors.tools.partial')}</p>}
      {catalog.left_out?.map((row) => (
        <p key={row.reason}>{t(`connectors.tools.leftOut.${row.reason}.${row.count === 1 ? 'one' : 'many'}` as I18nKey, { n: row.count, names: row.names.join(', ') })}</p>
      ))}
    </div>
  )
}

function decisionSourceText(t: (key: I18nKey, vars?: Record<string, string | number>) => string, tool: McpToolPermission): string {
  if (tool.decision_source === 'tool') return t('connectors.tools.sourceTool')
  if (tool.decision_source === 'server' && tool.decision) return t('connectors.tools.sourceServer', { decision: t(`connectors.decision.${tool.decision}` as I18nKey) })
  return t('connectors.tools.sourceMode')
}

function ToolRow({ tool, busy, options, onDecision, onHint }: {
  tool: McpToolPermission
  busy: boolean
  options: Array<{ value: McpDecision; label: string }>
  onDecision: (decision: McpDecision | null) => void
  onHint: (hint: McpHintKey, choice: HintChoice) => void
}) {
  const { t } = useI18n()
  const kindTone = tool.kind === 'destructive' ? 'danger' : tool.kind === 'write' ? 'accent' : undefined
  const labelId = `tool-${tool.name}`
  return (
    <li className="connector-tool" data-tool={tool.name} data-listed={tool.listed || undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <span id={labelId} className="text-[13px] font-semibold text-[var(--text)]">{tool.title || tool.name}</span>
        {tool.title && <span className="font-mono text-[11px] text-[var(--text-subtle)]">{tool.name}</span>}
        <span className="r-chip" data-tone={kindTone}>{t(`connectors.kind.${tool.kind}` as I18nKey)}</span>
        {tool.sends_out && <span className="r-chip" data-tone="warning">{t('connectors.tools.sendsOut')}</span>}
        {!tool.listed && <span className="r-chip">{t('connectors.tools.unlisted')}</span>}
      </div>
      {tool.description && <p className="connector-tool-desc" title={tool.description}>{tool.description}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <SegChoice
          small
          value={tool.setting ?? 'default'}
          labelledBy={labelId}
          disabled={busy}
          options={[{ value: 'default', label: t('connectors.decision.default') }, ...options]}
          onChange={(value) => onDecision(value === 'default' ? null : value)}
        />
        <span className="text-[11.5px] text-[var(--text-subtle)]">{decisionSourceText(t, tool)}</span>
      </div>
      <details className="connector-hints">
        <summary>{t('connectors.hints.title')}</summary>
        <p className="field-hint mt-1">{t('connectors.hints.intro')}</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {HINTS.map((hint) => {
            const server = tool.annotations.server?.[hint]
            const owner = tool.annotations.owner?.[hint]
            const choice: HintChoice = owner === true ? 'yes' : owner === false ? 'no' : 'server'
            const serverSays = server === true ? t('connectors.hints.yes') : server === false ? t('connectors.hints.no') : t('connectors.hints.unsaid')
            return (
              <div key={hint}>
                <span className="field-label mt-0" id={`${labelId}-${hint}`}>{t(`connectors.hints.${hint}` as I18nKey)}</span>
                <Select<HintChoice>
                  value={choice}
                  label={`${t(`connectors.hints.${hint}` as I18nKey)} · ${tool.title || tool.name}`}
                  disabled={busy}
                  options={[
                    { value: 'server', label: t('connectors.hints.fromServer', { value: serverSays }) },
                    { value: 'yes', label: t('connectors.hints.yes') },
                    { value: 'no', label: t('connectors.hints.no') },
                  ]}
                  onChange={(value) => onHint(hint, value)}
                />
              </div>
            )
          })}
        </div>
      </details>
    </li>
  )
}

function ConnectionPanel({ item, caps, actions, testing, result }: { item: ConnectorItem; caps: ConnectorCapabilities; actions: ConnectorActions; testing: string | null; result?: McpTest }) {
  const { t, lang } = useI18n()
  const { server, entry, auth, shadowed } = item
  const unbound = isUnbound(server)
  const remote = isRemote(server)
  const [trust, setTrust] = useState<boolean | null>(null)
  const root = server.scope === 'project' ? server.project_root ?? null : null

  useEffect(() => {
    setTrust(null)
    if (!root) return
    let alive = true
    engineApi.projectIntelligence(root).then((intel) => { if (alive) setTrust(intel.instructions.trusted) }).catch(() => { if (alive) setTrust(null) })
    return () => { alive = false }
  }, [root])

  const connection = server.connection
  return (
    <div className="space-y-4" data-testid="connector-connection">
      <dl className="connector-facts">
        <dt>{t('connectors.detail.where')}</dt>
        <dd className="font-mono break-all">{remote ? server.url : server.command}</dd>
        <dt>{t('connectors.detail.scope')}</dt>
        <dd data-testid="connector-scope">
          {server.scope !== 'project' ? t('connectors.scope.global') : (
            <div className="space-y-1">
              <p>{t('connectors.scope.project')}</p>
              {root ? (
                <>
                  <p className="flex items-center gap-1.5 font-mono text-[12px] break-all"><Folder size={12} aria-hidden="true" />{root}</p>
                  {trust === true && <p className="flex items-center gap-1.5 text-[var(--success)]" data-trust="trusted"><ShieldCheck size={13} aria-hidden="true" />{t('connectors.scope.trusted')}</p>}
                  {trust === false && <p className="flex items-center gap-1.5 text-[var(--warning)]" data-trust="untrusted"><ShieldAlert size={13} aria-hidden="true" />{t('connectors.scope.untrusted')}</p>}
                </>
              ) : <p className="text-[var(--text-muted)]">{t('connectors.scope.anyTrusted')}</p>}
            </div>
          )}
        </dd>
        {caps.background && connection && !unbound && (
          <>
            <dt>{t('connectors.detail.attempts')}</dt>
            <dd>{t('connectors.detail.attemptsValue', { n: connection.attempts })}{connection.changed_at ? ` · ${formatTime(connection.changed_at, lang)}` : ''}</dd>
          </>
        )}
      </dl>
      {connection?.message && item.state === 'error' && (
        <details className="text-[11.5px] text-[var(--text-subtle)]"><summary className="cursor-pointer">{t('mcp.result.details')}</summary><p className="mt-1 break-words font-mono">{connection.message}</p></details>
      )}

      {remote && (
        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-[var(--text)]">{t('connectors.detail.account')}</p>
          <AccountLine item={item} />
          {isOAuth(server) && auth && (
            <p className="text-[12px] text-[var(--text-muted)]">
              {[auth.client && t(`connectors.client.${auth.client}` as I18nKey), auth.expires_at && t('connectors.account.expires', { at: formatTime(auth.expires_at, lang) }), auth.scopes.length > 0 && t('connectors.account.scopes', { scopes: auth.scopes.join(' ') })].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {!shadowed && !unbound && <button type="button" className="btn btn-secondary btn-sm" disabled={testing !== null} aria-busy={testing === item.key || undefined} onClick={() => actions.test(item)} data-testid="connector-detail-test">
          {testing === item.key && <LoaderCircle size={13} className="r-spin" />} {t('mcp.test')}
        </button>}
        {!unbound && caps.remote && <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.edit(item)}>{t('mcp.edit')}</button>}
        {caps.oauth && isOAuth(server) && auth && (auth.signed_in || auth.reauth_required) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.signOut(item)}>{t('connectors.signOut')}</button>}
        {!unbound && <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.toggle(item)}>{server.enabled ? t('connectors.action.disable') : t('connectors.action.enable')}</button>}
        {entry?.docs_url && <button type="button" className="btn btn-quiet btn-sm" onClick={() => void platform().opener.openUrl(entry.docs_url).catch(() => undefined)}><ExternalLink size={13} /> {t('connectors.docs')}</button>}
        <button type="button" className="btn btn-quiet btn-sm text-[var(--danger)]" onClick={() => actions.remove(item)}>{t('connectors.remove')}</button>
      </div>
      {result && testing !== item.key && <TestResult result={result} oauthSupported={caps.oauth} />}
    </div>
  )
}

function formatTime(value: string, lang: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(lang === 'en' ? 'en-US' : 'es-ES', { dateStyle: 'short', timeStyle: 'short' })
}

function logText(t: (key: I18nKey, vars?: Record<string, string | number>) => string, entry: ConnectorLogEntry): string {
  const key = `connectors.log.${entry.kind}.${entry.value}` as I18nKey
  const text = t(key)
  return text === key ? entry.value : text
}

function ActivityPanel({ item }: { item: ConnectorItem }) {
  const { t, lang } = useI18n()
  const log = useConnectorEvents((state) => connectorsOf(state, item.engine).log)
  const entries = log.filter((entry) => entry.server === item.server.name)
  return (
    <div className="space-y-2" data-testid="connector-activity">
      <p className="text-[12px] text-[var(--text-muted)]">{t('connectors.log.intro')}</p>
      {entries.length === 0 ? (
        <p className="text-[13px] text-[var(--text-subtle)]">{t('connectors.log.empty')}</p>
      ) : (
        <ol className="connector-log">
          {entries.map((entry, index) => (
            <li key={`${entry.at}-${index}`}>
              <time dateTime={entry.at}>{formatTime(entry.at, lang)}</time>
              <span>{logText(t, entry)}</span>
              {entry.message && <span className="font-mono text-[11px] text-[var(--text-subtle)] break-words">{entry.message}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
