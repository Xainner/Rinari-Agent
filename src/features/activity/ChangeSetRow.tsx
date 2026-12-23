import { ChevronDown, FileDiff, Info, RotateCcw, ShieldAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { hasTranslation, useI18n, type I18nKey } from '../../i18n'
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
import { commandMessage, engineApi, type TurnChangedFile, type TurnUndoPreview } from '../../services/engine'
import { engineOfSession } from '../../platform/environments'
import type { ChangeSetTimelineItem } from './types'
import { changeSetPresentation, hasPartialCoverage } from './changeSetPresentation'

/** Tono del chip de cada tipo de cambio. */
export const KIND_TONE: Record<TurnChangedFile['kind'], string | undefined> = {
  created: 'success',
  modified: 'accent',
  deleted: 'danger',
  renamed: undefined,
}

/** Con más archivos que estos (y alguno más), la lista enseña los primeros y «Ver los N restantes» (#99.4). */
const FILES_SHOWN = 5

const STATUS_KEY: Partial<Record<string, I18nKey>> = {
  undone: 'changes.card.undone',
  partially_undone: 'changes.card.partiallyUndone',
  conflicted: 'changes.card.conflicted',
}

/** El nombre del archivo primero y su carpeta después, en gris: en un panel estrecho se lee lo que importa. */
export function FilePath({ file }: { file: Pick<TurnChangedFile, 'path' | 'previous_path' | 'kind'> }) {
  if (file.previous_path && file.kind === 'renamed') {
    return <span className="turn-changes-path">{`${file.previous_path} → ${file.path}`}</span>
  }
  const slash = file.path.lastIndexOf('/')
  const name = slash >= 0 ? file.path.slice(slash + 1) : file.path
  const folder = slash >= 0 ? file.path.slice(0, slash) : ''
  return (
    <span className="turn-changes-path">
      <span className="turn-changes-name">{name}</span>
      {folder && <span className="turn-changes-dir">{folder}</span>}
    </span>
  )
}

/**
 * «Deshacer» los cambios de un turno: enseña antes qué se restaura y, si algún
 * archivo cambió después, ofrece deshacer solo los seguros. Lo usan el Resumen
 * y la vista Cambios. The turn is of `sessionId`, and is undone where that
 * conversation lives: next to it there can be one of another environment.
 */
export function useTurnUndo(turnId: string | null, sessionId?: string): { working: boolean; prepare: () => void; dialog: ReactNode } {
  const { t } = useI18n()
  const engine = engineOfSession(sessionId) ?? undefined
  const [preview, setPreview] = useState<TurnUndoPreview | null>(null)
  const [working, setWorking] = useState(false)

  async function prepare() {
    if (!turnId) return
    setWorking(true)
    try {
      setPreview(await engineApi.previewTurnUndo(turnId, undefined, engine))
    } catch (error) {
      toast.error(commandMessage(error))
    } finally {
      setWorking(false)
    }
  }

  async function undo(safeOnly: boolean) {
    if (!turnId) return
    setWorking(true)
    try {
      const result = await engineApi.undoTurnChanges(turnId, undefined, safeOnly, engine)
      toast.success(t(result.applied.length === 1 ? 'changes.undo.doneOne' : 'changes.undo.done', { n: result.applied.length }))
      window.dispatchEvent(new Event('rinari-workspace-refresh'))
      setPreview(null)
    } catch (error) {
      toast.error(commandMessage(error))
    } finally {
      setWorking(false)
    }
  }

  const conflicts = preview?.conflicts.length ?? 0
  const dialog = (
    <AlertDialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('changes.undo.title')}</AlertDialogTitle>
          <AlertDialogDescription>{conflicts > 0 ? t(conflicts === 1 ? 'changes.undo.conflictsOne' : 'changes.undo.conflicts', { n: conflicts }) : t('changes.undo.safe')}</AlertDialogDescription>
        </AlertDialogHeader>
        {preview && conflicts > 0 && (
          <ul className="turn-changes-conflicts">
            {preview.conflicts.map((conflict) => <li key={conflict.absolute_path}><ShieldAlert size={12} aria-hidden="true" /> {conflict.path} · {hasTranslation(`changes.reason.${conflict.reason}`) ? t(`changes.reason.${conflict.reason}` as I18nKey) : conflict.reason}</li>)}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction disabled={working || (preview?.operations.length ?? 0) === 0} onClick={() => void undo(conflicts > 0)}>
            {conflicts > 0 ? t('changes.undo.safeOnly') : t('changes.card.undo')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
  return { working, prepare: () => void prepare(), dialog }
}

/** Si los cambios de un turno se pueden deshacer ahora: el turno terminó y nada se deshizo todavía. */
export function canUndoTurn(item: ChangeSetTimelineItem, turnActive: boolean): boolean {
  return !turnActive && item.status === 'active' && item.files.length > 0
}

/**
 * Los cambios de un turno en el Resumen (0.4.6, antes una tarjeta en el chat):
 * la lista de archivos con su tipo y su `+/−`, y dos acciones. «Revisar» (o
 * un archivo de la lista) abre la vista Cambios en ese turno, con el diff a
 * color y sin depender de git; «Deshacer» enseña antes qué se restaura.
 */
export function ChangeSetList({ item, turnActive, sessionId, onReview, heading }: {
  item: ChangeSetTimelineItem
  turnActive: boolean
  /** La conversación del turno: se deshace donde vive. */
  sessionId?: string
  /** El título de la lista; por defecto, «N archivos cambiados». */
  heading?: string
  /** Abre la vista Cambios en este turno; con `path`, en ese archivo. Sin él, no se ofrece. */
  onReview?: (path?: string) => void
}) {
  const { t } = useI18n()
  const [allFiles, setAllFiles] = useState(false)
  const undo = useTurnUndo(item.turnId, sessionId)
  if (changeSetPresentation(item) === 'hidden') return null
  const files = item.files
  const folds = files.length > FILES_SHOWN + 1
  const listed = folds && !allFiles ? files.slice(0, FILES_SHOWN) : files
  const statusKey = STATUS_KEY[item.status]
  const label = t(files.length === 1 ? 'changes.card.filesOne' : 'changes.card.files', { n: files.length })
  return (
    <div className="turn-changes" data-testid="turn-changes" data-status={item.status} role="group" aria-label={label}>
      <p className="turn-changes-head">
        <span className="turn-changes-title">{heading ?? label}</span>
        {statusKey && <span className="r-chip turn-changes-status">{t(statusKey)}</span>}
      </p>
      <ul className="turn-changes-files">
        {listed.map((file) => (
          <li key={file.absolute_path}>
            <button type="button" className="turn-changes-file" disabled={!onReview} onClick={() => onReview?.(file.path)} title={t('changes.card.openFile', { path: file.path })} aria-label={t('changes.card.openFile', { path: file.path })}>
              <span className="r-chip turn-changes-kind" data-tone={KIND_TONE[file.kind]}>{t(`changes.kind.${file.kind}`)}</span>
              <FilePath file={file} />
              {file.sensitive && <span className="r-chip turn-changes-kind" data-tone="warning">{t('changes.card.sensitive')}</span>}
              <span className="turn-changes-file-stat">
                {typeof file.additions === 'number' && <span className="is-add">+{file.additions}</span>}
                {typeof file.deletions === 'number' && <span className="is-del">−{file.deletions}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {folds && (
        <button type="button" className="turn-changes-more" aria-expanded={allFiles} onClick={() => setAllFiles((value) => !value)}>
          {allFiles ? t('changes.card.fewer') : t('changes.card.more', { n: files.length - FILES_SHOWN })}
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      )}
      {hasPartialCoverage(item) && (
        <p className="turn-changes-note"><Info size={12} aria-hidden="true" /> {t('changes.card.partial')}</p>
      )}
      <div className="turn-changes-actions">
        <button type="button" className="btn btn-secondary btn-xs" disabled={!onReview} onClick={() => onReview?.()}>
          <FileDiff size={12} aria-hidden="true" /> {t('changes.card.review')}
        </button>
        <button type="button" className="btn btn-ghost btn-xs" disabled={undo.working || !canUndoTurn(item, turnActive)} onClick={undo.prepare}>
          <RotateCcw size={12} aria-hidden="true" /> {t('changes.card.undo')}
        </button>
      </div>
      {undo.dialog}
    </div>
  )
}
