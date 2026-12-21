import { Check, Pencil, RotateCcw, SearchCheck, Send, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { commandMessage, type PresenceReply, type PresenceReplyAction } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import { replyMeta, replyNote, replyTitle, sendLabel } from './autonomy'
import { openReplyPage, replyPage, thisEnvironment } from './replyPage'

/** Lo que se dice al decidir una respuesta. */
const DONE = {
  send: 'presence.replies.approved',
  discard: 'presence.replies.discarded',
  mark_sent: 'presence.replies.marked',
} as const

/**
 * Una respuesta que Rinari propuso (plan 0.4.6 §11.2), en «Te espera»: a quién
 * y qué le escribieron, su respuesta tal cual saldrá, y Enviar, Cambiar o
 * Descartar. Aprobada, espera en cola hasta que ella empieza a enviarla, y
 * solo entonces dice que la está enviando.
 *
 * Una que volvió dice por qué, con los mismos botones. Una que no se sabe si
 * salió no se reenvía sola: se comprueba en su conversación y el dueño dice si
 * salió, la manda de nuevo o la descarta.
 */
export function ProposalCard({ proposal }: { proposal: PresenceReply }) {
  const { t } = useI18n()
  const resolve = usePresenceStore((state) => state.resolveProposal)
  const engine = usePresenceStore((state) => state.engine)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(proposal.text)
  const [busy, setBusy] = useState(false)
  const pending = proposal.status === 'pending'
  const unconfirmed = proposal.status === 'unconfirmed'
  const note = replyNote(proposal, t)
  const page = unconfirmed ? replyPage(proposal, engine, thisEnvironment()) : null

  const act = async (action: PresenceReplyAction, text?: string) => {
    if (action === 'send' && text !== undefined && !text.trim()) {
      toast.error(t('presence.replies.empty'))
      return
    }
    setBusy(true)
    try {
      await resolve(proposal.id, action, text !== undefined && text !== proposal.text ? text.trim() : undefined)
      toast.success(t(DONE[action]))
      setEditing(false)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="presence-card presence-proposal" data-static="true" data-tone={pending || unconfirmed ? 'warning' : 'live'} data-status={proposal.status} data-testid="presence-proposal">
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
        {note
          ? <span className="presence-proposal-note" data-testid="presence-proposal-status">{note}</span>
          : !pending && <span data-testid="presence-proposal-status">{t(proposal.status === 'sending' ? 'presence.replies.sending' : 'presence.replies.queued')}</span>}
      </span>
      {unconfirmed && (
        <div className="presence-proposal-actions">
          {page && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              title={t('presence.replies.checkHint')}
              onClick={() => void openReplyPage(page).catch((err) => toast.error(commandMessage(err)))}
              data-testid="presence-proposal-check"
            >
              <SearchCheck size={12} aria-hidden="true" />
              {t('presence.replies.check')}
            </button>
          )}
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => void act('mark_sent')} data-testid="presence-proposal-mark-sent">
            <Check size={12} aria-hidden="true" />
            {t('presence.replies.markSent')}
          </button>
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => void act('send')} data-testid="presence-proposal-send-again">
            <RotateCcw size={12} aria-hidden="true" />
            {t('presence.replies.sendAgain')}
          </button>
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => void act('discard')} data-testid="presence-proposal-discard">
            <X size={12} aria-hidden="true" />
            {t('presence.replies.discard')}
          </button>
        </div>
      )}
      {pending && (
        <div className="presence-proposal-actions">
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void act('send', editing ? draft : undefined)} data-testid="presence-proposal-send">
            <Send size={12} aria-hidden="true" />
            {sendLabel(proposal, t)}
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
