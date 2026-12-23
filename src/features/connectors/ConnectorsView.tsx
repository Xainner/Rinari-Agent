import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Download, Ellipsis, LoaderCircle, Plus, RotateCcw } from 'lucide-react'
import { commandMessage, engineApi, isCommandError, type McpServer, type McpTest } from '../../services/engine'
import { useI18n } from '../../i18n'
import { useUIStore } from '../../stores/ui'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { ProgressBar } from '../../components/ui/progress-bar'
import { art } from '../rinari/art'
import { knownCapabilities, useCapabilities } from '../engine/capabilities'
import { useShownEngine } from '../../stores/environments'
import {
  canSignOut,
  connectorCapabilities,
  isOAuth,
  isRemote,
  isShadowed,
  isUnbound,
  serverKey,
  serverWhere,
  type ConnectorCapabilities,
} from './connectorModel'
import { ConnectorLogo } from './ConnectorLogo'
import { McpServerDialog, TestResult } from './McpServerDialog'
import { AccountLine, KindChip, PrimaryButton, serverSummary, StateChip, StateHint, type ConnectorActions } from './ConnectorParts'
import { CatalogDialog } from './CatalogDialog'
import { useConnectorEvents } from './connectorStore'
import { ImportDialog } from './ImportDialog'
import { ConnectorDetail } from './ConnectorDetail'
import { SignInDialog, useSignIn } from './SignInDialog'
import { useConnectors, type ConnectorItem } from './useConnectors'

/**
 * Ajustes → Conectores (plan de conectores C3): los servicios que Rinari usa
 * con herramientas. Por dentro cada uno es un servidor MCP, remoto o local;
 * la tarjeta dice cuál con un chip, su estado real y el botón que toca.
 * Reemplaza a «Servidores MCP»: «Agregar servidor MCP» sigue dentro del alta.
 */
export default function ConnectorsView({ onChanged, engineCapabilities }: { onChanged: () => void; engineCapabilities?: Record<string, boolean> }) {
  const { t } = useI18n()
  const [fallbackCaps, setFallbackCaps] = useState<Record<string, boolean> | undefined>(undefined)
  const shown = useShownEngine()
  // Of the environment on screen: a server may have another version.
  const said = useCapabilities(shown)
  const caps = connectorCapabilities(knownCapabilities(shown, engineCapabilities ?? fallbackCaps ?? said))
  const { engine, items, error, loaded, reload } = useConnectors(caps)
  const [results, setResults] = useState<Record<string, McpTest>>({})
  const [testing, setTesting] = useState<string | null>(null)
  const [editing, setEditing] = useState<McpServer | 'new' | null>(null)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ConnectorItem | null>(null)
  const [signingOut, setSigningOut] = useState<McpServer | null>(null)
  const openSignIn = useSignIn((state) => state.open)
  const focus = useUIStore((state) => state.connectorFocus)
  const clearFocus = useUIStore((state) => state.clearConnectorFocus)

  // Sin las capacidades de la app (pruebas, arranque), se preguntan aquí.
  useEffect(() => {
    if (engineCapabilities) return
    void Promise.resolve().then(() => engineApi.status()).then((status) => setFallbackCaps(status.capabilities ?? {})).catch(() => {})
  }, [engineCapabilities])

  // La tarjeta «Conectores» del Resumen, o un aviso, abre el detalle de ese
  // servidor. Si ya no está, la lista es lo más cercano, y se dice.
  useEffect(() => {
    if (!focus || !loaded) return
    const named = items.find((item) => item.server.name === focus && !item.shadowed)
    if (named) setDetail(named.key)
    // Sin haber podido leer la lista, nadie sabe si sigue ahí.
    else if (error) return
    else {
      setDetail(null)
      toast.info(focus, { description: t('error.NOT_FOUND') })
    }
    clearFocus()
  }, [focus, loaded, error])

  const changed = async () => { await reload(); onChanged() }
  const run = async (action: () => Promise<unknown>) => {
    try { await action(); await changed() } catch (err) { toast.error(commandMessage(err)) }
  }

  async function test({ key, server }: ConnectorItem) {
    if (testing) return
    setTesting(key)
    try {
      const result = await engineApi.mcpTest(server.name, engine)
      setResults((current) => ({ ...current, [key]: result.test }))
      await reload()
    } catch (err) {
      // El fallo se ve donde se pidió (tarjeta o detalle), con el mensaje en «Respuesta completa».
      const failed: McpTest = { ok: false, code: isCommandError(err) ? err.code : undefined, message: commandMessage(err) }
      setResults((current) => ({ ...current, [key]: failed }))
    } finally {
      setTesting(null)
    }
  }

  const actions: ConnectorActions = {
    signIn: (item) => openSignIn(item.server.name, item.name, item.engine),
    reconnect: (item) => void run(() => engineApi.mcpReconnect(item.server.name, item.engine)),
    test: (item) => void test(item),
    toggle: (item) => void run(() => engineApi.mcpSetEnabled(item.server.name, !item.server.enabled, serverWhere(item.server, caps.scoped), item.engine)),
    edit: (item) => setEditing(item.server),
    remove: (item) => setRemoving(item),
    signOut: (item) => setSigningOut(item.server),
    details: (item) => setDetail(item.key),
  }

  const addConnector = () => (caps.catalog ? setCatalogOpen(true) : setEditing('new'))
  const detailItem = detail ? items.find((item) => item.key === detail) ?? null : null
  const editingShadowed = caps.scoped && editing !== null && editing !== 'new' && isShadowed(editing, items.map((item) => item.server))

  return (
    <div className="space-y-4" data-testid="connectors-view">
      {detailItem ? (
        <ConnectorDetail item={detailItem} caps={caps} actions={actions} testing={testing} result={results[detailItem.key]} onClose={() => setDetail(null)} />
      ) : (
      <>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-bold text-[var(--text)]">{t('connectors.title')}</h2>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">{t('connectors.intro')}</p>
        </div>
        {caps.catalog && <button type="button" className="btn btn-secondary" onClick={() => setImportOpen(true)}><Download size={15} /> {t('connectors.import')}</button>}
        <button type="button" className="btn btn-primary" onClick={addConnector}><Plus size={15} /> {t('connectors.add')}</button>
      </div>

      {!loaded && <ProgressBar label={t('connectors.loading')} />}

      {error && (
        <div className="connector-result is-error" role="alert">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-[var(--danger)]">{t('connectors.loadFailed')}</p>
            <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">{error}</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm self-start" onClick={() => void reload()}><RotateCcw size={13} /> {t('connectors.retry')}</button>
        </div>
      )}

      {loaded && !error && items.length === 0 && (
        <div className="connector-empty">
          <img src={art.chibi('plug')} alt="" draggable={false} />
          <p className="font-display text-[15px] font-bold text-[var(--text)]">{t('connectors.emptyTitle')}</p>
          <p>{t('connectors.emptyHint')}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={addConnector}><Plus size={13} /> {t('connectors.add')}</button>
            {caps.catalog && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImportOpen(true)}><Download size={13} /> {t('connectors.import')}</button>}
          </div>
        </div>
      )}

      <ul className="connector-list" aria-label={t('connectors.listLabel')}>
        {items.map((item) => (
          <li key={item.key}>
            <ConnectorCard item={item} caps={caps} actions={actions} testing={testing === item.key} busy={testing !== null} result={results[item.key]} />
          </li>
        ))}
      </ul>
      </>
      )}

      <CatalogDialog
        open={catalogOpen}
        engine={engine}
        onClose={() => setCatalogOpen(false)}
        onManual={() => { setCatalogOpen(false); setEditing('new') }}
        onAdded={(server, next, label) => {
          setCatalogOpen(false)
          void changed()
          if (next === 'sign_in') openSignIn(server.name, label, engine)
          else toast.success(t('connectors.addedConnecting', { name: label }))
        }}
      />

      <McpServerDialog
        target={editing}
        caps={caps}
        engine={engine}
        shadowed={editingShadowed}
        onClose={() => setEditing(null)}
        onSaved={(server, { result, signIn }) => {
          setEditing(null)
          if (result) setResults((current) => ({ ...current, [serverKey(server)]: result }))
          void changed()
          if (signIn) openSignIn(server.name, server.name, engine)
        }}
      />

      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} onImported={() => void changed()} />

      <SignInDialog />

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('connectors.remove')}</AlertDialogTitle>
            <AlertDialogDescription>{removing && t(isOAuth(removing.server) ? 'connectors.confirmRemoveOAuth' : 'mcp.confirmRemove', { name: removing.server.name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="btn-danger" onClick={() => { const target = removing; setRemoving(null); if (target) void run(async () => { await engineApi.mcpRemove(target.server.name, serverWhere(target.server, caps.scoped), target.engine); if (!target.shadowed) useConnectorEvents.getState().forget(target.engine, target.server.name) }) }}>{t('connectors.remove')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={signingOut !== null} onOpenChange={(open) => !open && setSigningOut(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('connectors.signOut')}</AlertDialogTitle>
            <AlertDialogDescription>{signingOut && t('connectors.confirmSignOut', { name: signingOut.name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="btn-danger" onClick={() => {
              const target = signingOut
              setSigningOut(null)
              if (!target) return
              void run(async () => {
                const out = await engineApi.mcpAuthSignout(target.name, engine)
                // Solo se dice «revocada» si el servicio lo permitió.
                toast.success(t(out.revoked ? 'connectors.signedOutRevoked' : 'connectors.signedOut', { name: target.name }))
              })
            }}>{t('connectors.signOut')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function ConnectorCard({ item, caps, actions, testing, busy, result }: {
  item: ConnectorItem
  caps: ConnectorCapabilities
  actions: ConnectorActions
  testing: boolean
  busy: boolean
  result?: McpTest
}) {
  const { t, lang } = useI18n()
  const { server, entry, shadowed } = item
  const unbound = isUnbound(server)
  const byName = !shadowed && !unbound
  const remote = isRemote(server)
  const description = entry ? entry.description[lang] ?? entry.description.es : null
  const summary = description ? null : serverSummary(server)
  return (
    <section className="connector-card" data-enabled={server.enabled || undefined} data-connector={server.name} data-state={item.state} aria-labelledby={`connector-${item.key}`}>
      <div className="flex items-start gap-3">
        <ConnectorLogo name={entry?.name ?? server.name} logo={entry?.logo} tone={entry?.category ?? (remote ? 'remote' : 'local')} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" id={`connector-${item.key}`} className="connector-name" onClick={() => actions.details(item)}>{item.name}</button>
            <StateChip item={item} />
            <KindChip remote={remote} />
            {server.scope === 'project' && <span className="connector-kind">{t('connectors.chip.project')}</span>}
          </div>
          {description
            ? <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">{description}</p>
            : summary && <p className="mt-1 truncate text-[12.5px] text-[var(--text-muted)]" title={summary.full}>{t(summary.key, { value: summary.value })}</p>}
          <AccountLine item={item} />
          <StateHint item={item} caps={caps} />
          {server.warnings?.includes('plain_http_remote') && <p className="mt-1 text-[11.5px] text-[var(--warning)]">{t('mcp.plainHttp')}</p>}
        </div>
      </div>
      {result && <TestResult result={result} oauthSupported={caps.oauth} />}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <PrimaryButton item={item} caps={caps} actions={actions} />
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => actions.details(item)}>{t('connectors.details')}</button>
        {canSignOut(server, item.auth) && caps.oauth && <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.signOut(item)}>{t('connectors.signOut')}</button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="btn btn-quiet btn-icon btn-sm" aria-label={t('connectors.more', { name: item.name })} title={t('connectors.more', { name: item.name })}>
              {testing ? <LoaderCircle size={14} className="r-spin" /> : <Ellipsis size={14} />}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {byName && <DropdownMenuItem disabled={busy} onSelect={() => actions.test(item)}>{t('mcp.test')}</DropdownMenuItem>}
            {byName && caps.background && server.enabled && <DropdownMenuItem onSelect={() => actions.reconnect(item)}>{t('connectors.action.reconnect')}</DropdownMenuItem>}
            {!unbound && caps.remote && <DropdownMenuItem onSelect={() => actions.edit(item)}>{t('mcp.edit')}</DropdownMenuItem>}
            {!unbound && <DropdownMenuItem onSelect={() => actions.toggle(item)}>{server.enabled ? t('connectors.action.disable') : t('connectors.action.enable')}</DropdownMenuItem>}
            {!unbound && <DropdownMenuSeparator />}
            <DropdownMenuItem className="text-[var(--danger)]" onSelect={() => actions.remove(item)}>{t('connectors.remove')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </section>
  )
}
