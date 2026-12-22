import { Hand, Inbox, MessageSquareText, Pause, Play, Sparkles, Trash2, Undo2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import { actionMeta, actionText, canUndo, costText, isSentReply, itemDetail, itemText, orderMeta, triggerText } from './autonomy'
import { SentReplyCard } from './PresenceReplies'

/** Cuántas acciones de «Hice sola» se ven en el panel. */
const SHOWN_ACTIONS = 5
const SHOWN_KEPT = 5
const SHOWN_SENT = 5

/**
 * La autonomía en «Su día» (idea-presencia §5): el freno, lo que hizo sola
 * (con su costo y «Deshacer»), lo que te guardó y sus encargos. Cada sección
 * aparece solo si tiene algo; el freno, si hay algo que frenar.
 */
export default function PresenceAutonomy({ index }: { index: number }) {
  const { t, lang } = useI18n()
  const autonomy = usePresenceStore((state) => state.autonomy)
  const orders = usePresenceStore((state) => state.orders)
  const actions = usePresenceStore((state) => state.actions)
  const kept = usePresenceStore((state) => state.kept)
  const setAutonomy = usePresenceStore((state) => state.setAutonomy)
  const setOrderStatus = usePresenceStore((state) => state.setOrderStatus)
  const deleteOrder = usePresenceStore((state) => state.deleteOrder)
  const undoAction = usePresenceStore((state) => state.undoAction)
  const markKeptSeen = usePresenceStore((state) => state.markKeptSeen)
  const replies = usePresenceStore((state) => state.replies)
  const messages = usePresenceStore((state) => state.messages)
  const [busy, setBusy] = useState<string | null>(null)
  if (!autonomy) return null

  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key)
    try {
      await work()
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const undo = (id: string) => run(`undo:${id}`, async () => {
    const action = await undoAction(id)
    const failed = action.undo.find((step) => step.state === 'failed')
    if (failed) toast.error(t('presence.auto.undoFailed', { error: failed.error ?? '' }))
    else toast.success(t('presence.auto.undone'))
  })

  // Algo que frenar: un encargo, el vistazo, una bandeja que vigila o lo que
  // hace ahora mismo.
  const active = orders.some((order) => order.status === 'active') || autonomy.pulse_minutes > 0 || autonomy.running
    || Boolean(messages?.inboxes.some((inbox) => inbox.enabled))
  const spent = autonomy.spent_today_usd > 0 ? costText(autonomy.spent_today_usd, lang) : null
  const sent = replies.filter(isSentReply).slice(0, SHOWN_SENT)
  let at = index

  return (
    <>
      {(autonomy.paused || active) && (
        <div className="presence-auto-brake" data-paused={autonomy.paused ? 'true' : 'false'} data-testid="presence-auto-brake">
          <span>{autonomy.paused ? t('presence.auto.paused') : spent ? t('presence.auto.spentToday', { cost: spent }) : null}</span>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            disabled={busy === 'brake'}
            onClick={() => void run('brake', () => setAutonomy({ paused: !autonomy.paused }))}
            data-testid="presence-auto-pause"
          >
            {autonomy.paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
            {autonomy.paused ? t('presence.auto.resume') : t('presence.auto.pause')}
          </button>
        </div>
      )}

      {actions.length > 0 && (
        <Group testId="presence-did" icon={<Sparkles size={13} aria-hidden="true" />} title={t('presence.auto.did')} index={at++}>
          {actions.slice(0, SHOWN_ACTIONS).map((action) => (
            <div key={action.id} className="presence-card" data-static="true" data-tone={action.status === 'running' ? 'live' : action.attention === 'now' ? 'warning' : 'calm'} data-testid="presence-action">
              <span className="presence-card-dot" aria-hidden="true" />
              <span className="presence-card-text">
                <b title={actionText(action, t)}>{actionText(action, t)}</b>
                <span>{[triggerText(action, orders, t), actionMeta(action, lang, t)].filter(Boolean).join(' · ')}</span>
              </span>
              {canUndo(action) && (
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  disabled={busy === `undo:${action.id}`}
                  onClick={() => void undo(action.id)}
                  title={action.undo.filter((step) => step.state === 'can').map((step) => t(step.kind === 'archive_chat' ? 'presence.auto.undoArchive' : 'presence.auto.undoForget', { label: step.label })).join(' · ')}
                  data-testid="presence-action-undo"
                >
                  <Undo2 size={12} aria-hidden="true" />
                  {t('presence.auto.undo')}
                </button>
              )}
            </div>
          ))}
        </Group>
      )}

      {sent.length > 0 && (
        <Group testId="presence-replies" icon={<MessageSquareText size={13} aria-hidden="true" />} title={t('presence.replies.group')} index={at++}>
          {sent.map((reply) => <SentReplyCard key={reply.id} reply={reply} />)}
        </Group>
      )}

      {kept.length > 0 && (
        <Group testId="presence-kept" icon={<Inbox size={13} aria-hidden="true" />} title={t('presence.auto.kept')} count={kept.length} index={at++}>
          {kept.slice(0, SHOWN_KEPT).map((item) => (
            <div key={item.id} className="presence-card" data-static="true" data-tone={item.attention === 'now' ? 'warning' : 'calm'} data-testid="presence-kept-item">
              <span className="presence-card-dot" aria-hidden="true" />
              <span className="presence-card-text">
                <b title={itemText(item, t)}>{itemText(item, t)}</b>
                {item.detail ? <span title={itemDetail(item, t)}>{itemDetail(item, t)}</span> : null}
              </span>
            </div>
          ))}
          <button type="button" className="btn btn-quiet btn-sm self-start" disabled={busy === 'seen'} onClick={() => void run('seen', () => markKeptSeen())} data-testid="presence-kept-seen">
            {t('presence.auto.keptSeen')}
          </button>
        </Group>
      )}

      {orders.length > 0 && (
        <Group testId="presence-orders" icon={<Hand size={13} aria-hidden="true" />} title={t('presence.auto.orders')} count={orders.filter((order) => order.status === 'active').length} index={at++}>
          {orders.map((order) => (
            <div key={order.id} className="presence-card" data-static="true" data-tone={order.status === 'active' ? 'calm' : 'off'} data-testid="presence-order">
              <span className="presence-card-dot" aria-hidden="true" />
              <span className="presence-card-text">
                <b title={order.text}>{order.text}</b>
                <span>{orderMeta(order, t)}</span>
              </span>
              <button
                type="button"
                className="btn btn-quiet btn-icon btn-sm"
                aria-label={order.status === 'active' ? t('presence.auto.orderPause') : t('presence.auto.orderResume')}
                title={order.status === 'active' ? t('presence.auto.orderPause') : t('presence.auto.orderResume')}
                disabled={busy === `order:${order.id}`}
                onClick={() => void run(`order:${order.id}`, () => setOrderStatus(order.id, order.status === 'active' ? 'paused' : 'active'))}
                data-testid="presence-order-toggle"
              >
                {order.status === 'active' ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className="btn btn-quiet btn-icon btn-sm"
                aria-label={t('presence.auto.orderDelete')}
                title={t('presence.auto.orderDelete')}
                disabled={busy === `order:${order.id}`}
                onClick={() => void run(`order:${order.id}`, async () => {
                  await deleteOrder(order.id)
                  toast.success(t('presence.auto.orderDeleted'))
                })}
                data-testid="presence-order-delete"
              >
                <Trash2 size={12} aria-hidden="true" />
              </button>
            </div>
          ))}
        </Group>
      )}
    </>
  )
}

function Group({ testId, icon, title, count, index, children }: {
  testId: string
  icon: ReactNode
  title: string
  count?: number
  index: number
  children: ReactNode
}) {
  return (
    <section className="presence-group" data-testid={testId} style={{ animationDelay: `${80 + index * 60}ms` }}>
      <h3 className="presence-group-title">
        {icon}
        <span>{title}</span>
        {count !== undefined && count > 0 && <span className="presence-count">{count}</span>}
      </h3>
      <div className="presence-list">{children}</div>
    </section>
  )
}
