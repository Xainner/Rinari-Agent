import { memo } from 'react'
import { CheckCheck, ChevronsLeftRight, ChevronsRightLeft, Crosshair, ListCollapse, MoreHorizontal, PanelsTopLeft, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { useConfirm } from '../../components/ui/useConfirm'
import { useBoardStore } from '../../stores/board'
import { useBoardCounts, useProfilePanes } from './profilePanes'
import { cn } from '../../lib/utils'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu'
import {
  askedPanes,
  collapseAllPanes,
  collapseFinishedPanes,
  expandAllPanes,
  markAllBoardResultsRead,
  removeAskedPanes,
  toggleFocusMode,
  toggleFitToView,
} from './boardCommands'

export interface BoardToolbarProps {
  onAddPane: () => void
}

/**
 * Barra del board (plan-boards B.4.3): a la vista, los contadores por
 * categoría (sesiones, no suma de badges), «Ajustar a la vista» y «Añadir
 * panel»; el resto de acciones masivas en el menú «⋯». No monta el
 * controlador de avisos ni decide lecturas: solo despacha comandos. Que
 * aparezca un contador nunca cambia la altura de la barra (`boards-fit`).
 */
function BoardToolbar({ onAddPane }: BoardToolbarProps) {
  const { t } = useI18n()
  const panes = useProfilePanes()
  const paneCount = panes.length
  const focusMode = useBoardStore((state) => state.focusMode)
  const fitToView = useBoardStore((state) => state.fitToView)
  const allCollapsed = panes.length > 0 && panes.every((pane) => pane.collapsed)
  const anyCollapsed = panes.some((pane) => pane.collapsed)
  const counts = useBoardCounts(panes)
  const confirm = useConfirm()

  function collapseFinished() {
    const result = collapseFinishedPanes()
    if (result.outcome === 'focus-mode') toast.info(t('board.toolbar.collapseFinishedFocusMode'))
    else if (result.outcome === 'nothing') toast.info(t('board.toolbar.nothingToCollapse'))
    else toast.success(result.count === 1 ? t('board.toolbar.collapsedFinishedOne') : t('board.toolbar.collapsedFinished', { n: result.count }))
  }

  // Vaciar el board no toca las conversaciones, pero la disposición no se
  // puede deshacer: se confirma con el diálogo de la app. The answer is about
  // the panes there were when it was asked: a pane can arrive, and the profile
  // can change (the CLI switches it too), with the dialog open.
  async function removeAll() {
    const asked = askedPanes()
    const n = asked.paneIds.length
    const ok = await confirm.ask({
      title: n === 1 ? t('board.toolbar.removeAllConfirmTitleOne') : t('board.toolbar.removeAllConfirmTitle', { n }),
      body: t('board.toolbar.removeAllConfirmBody'),
      confirmLabel: t('board.toolbar.removeAll'),
      cancelLabel: t('common.cancel'),
    })
    if (ok && !removeAskedPanes(asked)) toast.info(t('board.toolbar.removeAllOtherProfile'))
  }

  return (
    <div className="board-toolbar" role="toolbar" aria-label={t('board.toolbar.label')} data-testid="board-toolbar">
      <div className="board-toolbar-counts">
        <span className="board-toolbar-count">{paneCount === 1 ? t('board.toolbar.countOne') : t('board.toolbar.count', { n: paneCount })}</span>
        {counts.workingPaneCount > 0 && <span className="board-toolbar-count is-working" data-testid="count-working">{t('board.toolbar.working', { n: counts.workingPaneCount })}</span>}
        {counts.needsYouPaneCount > 0 && <span className="board-toolbar-count is-needs-you" data-testid="count-needs-you">{counts.needsYouPaneCount === 1 ? t('board.toolbar.needsYouOne') : t('board.toolbar.needsYou', { n: counts.needsYouPaneCount })}</span>}
        {counts.unreadResultPaneCount > 0 && <span className="board-toolbar-count is-unread" data-testid="count-unread">{t('board.toolbar.unread', { n: counts.unreadResultPaneCount })}</span>}
      </div>
      <div className="board-toolbar-actions">
        {focusMode && (
          // En modo foco queda a la vista para poder salir de un gesto.
          <button type="button" className="board-toolbar-button is-active" aria-pressed onClick={() => toggleFocusMode()} title={t('board.toolbar.focusModeHint')}>
            <Crosshair size={14} aria-hidden="true" /><span>{t('board.toolbar.focusMode')}</span>
          </button>
        )}
        <button type="button" className={cn('board-toolbar-button', fitToView && 'is-active')} aria-pressed={fitToView} aria-label={t('board.toolbar.fitToView')} onClick={toggleFitToView} title={t('board.toolbar.fitToViewHint')}>
          <PanelsTopLeft size={14} aria-hidden="true" /><span>{t('board.toolbar.fitToView')}</span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="board-toolbar-button" aria-label={t('board.toolbar.more')} title={t('board.toolbar.more')}>
              <MoreHorizontal size={14} aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem disabled={paneCount === 0 || focusMode} onSelect={collapseFinished} title={focusMode ? t('board.toolbar.collapseFinishedFocusMode') : t('board.toolbar.collapseFinishedHint')}>
              <ListCollapse size={13} aria-hidden="true" /> {t('board.toolbar.collapseFinished')}
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem checked={focusMode} disabled={paneCount === 0} onCheckedChange={() => toggleFocusMode()} title={t('board.toolbar.focusModeHint')}>
              {t('board.toolbar.focusMode')}
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem disabled={counts.unreadResultPaneCount === 0} onSelect={() => markAllBoardResultsRead()}>
              <CheckCheck size={13} aria-hidden="true" /> {t('board.toolbar.markAllRead')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={paneCount === 0 || allCollapsed} onSelect={collapseAllPanes}>
              <ChevronsRightLeft size={13} aria-hidden="true" /> {t('board.toolbar.collapseAll')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!anyCollapsed} onSelect={expandAllPanes}>
              <ChevronsLeftRight size={13} aria-hidden="true" /> {t('board.toolbar.expandAll')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={paneCount === 0} onSelect={() => void removeAll()} title={t('board.toolbar.removeAllHint')}>
              <X size={13} aria-hidden="true" /> {t('board.toolbar.removeAll')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button type="button" className="board-toolbar-button is-primary" onClick={onAddPane} aria-label={t('board.toolbar.addPane')} title={t('board.toolbar.addPane')}>
          <Plus size={14} aria-hidden="true" /><span>{t('board.toolbar.addPane')}</span>
        </button>
      </div>
      {confirm.dialog}
    </div>
  )
}

export default memo(BoardToolbar)
