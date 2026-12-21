import { Pencil, Send, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { commandMessage, type PresenceReply } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import { replyMeta, replyTitle } from './autonomy'

/**
 * Una respuesta que Rinari propuso (plan 0.4.6 §11.2), en «Te espera»: a quién
 * y qué le escribieron, su respuesta tal cual saldrá, y Enviar, Cambiar o
 * Descartar. Aprobada, espera en cola hasta que ella empieza a enviarla, y
 * solo entonces dice que la está enviando.
 */
export function ProposalCard({ proposal }: { proposal: PresenceReply }) {
  const { t } = useI18n()
  const resolve = usePresenceStore((state) => state.resolveProposal)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(proposal.text)
  const [busy, setBusy] = useState(false)
  const pending = proposal.status === 'pending'

  const act = async (action: 'send' | 'discard', text?: string) => {
    if (action === 'send' && text !== undefined && !text.trim()) {
      toast.error(t('presence.replies.empty'))
      return
    }
    setBusy(true)
    try {
      await resolve(proposal.id, action, text !== undefined && text !== proposal.text ? text.trim() : undefined)
      toast.success(t(action === 'send' ? 'presence.replies.approved' : 'presence.replies.discarded'))
      setEditing(false)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="presence-card presence-proposal" data-static="true" data-tone={pending ? 'warning' : 'live'} data-testid="presence-proposal">
      <span className="presence-card-dot" aria-hidden="true" />
      <span className="presence-card-text">
        <b title={replyTitle(proposal, t, 'proposal')}>{replyTitle(proposal, t, 'proposal')}</b>
        {proposal.incoming ? <span title={proposal.incoming}>{t('presence.replies.incoming', { text: proposal.incoming })}</span> : null}
        {editing ? (
          <textarea
            className="field-input presence-proposal-edit"
            value={draft}
            rows={3}
            maxLength={4000}
            aria-label={t('presence.replies.edit')}
            disabled={busy}
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void act('send', draft)
              if (event.key === 'Escape') { setEditing(false); setDraft(proposal.text) }
            }}
            data-testid="presence-proposal-edit"
          />
        ) : (
          <q className="presence-proposal-text" data-testid="presence-proposal-text">{proposal.text}</q>
        )}
        {!pending && <span data-testid="presence-proposal-status">{t(proposal.status === 'sending' ? 'presence.replies.sending' : 'presence.replies.queued')}</span>}
      </span>
      {pending && (
        <div className="presence-proposal-actions">
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void act('send', editing ? draft : undefined)} data-testid="presence-proposal-send">
            <Send size={12} aria-hidden="true" />
            {t('presence.replies.send')}
          </button>
          {editing ? (
            <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => { setEditing(false); setDraft(proposal.text) }}>
              {t('presence.messages.cancel')}
            </button>
          ) : (
            <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setEditing(true)} data-testid="presence-proposal-change">
              <Pencil size={12} aria-hidden="true" />
              {t('presence.replies.change')}
            </button>
          )}
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => void act('discard')} data-testid="presence-proposal-discard">
            <X size={12} aria-hidden="true" />
            {t('presence.replies.discard')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Una respuesta que salió (o no pudo salir), en «Mensajes» de «Su día». */
export function SentReplyCard({ reply }: { reply: PresenceReply }) {
  const { t } = useI18n()
  return (
    <div className="presence-card" data-static="true" data-tone={reply.status === 'failed' ? 'warning' : 'calm'} data-testid="presence-reply">
      <span className="presence-card-dot" aria-hidden="true" />
      <span className="presence-card-text">
        <b title={reply.text}>{replyTitle(reply, t, 'sent')}: «{reply.text}»</b>
        <span>{replyMeta(reply, t)}</span>
      </span>
    </div>
  )
}
