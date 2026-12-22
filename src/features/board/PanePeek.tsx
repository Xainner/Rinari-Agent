import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import { ArrowRight, CircleHelp, ShieldAlert } from 'lucide-react'
import { RinariAvatar, type RinariState } from '../rinari/RinariAvatar'
import { useI18n } from '../../i18n'
import { plainExcerpt } from '../../services/notificationText'
import type { PendingApproval } from '../../types'
import { ApprovalActions, ScheduledRunContext, approvalCard, scheduledRunOf } from '../activity/ApprovalActions'
import { approvalCopy, approvalCovers, approvalStep } from '../activity/approvalCopy'
import type { PaneSession } from './usePaneSession'
import type { PaneDigest } from './paneDigest'

/** Pausa antes de abrir el vistazo: pasar de largo no lo abre (plan-boards B.2). */
export const PEEK_OPEN_DELAY_MS = 300
/** Margen para cruzar del panel a la tarjeta sin que se cierre. */
const PEEK_CLOSE_GRACE_MS = 140

/**
 * Abrir y cerrar el vistazo de un panel plegado: al pasar el ratón tras una
 * pausa, se queda mientras el ratón esté encima (del panel o de la tarjeta) y
 * se cierra con Esc. Con teclado, Espacio sobre el panel lo abre.
 */
export function usePeek() {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | null>(null)
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  const enter = useCallback(() => {
    clear()
    timer.current = window.setTimeout(() => setOpen(true), PEEK_OPEN_DELAY_MS)
  }, [])
  const leave = useCallback(() => {
    clear()
    timer.current = window.setTimeout(() => setOpen(false), PEEK_CLOSE_GRACE_MS)
  }, [])
  const show = useCallback(() => { clear(); setOpen(true) }, [])
  const hide = useCallback(() => { clear(); setOpen(false) }, [])
  return { open, setOpen, enter, leave, show, hide }
}

const quickButton = (decision: string) => `pane-needs-button${decision === 'allow_once' ? ' is-primary' : ''}`

/** Una solicitud sin desplegar el panel: dice y ofrece lo mismo que su tarjeta en la conversación. */
function QuickApproval({ session, approval }: { session: PaneSession; approval: PendingApproval }) {
  const { t } = useI18n()
  const card = approvalCard(approval)
  const copy = approvalCopy(card, t)
  const covers = approvalCovers(card, t)
  const step = approvalStep(copy)
  return (
    <div className="pane-needs" data-kind="approval">
      <p className="pane-needs-text" title={step}><ShieldAlert size={12} aria-hidden="true" /><span>{step}</span></p>
      {copy.note && <p className="pane-needs-note is-warning">{copy.note}</p>}
      {covers && <p className="pane-needs-note">{covers}</p>}
      <div className="pane-needs-actions">
        <ScheduledRunContext.Provider value={scheduledRunOf(session.timelines[approval.turn_id ?? ''])}>
          <ApprovalActions item={card} disabled={approval.status === 'resolving'} onResolve={session.resolveApproval} buttonClass={quickButton} />
        </ScheduledRunContext.Provider>
      </div>
    </div>
  )
}

/**
 * Whether the pane shows something to answer: also a request being answered,
 * until it is settled, and never one whose Rinari cannot hear the answer.
 */
export function asksHere({ status, approvals }: Pick<PaneSession, 'status' | 'approvals'>): boolean {
  return status.availability !== 'disconnected' && (approvals.length > 0 || (status.pendingQuestions ?? 0) > 0)
}

/** Botones para lo que el panel te pide, sin desplegarlo: contestar una solicitud, o ir a responder. */
export function NeedsYouActions({ session, onAnswer }: { session: PaneSession; onAnswer: () => void }) {
  const { t } = useI18n()
  if (!asksHere(session)) return null
  // The one being answered stays until it is settled: the next one does not take its place under the click.
  const approval = session.approvals[0]
  if (approval) return <QuickApproval key={approval.approval_id} session={session} approval={approval} />
  return (
    <div className="pane-needs" data-kind="question">
      <p className="pane-needs-text"><CircleHelp size={12} aria-hidden="true" /><span>{t('board.column.question')}</span></p>
      <div className="pane-needs-actions">
        <button type="button" className="pane-needs-button is-primary" onClick={onAnswer}>{t('board.column.answer')}</button>
      </div>
    </div>
  )
}

/**
 * Tarjeta flotante sobre un panel plegado (columna o tira): en qué quedó el
 * turno con «Ver todo», el paso y la acción del momento, y lo que te pide,
 * resoluble ahí mismo.
 */
export function PanePeek({
  title,
  face,
  session,
  digest,
  statusHint,
  peek,
  anchor,
  onAnswer,
  onSeeAll,
}: {
  title: string
  face?: RinariState
  session: PaneSession
  digest: PaneDigest
  /** What its state says, for when the turn has nothing of its own to show. */
  statusHint: string
  peek: ReturnType<typeof usePeek>
  anchor: ReactNode
  onAnswer: () => void
  onSeeAll: () => void
}) {
  const { t } = useI18n()
  const { kind } = session.status
  const nothing = digest.live || kind === 'idle' ? t('board.peek.noResponse') : kind === 'done' ? t('board.result.summaryEmpty') : statusHint
  return (
    <PopoverPrimitive.Root open={peek.open} onOpenChange={peek.setOpen}>
      <PopoverPrimitive.Anchor asChild>{anchor}</PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          // El vistazo no roba el foco al abrirse con el ratón; Esc lo cierra.
          onOpenAutoFocus={(event) => event.preventDefault()}
          onPointerEnter={peek.show}
          onPointerLeave={peek.leave}
          aria-label={t('board.peek.label', { title })}
          className="pane-peek r-pop z-50"
          data-testid="pane-peek"
        >
          <div className="pane-peek-head">
            {face && <RinariAvatar state={face} size={24} />}
            <p className="pane-peek-title">{title}</p>
          </div>
          {(digest.steps?.current || digest.action) && (
            <p className="pane-peek-now">
              {digest.steps?.current && <span>{digest.steps.current} · {t('board.column.step', { n: digest.steps.index + 1, total: digest.steps.total })}</span>}
              {digest.action && <span className="pane-peek-action">{digest.action}</span>}
            </p>
          )}
          <NeedsYouActions session={session} onAnswer={() => { peek.hide(); onAnswer() }} />
          <div className="pane-peek-response">
            {digest.cause && <p data-kind={kind}>{digest.cause}</p>}
            {digest.answer && <p>{plainExcerpt(digest.answer, 600)}</p>}
            {!digest.cause && !digest.answer && !(digest.live && digest.previous) && <p className="pane-peek-empty">{nothing}</p>}
            {digest.previous && (
              <>
                <p className="pane-peek-before">{t('board.peek.previous')}</p>
                <p>{plainExcerpt(digest.previous, 600)}</p>
              </>
            )}
          </div>
          <button type="button" className="pane-peek-all" onClick={() => { peek.hide(); onSeeAll() }}>{kind === 'failed' ? t('board.peek.seeFailure') : t('board.peek.seeAll')} <ArrowRight size={12} aria-hidden="true" /></button>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
