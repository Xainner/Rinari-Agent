import { useMemo } from 'react'
import { CheckCheck, CircleHelp, Columns3, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { useBoardStore } from '../../stores/board'
import { useBoardStatusStore } from '../../stores/boardStatus'
import { useBoardAttentionStore, unreadTurnIds } from '../../stores/boardAttention'
import type { PaneStatus } from '../engine/sessionSelectors'
import { switchToProfileOf } from '../profiles/useProfileWorkspace'
import { markAllBoardResultsRead, revealBoardAttention } from './boardCommands'
import { paneStatusKey, unreadLabel } from './paneState'
import { paneProfile, useBoardCounts, useProfilePanes } from './profilePanes'

export interface BoardAttentionSectionProps {
  labelFor: (sessionId: string) => string
  goBoard: () => void
  /** Se eligió una fila: el centro de notificaciones se cierra. */
  onNavigate: () => void
}

interface AttentionRow {
  sessionId: string
  label: string
  status: PaneStatus
  /** Requests and questions waiting for an answer; `null`, it does not ask for any. */
  waiting: number | null
  /** The turn to go to: the one that waits, or the first result to read. */
  turnId: string | undefined
  /** The profile to switch to first: set for a pane that is not on screen. */
  profileId: string | null
}

/**
 * Sección Boards del centro de notificaciones: pendientes del board
 * (resultados sin leer, intervenciones, mensajes de pares) con navegación
 * exacta. Se deriva en vivo del estado de los paneles; lo conocido de uno cuyo
 * Rinari no contesta sigue aquí, con su estado al lado.
 *
 * The bell counts every profile and leaves the panes to this section, so one of
 * another profile is listed too, after the visible ones: going to it switches
 * to its profile first. «Marcar todos» only covers the board on screen.
 */
export default function BoardAttentionSection({ labelFor, goBoard, onNavigate }: BoardAttentionSectionProps) {
  const { t } = useI18n()
  const byPane = useBoardStatusStore((state) => state.byPane)
  const sessions = useBoardAttentionStore((state) => state.sessions)
  const panes = useBoardStore((state) => state.panes)
  const shown = useProfilePanes()
  const counts = useBoardCounts(shown)
  const rows = useMemo<AttentionRow[]>(() => {
    const seen = new Set<string>()
    const out: AttentionRow[] = []
    const visible = new Set(shown)
    for (const pane of [...shown, ...panes.filter((item) => !visible.has(item))]) {
      const status = byPane[pane.paneId]
      if (!status || seen.has(pane.sessionId)) continue
      seen.add(pane.sessionId)
      const requests = status.pendingApprovals + (status.pendingQuestions ?? 0)
      const waiting = status.kind === 'needs_you' || (status.availability === 'disconnected' && requests > 0) ? requests : null
      if (!status.unread && waiting === null) continue
      const unread = status.unread ? unreadTurnIds(sessions[pane.sessionId])[0] : undefined
      out.push({
        sessionId: pane.sessionId,
        label: labelFor(pane.sessionId),
        status,
        waiting,
        // What waits for an answer goes before an old result.
        turnId: (waiting === null ? unread : undefined) ?? status.turnId ?? unread,
        profileId: visible.has(pane) ? null : paneProfile(pane),
      })
    }
    return out
  }, [panes, shown, byPane, sessions, labelFor])

  function go(row: AttentionRow) {
    onNavigate()
    const reveal = () => revealBoardAttention({ sessionId: row.sessionId, turnId: row.turnId, waiting: row.waiting !== null }, { goBoard })
    if (row.profileId === null) reveal()
    else void switchToProfileOf(row.profileId, false).then(reveal).catch((error) => toast.error(commandMessage(error)))
  }

  // Como cualquier otro módulo de la campana: sin pendientes, no ocupa sitio.
  if (rows.length === 0) return null
  return (
    <section aria-label={t('board.attention.title')} className="border-t border-[var(--border)] pt-2">
      <div className="flex items-center justify-between px-1 pb-1.5">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-[var(--text-subtle)] uppercase"><Columns3 size={12} aria-hidden="true" /> {t('board.attention.title')}</span>
        {counts.unreadResultPaneCount > 0 && (
          <button type="button" className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-2)] hover:underline" onClick={() => markAllBoardResultsRead()}>
            <CheckCheck size={12} aria-hidden="true" /> {t('board.attention.markAll')}
          </button>
        )}
      </div>
      {(
        <ul className="space-y-1" aria-label={t('board.attention.title')}>
          {rows.map((row) => (
            <li key={row.sessionId}>
              <button
                type="button"
                onClick={() => go(row)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-[var(--bg-hover)]"
              >
                <span className="min-w-0 flex-1 truncate text-[var(--text)]">{row.label}</span>
                {row.status.availability === 'disconnected' && <span className="shrink-0 text-[11px] text-[var(--text-subtle)]">{t(paneStatusKey(row.status))}</span>}
                {row.waiting !== null && (
                  <span className="inline-flex items-center gap-1 text-[var(--warning)]" title={t('board.attention.interventions')}>
                    {row.status.pendingApprovals > 0 || !row.status.pendingQuestions ? <ShieldAlert size={12} aria-hidden="true" /> : <CircleHelp size={12} aria-hidden="true" />}
                    {row.waiting > 0 ? row.waiting : null}
                  </span>
                )}
                {row.status.unread && (
                  <span className="rounded-full bg-[color-mix(in_srgb,var(--success,#3fbf7f)_20%,transparent)] px-1.5 text-[10px] font-bold text-[var(--success,#3fbf7f)]" title={unreadLabel(row.status, t)}>
                    {row.status.unreadResultCount ?? t('board.status.new')}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
