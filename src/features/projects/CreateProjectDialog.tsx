import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, CircleAlert, Folder, FolderPlus, LoaderCircle, ShieldCheck, X } from 'lucide-react'
import { toast } from 'sonner'
import { useI18n, type I18nKey } from '../../i18n'
import { cn } from '../../lib/utils'
import { commandMessage, engineApi, type ProjectSummary, type SessionSummary } from '../../services/engine'
import type { ProjectFolderCheck } from '../../types/protocol.generated'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Select } from '../../components/ui/select'
import { useProfileName } from '../../components/app-shell/SidebarIdentity'
import { useProfileStore } from '../profiles/profileStore'
import { branchLabel } from './ProjectBranch'
import { useCreateProjectStore } from './createProjectStore'
import { useProjectExpansionStore } from '../../stores/projectExpansion'
import { useFolderPicker } from '../remote/useFolderPicker'

interface Row {
  path: string
  /** `null` until the owner touches it: then the folder's own default applies (#60). */
  trust: boolean | null
}

/**
 * «Confiar» starts on (#60), except for a folder that brings hooks or MCP
 * servers of its own: those run commands, so the owner reviews them first.
 * While the check is in flight the switch shows on; «Crear» waits for it.
 */
function defaultTrust(check: ProjectFolderCheck | undefined): boolean {
  if (!check) return true
  if (check.trust_state === 'trusted') return true
  return !(check.has_hooks || check.has_mcp)
}

const trustOf = (row: Row, check: ProjectFolderCheck | undefined) => row.trust ?? defaultTrust(check)

const ERROR_KEYS: Record<string, I18nKey> = {
  NOT_FOUND: 'createProject.error.notFound',
  NOT_DIRECTORY: 'createProject.error.notDirectory',
  HOME: 'createProject.error.home',
  ENGINE_HOME: 'createProject.error.engineHome',
  DUPLICATE: 'createProject.error.duplicate',
  NESTED: 'createProject.error.nested',
  IN_PROJECT: 'createProject.error.inProject',
  TOO_MANY: 'createProject.error.tooMany',
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

/**
 * The project creation window: name, description, working folders (the first
 * is the primary), trust for each folder and the profile it belongs to, all
 * in one place, with a review before creating. Folders are checked as they
 * are added (the Engine validates; nothing is created until «Crear»).
 */
export function CreateProjectDialog({ onCreated }: { onCreated: (project: ProjectSummary, session: SessionSummary | null) => void }) {
  const { t } = useI18n()
  const engine = useCreateProjectStore((state) => state.options.engine)
  const { pickFolders, dialog: folderDialog } = useFolderPicker(engine)
  const open = useCreateProjectStore((state) => state.open)
  const initialPaths = useCreateProjectStore((state) => state.paths)
  const close = useCreateProjectStore((state) => state.close)
  const profiles = useProfileStore((state) => state.profiles)
  const activeId = useProfileStore((state) => state.activeId)
  const activate = useProfileStore((state) => state.activate)
  const nameOf = useProfileName()
  const [name, setName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [description, setDescription] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [checks, setChecks] = useState<ProjectFolderCheck[]>([])
  const [checking, setChecking] = useState(false)
  const [profileId, setProfileId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const nameId = useId()
  const descriptionId = useId()
  const profileFieldId = useId()
  const sequence = useRef(0)

  useEffect(() => {
    if (!open) return
    setName('')
    setNameTouched(false)
    setDescription('')
    setRows(initialPaths.map((path) => ({ path, trust: null })))
    setChecks([])
    setProfileId(activeId)
  }, [open, initialPaths, activeId])

  // The Engine checks the whole list each time it changes.
  useEffect(() => {
    if (!open) return
    if (rows.length === 0) {
      setChecks([])
      return
    }
    const run = ++sequence.current
    setChecking(true)
    engineApi.projectFoldersValidate(rows.map((row) => row.path), undefined, engine)
      .then((result) => { if (run === sequence.current) setChecks(result.folders) })
      .catch(() => { if (run === sequence.current) setChecks([]) })
      .finally(() => { if (run === sequence.current) setChecking(false) })
  }, [open, rows, engine])

  useEffect(() => {
    if (!nameTouched && rows[0]) setName(baseName(rows[0].path))
  }, [rows, nameTouched])

  const allValid = rows.length > 0 && checks.length === rows.length && checks.every((check) => check.ok)
  const canCreate = name.trim().length > 0 && allValid && !checking && !creating
  const trusted = rows.filter((row, index) => trustOf(row, checks[index])).length
  const targetProfile = profiles.find((profile) => profile.id === (profileId ?? activeId)) ?? null
  const summary = useMemo(() => t('createProject.summary', {
    name: name.trim() || t('createProject.unnamed'),
    profile: targetProfile ? nameOf(targetProfile) : '',
    folders: t(rows.length === 1 ? 'createProject.folderCountOne' : 'createProject.folderCount', { n: rows.length }),
    trusted,
  }), [t, name, targetProfile, nameOf, rows.length, trusted])

  async function addFolders() {
    const picked = await pickFolders({ multiple: true, title: t('createProject.pick') })
    if (!picked?.length) return
    setRows((current) => [...current, ...picked.filter((path) => !current.some((row) => row.path === path))
      .map((path) => ({ path, trust: null }))])
  }

  function makePrimary(index: number) {
    setRows((current) => [current[index], ...current.filter((_, i) => i !== index)])
  }

  async function create() {
    if (!canCreate) return
    setCreating(true)
    try {
      const target = profileId ?? activeId
      const options = useCreateProjectStore.getState().options
      const result = await engineApi.projectCreate({
        name: name.trim(),
        description: description.trim() || undefined,
        folders: rows.map((row, index) => ({ path: row.path, trust: trustOf(row, checks[index]) })),
        rinariProfileId: target,
        // A conversation is not created until the first message (#60): the
        // caller opens a draft of the project. `open: true` stays for the CLI.
        open: options.openSession ?? false,
        engine,
      })
      // Where the project was created, which may not be the environment in use.
      if (target) await (engine ? activate(target, engine) : target !== activeId && activate(target))
      // Like every other creation surface: the new project shows in the sidebar, open and unfiltered.
      useProjectExpansionStore.getState().reveal(result.project.id)
      toast.success(t('createProject.created', { name: result.project.name }))
      close()
      ;(options.onCreated ?? onCreated)(result.project, result.session)
    } catch (error) {
      toast.error(commandMessage(error))
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !creating) close() }}>
      <DialogContent className="create-project max-w-2xl" data-testid="create-project">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span className="create-project-badge" aria-hidden="true"><FolderPlus size={18} /></span>
            <div className="min-w-0">
              <DialogTitle>{t('createProject.title')}</DialogTitle>
              <DialogDescription>{t('createProject.subtitle')}</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="create-project-grid">
          <label className="field-label" htmlFor={nameId}>{t('createProject.name')}</label>
          <input id={nameId} className="field-input" value={name} maxLength={120} placeholder={t('createProject.namePlaceholder')} onChange={(event) => { setName(event.target.value); setNameTouched(true) }} aria-required="true" />
          <label className="field-label" htmlFor={descriptionId}>{t('createProject.description')} <span className="field-hint">{t('createProject.optional')}</span></label>
          <textarea id={descriptionId} className="field-input min-h-16 resize-y" value={description} maxLength={500} placeholder={t('createProject.descriptionPlaceholder')} onChange={(event) => setDescription(event.target.value)} />
          {profiles.length > 1 && (
            <>
              <label className="field-label" htmlFor={profileFieldId}>{t('createProject.profile')}</label>
              <Select
                id={profileFieldId}
                value={profileId ?? activeId ?? ''}
                onChange={setProfileId}
                options={profiles.map((profile) => ({ value: profile.id, label: nameOf(profile) }))}
              />
            </>
          )}
        </div>

        <section className="create-project-folders" aria-label={t('createProject.folders')}>
          <div className="create-project-folders-head">
            <span className="create-project-folders-title">{t('createProject.folders')}{rows.length > 0 && <span className="create-project-count">{rows.length}</span>}</span>
            {rows.length > 1 && (
              <button type="button" className="create-project-trust-all" onClick={() => setRows((current) => current.map((row) => ({ ...row, trust: true })))}>
                <ShieldCheck size={13} aria-hidden="true" /> {t('createProject.trustAll')}
              </button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void addFolders()} data-testid="create-project-add">
              <FolderPlus size={13} aria-hidden="true" /> {t('createProject.addFolder')}
            </button>
          </div>
          {rows.length === 0 && (
            <button type="button" className="create-project-empty" onClick={() => void addFolders()}>
              <FolderPlus size={18} aria-hidden="true" />
              <span>{t('createProject.noFolders')}</span>
            </button>
          )}
          <ul className="create-project-rows">
            {rows.map((row, index) => {
              const check = checks[index]
              const error = check && !check.ok ? check.error : null
              const branch = branchLabel(check?.git_head ?? null)
              const trust = trustOf(row, check)
              const bringsCommands = Boolean(check?.ok && (check.has_hooks || check.has_mcp))
              return (
                <li key={row.path} className={cn('create-project-row', error && 'is-invalid')} data-testid="create-project-row">
                  <span className="create-project-state" aria-hidden="true">
                    {!check ? <LoaderCircle size={14} className="motion-safe:animate-spin" /> : error ? <CircleAlert size={14} /> : <Check size={14} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder size={13} aria-hidden="true" className="shrink-0 text-[var(--text-subtle)]" />
                      <span className="truncate text-[13px] font-medium text-[var(--text)]">{baseName(row.path)}</span>
                      {index === 0 && <span className="create-project-primary">{t('createProject.primary')}</span>}
                      {branch && <span className="project-branch">{branch}</span>}
                    </span>
                    <span className="create-project-path" title={row.path}>{shortPath(row.path)}</span>
                    {error && (
                      <span className="create-project-error" role="alert">
                        {t(ERROR_KEYS[error.code] ?? 'createProject.error.notFound', { project: error.project_name ?? '' })}
                      </span>
                    )}
                    {!error && check?.trust_state === 'trusted' && (
                      <span className="create-project-trusted" data-testid="create-project-already-trusted">{t('createProject.alreadyTrusted')}</span>
                    )}
                    {!error && bringsCommands && check?.trust_state !== 'trusted' && (
                      <span className="create-project-commands" data-testid="create-project-commands">
                        <CircleAlert size={12} aria-hidden="true" /> {t('createProject.bringsCommands')}
                      </span>
                    )}
                  </span>
                  <label className="create-project-trust" data-on={trust || undefined}>
                    <input type="checkbox" className="create-project-switch" checked={trust} onChange={(event) => setRows((current) => current.map((item, i) => (i === index ? { ...item, trust: event.target.checked } : item)))} />
                    <span>{t('createProject.trust')}</span>
                  </label>
                  {index > 0 && (
                    <button type="button" className="create-project-icon" onClick={() => makePrimary(index)} aria-label={t('createProject.makePrimary')} title={t('createProject.makePrimary')}>
                      <ArrowUp size={13} aria-hidden="true" />
                    </button>
                  )}
                  <button type="button" className="create-project-icon" onClick={() => setRows((current) => current.filter((_, i) => i !== index))} aria-label={t('createProject.remove')} title={t('createProject.remove')}>
                    <X size={13} aria-hidden="true" />
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="create-project-trust-note">
            <ShieldCheck size={13} aria-hidden="true" /> {t('createProject.trustExplain')}
          </p>
        </section>

        <p className="create-project-summary" aria-live="polite" data-testid="create-project-summary"><FolderPlus size={14} aria-hidden="true" /><span>{summary}</span></p>
        <DialogFooter>
          <button type="button" className="btn btn-secondary" disabled={creating} onClick={close}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={!canCreate} onClick={() => void create()} data-testid="create-project-submit">
            {creating ? <LoaderCircle size={14} className="motion-safe:animate-spin" aria-hidden="true" /> : <FolderPlus size={14} aria-hidden="true" />} {t('createProject.create')}
          </button>
        </DialogFooter>
        {folderDialog}
      </DialogContent>
    </Dialog>
  )
}

/** La ruta sin el principio cuando es larga: lo que distingue una carpeta es su final. */
function shortPath(path: string): string {
  const separator = path.includes('\\') ? '\\' : '/'
  const parts = path.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 3) return path
  return `…${separator}${parts.slice(-3).join(separator)}`
}
