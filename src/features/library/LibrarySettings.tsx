import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, ArchiveRestore, CloudOff, Copy, KeyRound, LoaderCircle, RotateCcw, Server } from 'lucide-react'
import { toast } from 'sonner'

import { Section } from '../../components/settings/parts'
import { ProgressBar } from '../../components/ui/progress-bar'
import { hasTranslation, useI18n, type I18nKey } from '../../i18n'
import { duration, ease, instant, useCalmMotion } from '../../lib/motion'
import { platform } from '../../platform'
import { LOCAL_ENGINE } from '../../platform/environments'
import { commandMessage, engineApi, isCommandError, onEngineEvent, type LibraryKeep } from '../../services/engine'
import { environmentLabel, useEnvironments } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import { art } from '../rinari/art'
import {
  LIBRARY_CAPABILITY,
  SECRET_COPY_CAPABILITY,
  ago,
  conflicts,
  gatherLibraries,
  libraryEnvironments,
  megabytes,
  missingConnections,
  summarize,
  tooBig,
  trash,
  type EnvironmentLibrary,
  type MissingConnection,
} from './library'

/** Cuántos nombres se ven de cada tipo antes de «+N». */
const NAMES_SHOWN = 6

/**
 * Ajustes → Tu biblioteca (plan «Entornos», E7b). Lo que es tuyo te sigue a
 * todos los entornos; el servidor guarda la copia principal y el Gateway
 * sincroniza solo. Esta página dice cuándo, qué hay, y lo único que pide al
 * dueño: decidir entre dos versiones de una skill, conectar lo que llegó sin
 * su clave y recuperar una skill quitada. También edita las instrucciones para
 * todo (`RINARI.md`), que viajan con el resto.
 */
export default function LibrarySettings() {
  const { t, lang } = useI18n()
  const environments = useEnvironments((state) => state.environments)
  const thisComputer = t('servers.thisComputer')
  /** En medio de una frase: «en este equipo». */
  const here = t('library.here')
  const [libraries, setLibraries] = useState<EnvironmentLibrary[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  /** Sube con cada lectura: el editor de instrucciones relee si no hay nada sin guardar. */
  const [stamp, setStamp] = useState(0)
  const capable = useMemo(() => libraryEnvironments(environments), [environments])
  const capableKey = capable.map((item) => item.engine).join('|')
  const local = environments.find((item) => item.engine === LOCAL_ENGINE)
  const localReady = local?.state === 'ready'
  const localCapable = local?.capabilities[LIBRARY_CAPABILITY] === true
  const hasServer = environments.some((item) => item.kind === 'remote')

  const environmentsRef = useRef(environments)
  environmentsRef.current = environments
  const reload = useCallback(async () => {
    setLibraries(await gatherLibraries(environmentsRef.current, here))
    setStamp((value) => value + 1)
  }, [here])

  // Se vuelve a leer cuando cambian los entornos en línea, cuando un entorno
  // dice que su biblioteca cambió o que un ciclo trajo algo, y al volver a la
  // ventana (lo editado a mano en los archivos se ve en el siguiente ciclo).
  useEffect(() => {
    void reload()
  }, [reload, capableKey])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const soon = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void reload(), 300)
    }
    let stop: (() => void) | null = null
    let alive = true
    void onEngineEvent((event) => {
      if (event.event === 'library.changed' || event.event === 'library.synced') soon()
    }).then((unsubscribe) => {
      if (alive) stop = unsubscribe
      else unsubscribe()
    })
    window.addEventListener('focus', soon)
    return () => {
      alive = false
      stop?.()
      window.removeEventListener('focus', soon)
      if (timer) clearTimeout(timer)
    }
  }, [reload])

  const home = libraries?.find((item) => item.engine === LOCAL_ENGINE) ?? libraries?.[0] ?? null
  const view = home?.view ?? null

  async function act(key: string, run: () => Promise<string | null>) {
    setBusy(key)
    try {
      const done = await run()
      if (done) toast.success(done)
      await reload()
    } catch (error) {
      toast.error(commandMessage(error))
    } finally {
      setBusy(null)
    }
  }

  function connect(engine: string, kind: 'provider' | 'mcp_remote') {
    useEnvironments.getState().setSettingsEngine(engine)
    useUIStore.getState().setSettingsSection(kind === 'provider' ? 'providers' : 'mcp')
  }

  /**
   * La clave viaja sellada para ese entorno: main la pide al de origen y se la
   * entrega al destino. Aquí no llega ni la clave ni el sobre (E7c, D30).
   */
  function copyKey(item: MissingConnection, source: { engine: string; where: string }) {
    return act(copyId(item), async () => {
      try {
        await platform().engines.copySecret({ from: source.engine, to: item.engine, kind: item.kind, key: item.key })
      } catch (error) {
        throw new Error(copyErrorText(t, error))
      }
      return t('library.connect.copied', { name: item.name, where: item.where })
    })
  }

  if (localReady && !localCapable) {
    return (
      <Section title={t('library.sync.title')}>
        <p className="text-sm text-[var(--text-muted)]" data-testid="library-unsupported">{t('library.unsupported')}</p>
      </Section>
    )
  }

  const pendingConflicts = conflicts(view)
  const canCopy = (engine: string) => environments.find((item) => item.engine === engine)?.capabilities[SECRET_COPY_CAPABILITY] === true
  const missing = libraries ? missingConnections(libraries, canCopy) : []
  const big = libraries ? tooBig(libraries) : []
  const removed = libraries ? trash(libraries) : []
  const summary = view ? summarize(view.items) : []
  const multi = (libraries?.length ?? 0) > 1

  return (
    <div className="space-y-5" data-testid="library-settings">
      <Section title={t('library.sync.title')} desc={t('library.sync.desc')}>
        {libraries === null && <ProgressBar label={t('library.loading')} />}
        {libraries !== null && home === null && (
          <p className="text-sm text-[var(--text-muted)]">{t('library.offline')}</p>
        )}
        {home && !view && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-[var(--danger)]" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{t('library.loadError', { error: home.error ?? '' })}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void reload()}>
              <RotateCcw size={13} aria-hidden="true" /> {t('library.retry')}
            </button>
          </div>
        )}
        {view && view.hubs.length === 0 && !hasServer && (
          <div className="mcp-empty" data-testid="library-empty">
            <img src={art.chibi('telescope')} alt="" draggable={false} />
            <p className="font-display text-[15px] font-bold text-[var(--text)]">{t('library.empty.title')}</p>
            <p>{t('library.empty.copy')}</p>
            <button type="button" className="btn btn-primary btn-sm mt-2" onClick={() => useUIStore.getState().setSettingsSection('servers')}>
              <Server size={13} aria-hidden="true" /> {t('library.empty.action')}
            </button>
          </div>
        )}
        {view && view.hubs.length === 0 && hasServer && (
          <p className="text-sm text-[var(--text-muted)]" data-testid="library-first">{t('library.sync.first')}</p>
        )}
        {view && view.hubs.length > 0 && (
          <ul className="library-hubs" data-testid="library-hubs">
            {view.hubs.map((hub) => {
              const environment = environments.find((item) => item.environmentId === hub.id)
              const name = environment ? environmentLabel(environment, thisComputer) : hub.name || t('library.yourServer')
              const online = environment?.state === 'ready'
              const synced = hub.synced_at ? Date.parse(hub.synced_at) : NaN
              return (
                <li key={hub.id} className="library-hub" data-testid="library-hub" data-hub={hub.id}>
                  <Server size={15} aria-hidden="true" className="shrink-0 text-[var(--accent-2)]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--text)]">{name}</p>
                    <p className="text-xs text-[var(--text-subtle)]" data-testid="library-synced">
                      {Number.isFinite(synced) ? t('library.sync.synced', { ago: ago(synced, lang) }) : t('library.sync.never')}
                    </p>
                  </div>
                  {!online && (
                    <span className="r-chip" data-tone="warning">
                      <CloudOff size={11} aria-hidden="true" /> {t('environments.offline')}
                    </span>
                  )}
                  <span className="r-chip" data-tone={hub.pending > 0 ? 'accent' : 'success'} data-testid="library-pending">
                    {hub.pending > 0
                      ? t(hub.pending === 1 ? 'library.sync.pendingOne' : 'library.sync.pending', { n: hub.pending })
                      : t('library.sync.upToDate')}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        {view && view.unreadable.length > 0 && (
          <p className="text-xs text-[var(--warning)]">
            {t('library.unreadable', { kinds: view.unreadable.map((kind) => kindName(t, kind)).join(', ') })}
          </p>
        )}
      </Section>

      <Appear id="conflicts" show={pendingConflicts.length > 0}>
        <Section title={t('library.conflicts.title')} desc={t('library.conflicts.desc')}>
          <ul className="space-y-3" data-testid="library-conflicts">
            {pendingConflicts.map((item) => (
              <li key={item.name} className="library-row" data-stack="" data-testid="library-conflict" data-skill={item.name}>
                <p className="text-sm text-[var(--text)]">
                  {t('library.conflicts.item', { name: item.of, from: item.from || t('library.anotherEnvironment') })}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(['original', 'copy', 'both'] as LibraryKeep[]).map((keep) => (
                    <button
                      key={keep}
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy !== null}
                      data-keep={keep}
                      onClick={() =>
                        void act(`conflict:${item.name}`, async () => {
                          await engineApi.libraryConflictResolve(home!.engine, item.name, keep)
                          return t('library.conflicts.done')
                        })
                      }
                    >
                      {keep === 'original'
                        ? t('library.conflicts.keepOriginal')
                        : keep === 'copy'
                          ? t('library.conflicts.keepCopy', { from: item.from || t('library.anotherEnvironment') })
                          : t('library.conflicts.keepBoth')}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Section>
      </Appear>

      <Appear id="connect" show={missing.length > 0}>
        <Section title={t('library.connect.title')} desc={t('library.connect.desc')}>
          <ul className="space-y-2" data-testid="library-connect">
            {missing.map((item) => (
              <li key={`${item.engine}:${item.kind}:${item.name}`} className="library-row" data-testid="library-missing" data-kind={item.kind}>
                <KeyRound size={15} aria-hidden="true" className="shrink-0 text-[var(--warning)]" />
                <p className="min-w-0 flex-1 text-sm text-[var(--text)]">
                  {t('library.connect.item', { name: item.name, where: item.where })}
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  {item.sources[0] && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy !== null}
                      data-testid="library-copy-key"
                      onClick={() => void copyKey(item, item.sources[0])}
                    >
                      {busy === copyId(item) ? <LoaderCircle size={13} className="r-spin" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                      {t('library.connect.copy', { where: item.sources[0].where })}
                    </button>
                  )}
                  <button type="button" className={`btn btn-sm ${item.sources[0] ? 'btn-ghost' : 'btn-secondary'}`} onClick={() => connect(item.engine, item.kind)}>
                    {t(item.sources[0] ? 'library.connect.typeIt' : 'library.connect.action')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      </Appear>

      {home && view && <GlobalInstructions engine={home.engine} stamp={stamp} />}

      {view && summary.length > 0 && (
        <Section title={t('library.contents.title')} desc={multi ? t('library.contents.descMany', { where: home!.label }) : t('library.contents.desc')}>
          <ul className="library-kinds" data-testid="library-kinds">
            {summary.map((entry) => (
              <li key={entry.kind} className="library-kind" data-kind={entry.kind}>
                <span className="text-sm font-medium text-[var(--text)]">{kindName(t, entry.kind)}</span>
                <span className="library-count" data-testid="library-count">{entry.count}</span>
                <span className="library-names" title={entry.names.length > NAMES_SHOWN ? entry.names.join(', ') : undefined}>
                  {entry.names.slice(0, NAMES_SHOWN).join(' · ')}
                  {entry.names.length > NAMES_SHOWN && ` ${t('library.more', { n: entry.names.length - NAMES_SHOWN })}`}
                </span>
              </li>
            ))}
          </ul>
          {big.map((item) => (
            <p key={item.name} className="text-xs text-[var(--warning)]" data-testid="library-too-big">
              {t('library.tooBig', { name: item.name, size: megabytes(item.size, lang), where: item.where.join(', ') })}
            </p>
          ))}
        </Section>
      )}

      <Appear id="trash" show={removed.length > 0}>
        <Section title={t('library.trash.title')} desc={t('library.trash.desc')}>
          <ul className="space-y-2" data-testid="library-trash">
            {removed.map((item) => (
              <li key={`${item.engine}:${item.id}`} className="library-row" data-testid="library-trash-item" data-skill={item.name}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--text)]">{item.name}</p>
                  <p className="text-xs text-[var(--text-subtle)]">
                    {t('library.trash.when', { ago: ago(item.deleted_at * 1000, lang) })}
                    {multi && ` · ${t('library.trash.where', { where: item.where })}`}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy !== null}
                  onClick={() =>
                    void act(`trash:${item.engine}:${item.id}`, async () => {
                      const { restored } = await engineApi.libraryTrashRestore(item.engine, item.id)
                      return t('library.trash.restored', { name: restored })
                    })
                  }
                >
                  <ArchiveRestore size={13} aria-hidden="true" /> {t('library.trash.restore')}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      </Appear>
    </div>
  )
}

function copyId(item: MissingConnection): string {
  return `copy:${item.engine}:${item.kind}:${item.key}`
}

/** Por qué no se pudo copiar, en palabras del dueño; lo desconocido, con el mensaje tal cual. */
export function copyErrorText(t: (key: I18nKey, vars?: Record<string, string | number>) => string, error: unknown): string {
  const code = isCommandError(error) ? error.code : null
  const key = code ? `library.copyError.${code}` : ''
  if (key && hasTranslation(key)) return t(key as I18nKey)
  return t('library.copyError.unknown', { error: commandMessage(error) })
}

function kindName(t: (key: I18nKey, vars?: Record<string, string | number>) => string, kind: string): string {
  const key = `library.kind.${kind}`
  return hasTranslation(key) ? t(key as I18nKey) : kind
}

/**
 * Una tarjeta que aparece o se va porque cambió lo que hay (llegó un
 * conflicto, se resolvió): entra y sale. Al abrir la página ya está.
 */
function Appear({ id, show, children }: { id: string; show: boolean; children: ReactNode }) {
  const calm = useCalmMotion()
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          key={id}
          initial={{ opacity: 0, y: calm ? 0 : 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={calm ? instant : { duration: duration.slow, ease: ease.out }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** `~/.rinari/RINARI.md`: las instrucciones que Rinari lee en todo, en todos los entornos. */
function GlobalInstructions({ engine, stamp }: { engine: string; stamp: number }) {
  const { t } = useI18n()
  const [saved, setSaved] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const dirty = saved !== null && draft.trim() !== saved.trim()
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  // Lo que llega de otro entorno se ve aquí, salvo que haya algo sin guardar:
  // eso no se pisa.
  useEffect(() => {
    let alive = true
    engineApi
      .instructionsGlobalGet(engine)
      .then(({ content }) => {
        if (!alive || dirtyRef.current) return
        setSaved(content ?? '')
        setDraft(content ?? '')
        setError(null)
      })
      .catch((err) => alive && setError(commandMessage(err)))
    return () => {
      alive = false
    }
  }, [engine, stamp])

  async function save() {
    setSaving(true)
    setError(null)
    try {
      const { content } = await engineApi.instructionsGlobalSet(engine, draft.trim() ? draft : null)
      setSaved(content ?? '')
      setDraft(content ?? '')
      toast.success(t(content ? 'library.instructions.saved' : 'library.instructions.removed'))
    } catch (err) {
      setError(commandMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section title={t('library.instructions.title')} desc={t('library.instructions.desc')}>
      <label className="sr-only" htmlFor="library-instructions">{t('library.instructions.title')}</label>
      <textarea
        id="library-instructions"
        className="field-input min-h-[120px] w-full resize-y font-mono text-[12.5px]"
        value={draft}
        disabled={saved === null}
        placeholder={t('library.instructions.placeholder')}
        onChange={(event) => setDraft(event.target.value)}
        data-testid="library-instructions"
      />
      {error && (
        <p className="text-xs text-[var(--danger)]" role="alert">{error}</p>
      )}
      <div className="flex justify-end">
        <button type="button" className={`btn btn-sm ${dirty ? 'btn-primary' : 'btn-secondary'}`} disabled={!dirty || saving} onClick={() => void save()} data-testid="library-instructions-save">
          {saving ? t('library.instructions.saving') : t('library.instructions.save')}
        </button>
      </div>
    </Section>
  )
}
