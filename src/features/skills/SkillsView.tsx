import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { commandMessage, engineApi, type SkillEntry, type SkillProposal } from '../../services/engine'
import { useI18n } from '../../i18n'
import { Switch } from '../../components/ui/switch'
import { cn } from '../../lib/utils'
import { SKILL_FILTERS, attentionReason, countByOrigin, filterSkills, type SkillFilter } from './skillsModel'
import SkillDetailDialog from './SkillDetailDialog'
import InstallSkillDialog from './InstallSkillDialog'
import { SKILLS_CHANGED_EVENT } from '../../components/composer/useSlashCommands'
import PendingSkills from './PendingSkills'
import SkillDuplicates from './SkillDuplicates'
import { useUIStore } from '../../stores/ui'
import { SearchField } from '../../components/ui/SearchField'
import { SegTabPill } from '../../components/ui/SegTabPill'
import { art } from '../rinari/art'
import { contextEngine } from '../../platform/environments'
import { availableElsewhere, missingText } from './requirements'

/**
 * Ajustes > Skills: la biblioteca. Rinari (vienen con la app), Instaladas
 * (carpeta, zip, GitHub, URL o importadas de Claude/Codex), Aprendidas y de
 * Proyecto. El Engine es la fuente: aquí solo se lee, filtra y pide.
 */
export default function SkillsView() {
  const { t } = useI18n()
  const [skills, setSkills] = useState<SkillEntry[]>([])
  /** Las que aquí no corren y en qué entorno conectado sí (E7a). */
  const [elsewhere, setElsewhere] = useState<Record<string, string[]>>({})
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [filter, setFilter] = useState<SkillFilter>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [installing, setInstalling] = useState(false)
  const [toggling, setToggling] = useState<string | null>(null)
  const [pending, setPending] = useState<SkillProposal[]>([])
  const [autoLearn, setAutoLearn] = useState<'propose' | 'never' | null>(null)
  const [focusChanges, setFocusChanges] = useState(false)
  const skillFocus = useUIStore((s) => s.skillFocus)

  // «Revisar» en el aviso de una skill aprendida: su ficha, con el cambio a la vista.
  useEffect(() => {
    if (!skillFocus) return
    setSelected(skillFocus)
    setFocusChanges(true)
    useUIStore.getState().clearSkillFocus()
  }, [skillFocus])

  const reload = useCallback(async () => {
    try {
      const result = await engineApi.skillList()
      setSkills(result.skills)
      setLoadError('')
      const missingHere = result.skills.filter((skill) => skill.available === false).map((skill) => skill.name)
      void availableElsewhere(missingHere, contextEngine(), t('servers.thisComputer')).then(setElsewhere).catch(() => setElsewhere({}))
      // Aprendizaje: opcional según la capacidad del Engine; sin ella no se muestra.
      void engineApi.skillPendingList().then((res) => setPending(res.pending)).catch(() => setPending([]))
      void engineApi.skillSettingsGet().then((res) => setAutoLearn(res.auto_learn)).catch(() => setAutoLearn(null))
      // Las skills también son comandos `/`: el compositor vuelve a pedir el catálogo.
      window.dispatchEvent(new CustomEvent(SKILLS_CHANGED_EVENT, { detail: { from: 'library' } }))
    } catch (err) {
      setLoadError(commandMessage(err))
    } finally {
      setLoaded(true)
    }
  }, [t])

  useEffect(() => {
    void reload()
  }, [reload])

  // Una skill aprendida o deshecha mientras la biblioteca está abierta.
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<{ from?: string }>).detail?.from === 'library') return
      void reload()
    }
    window.addEventListener(SKILLS_CHANGED_EVENT, refresh)
    return () => window.removeEventListener(SKILLS_CHANGED_EVENT, refresh)
  }, [reload])

  async function toggleAutoLearn() {
    if (autoLearn === null) return
    try {
      const next = autoLearn === 'propose' ? 'never' : 'propose'
      setAutoLearn((await engineApi.skillSettingsSet(next)).auto_learn)
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }

  const counts = useMemo(() => countByOrigin(skills), [skills])
  const visible = useMemo(() => filterSkills(skills, filter, query), [skills, filter, query])

  async function toggle(entry: SkillEntry) {
    setToggling(entry.name)
    try {
      await engineApi.skillSetEnabled(entry.name, !entry.enabled)
      await reload()
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setToggling(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold text-[var(--text)]">{t('skills.title')}</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t('skills.desc')}</p>
        </div>
        <button
          type="button"
          onClick={() => setInstalling(true)}
          className="btn btn-primary btn-sm inline-flex shrink-0 items-center gap-1.5"
        >
          <Plus size={14} aria-hidden="true" /> {t('skills.install')}
        </button>
      </div>

      {autoLearn !== null && (
        <label className="flex items-center justify-between gap-4 settings-card px-4 py-3">
          <span className="min-w-0">
            <span className="block text-sm font-medium text-[var(--text)]">{t('skills.autoLearn')}</span>
            <span className="mt-0.5 block text-xs text-[var(--text-subtle)]">{t('skills.autoLearnDesc')}</span>
          </span>
          <Switch checked={autoLearn === 'propose'} onCheckedChange={() => void toggleAutoLearn()} aria-label={t('skills.autoLearn')} />
        </label>
      )}

      <PendingSkills proposals={pending} onChanged={() => void reload()} />

      <SkillDuplicates />

      {/* La búsqueda a todo el ancho y debajo los filtros: en una fila no caben y la búsqueda quedaba suelta (#92). */}
      <div className="flex flex-col gap-2">
        <SearchField label={t('skills.search')} value={query} onChange={(event) => setQuery(event.target.value)} onClear={() => setQuery('')} className="w-full" />
        <div role="tablist" aria-label={t('skills.filter')} className="seg-tabs w-fit max-w-full flex-wrap">
          {SKILL_FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={filter === option}
              onClick={() => setFilter(option)}
              className="seg-tab"
            >
              {filter === option && <SegTabPill />}
              <span className="relative">{t(`skills.filter.${option}`)} · {counts[option]}</span>
            </button>
          ))}
        </div>
      </div>

      {loadError && (
        <div role="alert" className="settings-card text-sm">
          <p className="text-[var(--danger)]">{loadError}</p>
          <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={() => void reload()}>{t('adv.retry')}</button>
        </div>
      )}

      <ul className="divide-y divide-[var(--border)] settings-card">
        {visible.map((entry) => {
          const reason = attentionReason(entry)
          return (
            <li key={entry.name} className="flex items-center gap-3 px-4 py-3">
              <button
                type="button"
                onClick={() => { setFocusChanges(false); setSelected(entry.name) }}
                className="min-w-0 flex-1 text-left"
                aria-label={t('skills.open', { name: entry.name })}
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className={cn('text-sm font-medium', entry.enabled ? 'text-[var(--text)]' : 'text-[var(--text-subtle)]')}>
                    {entry.name}
                  </span>
                  <span className="r-chip">{t(`skills.origin.${entry.origin}`)}</span>
                  {entry.format === 'standard' && <span className="r-chip">{t('skills.format.standard')}</span>}
                  {entry.status === 'pending' && <span className="r-chip" data-tone="warning">{t('skills.pending')}</span>}
                  {entry.available === false && <span className="r-chip" data-tone="warning" data-testid="skill-unavailable">{t('skills.unavailable')}</span>}
                  {reason && (
                    <span role="img" aria-label={t(`skills.attention.${reason}`)} title={t(`skills.attention.${reason}`)}>
                      <AlertTriangle size={12} aria-hidden="true" className="text-[var(--warning)]" />
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block truncate text-xs text-[var(--text-subtle)]">
                  {entry.valid ? entry.description : entry.error?.message}
                </span>
                {entry.available === false && (
                  <span className="mt-0.5 block truncate text-xs text-[var(--warning)]" data-testid="skill-missing">
                    {t('skills.missingHere', { what: missingText(entry.missing, t) })}
                    {elsewhere[entry.name]?.length ? ` · ${t('skills.runsIn', { where: elsewhere[entry.name].join(', ') })}` : ''}
                  </span>
                )}
              </button>
              <Switch
                checked={entry.enabled}
                disabled={toggling === entry.name || entry.status === 'pending'}
                onCheckedChange={() => void toggle(entry)}
                aria-label={t(entry.enabled ? 'skills.disable' : 'skills.enable', { name: entry.name })}
              />
            </li>
          )
        })}
        {loaded && !loadError && visible.length === 0 && (
          <li className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-[var(--text-subtle)]">
            <img src={art.chibi('wave')} alt="" draggable={false} className="h-20 w-auto opacity-90" />
            {skills.length === 0 ? t('skills.empty') : t('skills.noMatch')}
          </li>
        )}
        {!loaded && <li className="h-24 motion-safe:animate-pulse" aria-busy="true" />}
      </ul>

      <SkillDetailDialog
        name={selected}
        focusChanges={focusChanges}
        onClose={() => { setSelected(null); setFocusChanges(false) }}
        onChanged={() => void reload()}
      />
      <InstallSkillDialog
        open={installing}
        onClose={() => setInstalling(false)}
        onInstalled={() => void reload()}
      />
    </div>
  )
}
