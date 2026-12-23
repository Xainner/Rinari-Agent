import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { useI18n } from '../../i18n'
import type { PendingApproval } from '../../types'
import { ApprovalActions, ScheduledRunContext, approvalCard, scheduledRunOf } from '../activity/ApprovalActions'
import { approvalCovers } from '../activity/approvalCopy'
import { useEngineCommands, useOptionalRuntimeStore } from '../engine/EngineContext'
import { useSessionApprovals, useSessionTimelines } from '../engine/sessionSelectors'
import { QuestionCard } from '../questions/Questions'
import { usePendingQuestions } from '../questions/usePendingQuestions'

/**
 * Responder desde su panel a lo que espera (plan 0.4.6 §11.1): la aprobación
 * de un chat se permite o se niega aquí, y su pregunta se contesta aquí, sin
 * abrir el chat. Lo demás sigue en la fila, que abre la conversación.
 */
export default function WaitingReplies({ sessionId }: { sessionId: string }) {
  // Sin Engine encima (pruebas aisladas del panel) no hay nada que contestar.
  return useOptionalRuntimeStore() ? <Replies sessionId={sessionId} /> : null
}

function Replies({ sessionId }: { sessionId: string }) {
  const { runtime, resolveApproval } = useEngineCommands()
  const approvals = useSessionApprovals(runtime, sessionId).filter((item) => item.status !== 'expired')
  const questions = usePendingQuestions(sessionId)
  const turns = useSessionTimelines(runtime, sessionId)
  if (approvals.length === 0 && questions.length === 0) return null
  return (
    <div className="presence-replies-inline" data-testid="presence-waiting-replies" data-session-id={sessionId}>
      {approvals.map((approval) => (
        <ScheduledRunContext.Provider key={approval.approval_id} value={scheduledRunOf(turns[approval.turn_id ?? ''])}>
          <WaitingApproval approval={approval} onResolve={resolveApproval} />
        </ScheduledRunContext.Provider>
      ))}
      {questions.map((request) => (
        <QuestionCard key={request.request_id} request={request} onResolved={() => undefined} />
      ))}
    </div>
  )
}

function WaitingApproval({ approval, onResolve }: { approval: PendingApproval; onResolve: (id: string, decision: string) => Promise<void> }) {
  const { t } = useI18n()
  // One decision per approval: it leaves the list when the Engine says it was resolved.
  const [sent, setSent] = useState(false)
  const resolving = sent || approval.status === 'resolving'
  const decide = (id: string, decision: string) => {
    setSent(true)
    void onResolve(id, decision).finally(() => setSent(false))
  }
  const card = approvalCard(approval)
  const covers = approvalCovers(card, t)
  return (
    <div className="presence-approval" data-testid="presence-waiting-approval" data-approval={approval.approval_id}>
      <div className="presence-approval-head">
        <ShieldAlert size={14} aria-hidden="true" />
        <span>
          <b>{approval.description || approval.capability}</b>
          {approval.target && <span>{approval.target}</span>}
        </span>
      </div>
      {covers && <p className="text-[11px] text-[var(--text-subtle)]">{covers}</p>}
      <div className="presence-approval-actions">
        {/* The same answers as its card in the conversation, the lasting ones too. */}
        <ApprovalActions item={card} disabled={resolving} onResolve={decide} buttonClass={(decision) => decision === 'allow_once' ? 'btn btn-sm btn-primary' : 'btn btn-sm'} />
      </div>
    </div>
  )
}
