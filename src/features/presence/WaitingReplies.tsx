import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { useI18n } from '../../i18n'
import type { PendingApproval } from '../../types'
import { useEngineCommands, useOptionalRuntimeStore } from '../engine/EngineContext'
import { useSessionApprovals } from '../engine/sessionSelectors'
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
  if (approvals.length === 0 && questions.length === 0) return null
  return (
    <div className="presence-replies-inline" data-testid="presence-waiting-replies" data-session-id={sessionId}>
      {approvals.map((approval) => (
        <WaitingApproval key={approval.approval_id} approval={approval} onResolve={resolveApproval} />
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
  const decide = (decision: 'deny' | 'allow_once') => {
    setSent(true)
    void onResolve(approval.approval_id, decision).finally(() => setSent(false))
  }
  return (
    <div className="presence-approval" data-testid="presence-waiting-approval" data-approval={approval.approval_id}>
      <div className="presence-approval-head">
        <ShieldAlert size={14} aria-hidden="true" />
        <span>
          <b>{approval.description || approval.capability}</b>
          {approval.target && <span>{approval.target}</span>}
        </span>
      </div>
      <div className="presence-approval-actions">
        <button type="button" className="btn btn-sm" disabled={resolving} onClick={() => decide('deny')} data-testid="presence-approval-deny">
          {t('approval.choice.deny')}
        </button>
        <button type="button" className="btn btn-sm btn-primary" disabled={resolving} onClick={() => decide('allow_once')} data-testid="presence-approval-allow">
          {t('approval.choice.once')}
        </button>
      </div>
    </div>
  )
}
