import { useEffect, useRef, useState } from 'react'
import { engineApi, commandMessage, isCommandError } from '../../services/engine'
import { platform } from '../../platform'
import { LOCAL_ENGINE, contextEngine } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import type { ProviderAuthSnapshot } from '../../types/protocol.generated'
import { hasTranslation, useI18n, type I18nKey } from '../../i18n'

/** El Engine de otro equipo sabe recibir la vuelta del navegador de este (D31). */
const PROVIDER_RELAY = 'provider_auth_relay_v1'

/** El texto llano de un fallo del relevo (puerto ocupado, Engine viejo); si no, el del error. */
function relayErrorText(t: (key: I18nKey) => string, error: unknown): string {
  const hint = isCommandError(error) ? (error.details as { hint?: unknown } | undefined)?.hint : undefined
  const key = typeof hint === 'string' ? `connectors.authHint.${hint}` : ''
  return key && hasTranslation(key) ? t(key as I18nKey) : commandMessage(error)
}

export default function ProviderAuthPanel({ providerAlias, onConnected }: { providerAlias: string; onConnected: () => void }) {
  const { t } = useI18n()
  // El entorno del proveedor es el de contexto al abrir el panel, y todo va
  // allí: si el contexto cambia a medio inicio de sesión, no se reparte entre dos.
  const [engine] = useState(() => contextEngine())
  const remote = engine !== LOCAL_ENGINE
  const target = remote ? engine : undefined
  // Con el relevo, el navegador de este equipo vuelve aquí y la app le pasa la
  // vuelta a ese Engine; sin él, solo el código de dispositivo sirve.
  const relayable = useEnvironments((state) => state.environments.find((item) => item.engine === engine)?.capabilities?.[PROVIDER_RELAY] === true)
  const [auth, setAuth] = useState<ProviderAuthSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const relaying = useRef(false)
  const connected = useRef(onConnected)
  connected.current = onConnected
  useEffect(() => {
    let active = true
    void engineApi.providerAuthGet(providerAlias, undefined, target).then(value => { if (active) setAuth(value) }).catch(err => { if (active) setError(commandMessage(err)) })
    return () => { active = false }
  }, [providerAlias, target])
  useEffect(() => {
    if (auth?.status !== 'waiting' || !auth.operation_id) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await engineApi.providerAuthGet(providerAlias, auth.operation_id!, target)
        if (!active) return
        setAuth(next)
        if (next.status !== 'waiting') relaying.current = false
        if (next.status === 'connected') connected.current()
        else if (next.status === 'waiting') timer = setTimeout(() => void poll(), 2000)
      } catch (err) { if (active) setError(commandMessage(err)) }
    }
    timer = setTimeout(() => void poll(), 2000)
    return () => { active = false; clearTimeout(timer) }
  }, [providerAlias, target, auth?.operation_id, auth?.status])
  // Cerrar el panel a medio inicio relevado: aquí se deja de escuchar y allá se cancela.
  useEffect(() => () => {
    if (relaying.current) void platform().engines.signInRelayCancel({ engine, name: providerAlias, kind: 'provider' }).catch(() => {})
  }, [engine, providerAlias])

  async function relayBrowser(): Promise<ProviderAuthSnapshot> {
    const start = await platform().engines.signInRelayStart({ engine, name: providerAlias, kind: 'provider' })
    relaying.current = true
    return {
      operation_id: start.flow_id,
      provider_id: auth?.provider_id ?? providerAlias,
      status: 'waiting',
      authorization_url: start.authorize_url,
      user_code: null,
      expires_at: null,
      detail: '',
    }
  }

  async function action(kind: 'browser' | 'device' | 'cancel' | 'logout') {
    setBusy(true); setError('')
    try {
      if (kind === 'cancel' && relaying.current) {
        relaying.current = false
        await platform().engines.signInRelayCancel({ engine, name: providerAlias, kind: 'provider' })
      }
      const next = kind === 'cancel' ? await engineApi.providerAuthCancel(providerAlias, target)
        : kind === 'logout' ? await engineApi.providerAuthLogout(providerAlias, target)
          : kind === 'browser' && remote ? await relayBrowser()
            : await engineApi.providerAuthStart(providerAlias, kind, target)
      setAuth(next)
      if (kind === 'logout') connected.current()
      // Relevado, el navegador ya lo abrió la app al empezar a escuchar.
      if (kind === 'browser' && !remote && next.authorization_url) await platform().opener.openUrl(next.authorization_url)
    } catch (err) { setError(kind === 'browser' && remote ? relayErrorText(t, err) : commandMessage(err)) }
    finally { setBusy(false) }
  }
  const button = 'rounded-lg border border-[var(--border)] px-3 py-2 text-sm hover:bg-[var(--bg-hover)] disabled:opacity-50'
  return <div className="space-y-3">
    <p className="text-xs text-[var(--text-muted)]">{t('providers.experimental')}</p>
    {remote && !relayable && <p className="text-xs text-[var(--text-muted)]" data-testid="provider-remote-login">{t('providers.remoteLoginHint')}</p>}
    <p role="status" className="text-sm">{auth ? t(`providers.authState.${auth.status}`) : t('providers.loading')}</p>
    {auth?.detail && <p className="text-sm text-[var(--text-muted)]">{auth.detail}</p>}
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    {auth?.user_code && <p className="rounded-xl bg-[var(--bg-subtle)] p-3 font-mono text-xl tracking-wider select-all">{auth.user_code}</p>}
    <div className="flex flex-wrap gap-2">
      {auth?.authorization_url && <button className={button} onClick={() => void platform().opener.openUrl(auth.authorization_url!)}>{t('providers.openLogin')}</button>}
      {auth?.status === 'waiting'
        ? <button disabled={busy} className={button} onClick={() => void action('cancel')}>{t('providers.cancel')}</button>
        : <>
          {(!remote || relayable) && <button disabled={busy} className={button} onClick={() => void action('browser')}>{t('providers.login')}</button>}
          <button disabled={busy} className={button} onClick={() => void action('device')}>{t('providers.deviceLogin')}</button>
          {auth?.status === 'connected' && <button disabled={busy} className={button} onClick={() => void action('logout')}>{t('providers.logout')}</button>}
        </>}
    </div>
  </div>
}
