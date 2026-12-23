import { memo, useMemo } from 'react'
import {
  ArrowLeftRight,
  ChevronsLeft,
  CircleHelp,
  ExternalLink,
  GitBranch,
  LoaderCircle,
  MoreHorizontal,
  PanelRight,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu'
import { projectDisplayName } from '../projects/workspaceModel'
import { cn } from '../../lib/utils'
import type { PaneSession } from './usePaneSession'
import { RinariAvatar } from '../rinari/RinariAvatar'
import { TitleSwap } from '../../components/TitleSwap'
import { pendingLabel } from './paneDigest'
import { interventionsOf, paneFace, paneStatusHint, paneStatusKey, paneTitle, unreadLabel } from './paneState'

export interface PaneHeaderProps {
  session: PaneSession
  focused: boolean
  sharedRoot: boolean
  workspaceVisible: boolean
  canMoveLeft: boolean
  canMoveRight: boolean
  onToggleWorkspace: () => void
  onOpenSingle: () => void
  onMoveLeft: () => void
  onMoveRight: () => void
  onRemove: () => void
  onCollapse: () => void
}

/**
 * Header local de un panel: la cara de Rinari (su estado), identidad del
 * proyecto/chat, rama, no leídos, plegar, panel lateral y un menú corto
 * (vista única, mover, quitar del board). No edita modelo, modo,
 * razonamiento ni permisos: eso pertenece al Composer de la sesión. Es más
 * compacto que la barra superior y nunca la sustituye.
 */
function PaneHeader({
  session,
  focused,
  sharedRoot,
  workspaceVisible,
  canMoveLeft,
  canMoveRight,
  onToggleWorkspace,
  onOpenSingle,
  onMoveLeft,
  onMoveRight,
  onRemove,
  onCollapse,
}: PaneHeaderProps) {
  const { t } = useI18n()
  const { record, project, projectRoot, gitError, status } = session
  const statusLabel = t(paneStatusKey(status))
  const face = useMemo(() => paneFace(status.kind, session.timelines), [status.kind, session.timelines])
  const title = paneTitle(record, t)
  const projectName = project?.name ?? projectRoot
  const interventions = interventionsOf(status)
  // Without its Rinari, a turn that was running is not said to be.
  const busy = session.busy && status.availability !== 'disconnected'

  return (
    <header className={cn('pane-header', focused && 'is-focused')} data-testid="pane-header">
      <RinariAvatar state={face} size={28} className="pane-header-face" />
      <div className="pane-header-identity">
        <TitleSwap className="pane-header-title" sessionId={record?.id ?? null} text={title} />
        {projectName && (
          <span
            className="pane-header-project"
            title={projectRoot ?? projectName}
          >
            <GitBranch size={11} aria-hidden="true" />
            <span className="truncate">{projectDisplayName(projectName)}</span>
            {gitError && <span className="text-[var(--warning)]">· {t('project.gitMissing')}</span>}
          </span>
        )}
        {sharedRoot && (
          <span className="pane-header-shared" title={t('board.pane.projectSharedHint')}>{t('board.pane.projectShared')}</span>
        )}
        <span
          role="status"
          data-testid="pane-status"
          data-kind={status.kind}
          className="pane-header-status"
          title={paneStatusHint(session, t)}
        >
          {statusLabel}
        </span>
        {status.unread && (
          <span
            className="pane-header-new"
            data-testid="pane-unread"
            aria-label={unreadLabel(status, t)}
            title={unreadLabel(status, t)}
          >
            {t('board.status.new')}{(status.unreadResultCount ?? 0) > 1 ? ` · ${status.unreadResultCount}` : ''}
          </span>
        )}
      </div>
      <div className="pane-header-controls">
        {busy && (
          <span role="status" aria-label={t('sidebar.sessionWorking')} title={t('sidebar.sessionWorking')} className="pane-header-busy">
            <LoaderCircle size={14} aria-hidden="true" className="motion-safe:animate-spin" />
          </span>
        )}
        {interventions > 0 && (
          <span className="pane-header-badge" role="status" aria-label={pendingLabel(t, interventions)} title={pendingLabel(t, interventions)}>
            {status.pendingApprovals > 0 ? <ShieldAlert size={12} aria-hidden="true" /> : <CircleHelp size={12} aria-hidden="true" />}
            {interventions}
          </span>
        )}
        <button
          type="button"
          aria-label={t('board.pane.collapse')}
          title={t('board.pane.collapse')}
          onClick={onCollapse}
          className="pane-header-icon"
        >
          <ChevronsLeft size={15} />
        </button>
        <button
          type="button"
          aria-pressed={workspaceVisible}
          aria-label={t('board.pane.toggleWorkspace')}
          title={t('board.pane.toggleWorkspace')}
          onClick={onToggleWorkspace}
          className={cn('pane-header-icon', workspaceVisible && 'is-active')}
        >
          <PanelRight size={15} />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={t('board.pane.menu')} title={t('board.pane.menu')} className="pane-header-icon">
              <MoreHorizontal size={15} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={onOpenSingle}><ExternalLink size={13} /> {t('board.pane.openSingle')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!canMoveLeft} onSelect={onMoveLeft}><ArrowLeftRight size={13} /> {t('board.pane.moveLeft')}</DropdownMenuItem>
            <DropdownMenuItem disabled={!canMoveRight} onSelect={onMoveRight}><ArrowLeftRight size={13} /> {t('board.pane.moveRight')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onRemove}><X size={13} /> {t('board.pane.remove')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}

export default memo(PaneHeader)
