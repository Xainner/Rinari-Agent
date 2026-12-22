// @vitest-environment jsdom
// «Rinari atiende tus mensajes» en la app (plan 0.4.6 §11.2): las bandejas y
// reglas en Ajustes, las respuestas que propuso en «Te espera» con Enviar,
// Cambiar y Descartar, lo que salió en «Mensajes», y el aviso con «Enviar».
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider, translate } from '../../i18n'
import * as host from '../../platform'
import * as notifications from '../../services/notifications'
import * as engine from '../../services/engine'
import { engineApi, type PresenceAction, type PresenceAutonomy as Autonomy, type PresenceMessages, type PresenceReply } from '../../services/engine'
import { resetNotificationCenterForTests, useNotificationCenter } from '../../stores/notificationCenter'
import { usePresenceStore } from '../../stores/presence'
import { attentionText, isOpenProposal, isSentReply, proposalOf, replyMeta, replyNote, sendLabel, triggerText } from './autonomy'
import AutonomyNotifier from './AutonomyNotifier'
import MessagesSettings from './MessagesSettings'
import PresenceAutonomy from './PresenceAutonomy'
import PresencePanel from './PresencePanel'
import { openReplyPage, replyPage, sameAddress } from './replyPage'

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)
const wrap = (node: ReactNode) => render(<I18nProvider lang="es">{node}</I18nProvider>)

const PAGE = { id: 'inb_page', kind: 'browser' as const, name: 'Mi mensajería', enabled: true, url: 'https://chat.example.com/' }
const MESSAGES: PresenceMessages = {
  inboxes: [PAGE],
  rules: [{ id: 'rul_1', who: 'Ana', group: false, inbox_id: null, mode: 'propose', instructions: 'Breve', until: null }],
  unknown: 'nothing',
  max_in_row: 3,
}
const reply = (partial: Partial<PresenceReply> = {}): PresenceReply => ({
  id: 'rep_1',
  inbox_id: 'inb_page',
  inbox_name: 'Mi mensajería',
  who: 'Ana',
  thread: '',
  incoming: '¿Llegas a las 7?',
  text: 'Sí, a las 7 estoy.',
  kind: 'proposal',
  status: 'pending',
  how: null,
  rule_id: 'rul_1',
  action_id: null,
  error: null,
  created_at: '2026-12-16T15:00:00Z',
  updated_at: '2026-12-16T15:00:00Z',
  ...partial,
})
const AUTONOMY: Autonomy = { paused: false, quiet_hours: null, budget_turn_usd: null, budget_day_usd: null, pulse_minutes: 0, spent_today_usd: 0, running: false, orders: 0 }

beforeEach(() => {
  usePresenceStore.setState({
    supported: true, loaded: true, enabled: true, engine: 'local', sessionId: 'p', session: null, full: true, chatPermissions: 'full-access',
    autonomy: AUTONOMY, orders: [], actions: [], kept: [], messages: MESSAGES, replies: [],
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('the words', () => {
  it('names a proposal, a sent reply and why she woke', () => {
    const proposal = reply()
    expect(proposalOf({ kind: 'proposal', proposal })).toEqual(proposal)
    expect(proposalOf({ kind: 'event', item: {} })).toBeNull()
    expect(attentionText({ kind: 'proposal', proposal }, t)).toEqual({ title: 'Respuesta para Ana · Mi mensajería', body: 'Sí, a las 7 estoy.', sessionId: null })
    expect(isOpenProposal(proposal)).toBe(true)
    expect(isOpenProposal(reply({ status: 'discarded' }))).toBe(false)
    expect(isSentReply(reply({ kind: 'sent', status: 'sent', how: 'auto' }))).toBe(true)
    expect(replyMeta(reply({ kind: 'sent', status: 'sent', how: 'auto' }), t)).toBe('Por su cuenta')
    expect(replyMeta(reply({ status: 'failed', error: 'no page' }), t)).toBe('No se pudo enviar: no page')
    const woke = { trigger: 'messages', reason: 'Mi mensajería' } as PresenceAction
    expect(triggerText(woke, [], t)).toBe('Mensajes en «Mi mensajería»')
    expect(triggerText({ ...woke, trigger: 'reply', reason: 'Ana' }, [], t)).toBe('Enviar la respuesta que aprobaste a Ana')
  })
})

describe('«Te espera» with her proposals', () => {
  const panel = () => wrap(
    <PresencePanel waiting={[]} working={[]} today={[]} schedules={false} onOpen={() => {}} onOpenTarget={() => {}} onOpenSchedules={() => {}} />,
  )

  it('shows the proposal and counts it as waiting', () => {
    usePresenceStore.setState({ replies: [reply(), reply({ id: 'rep_gone', status: 'discarded' })] })
    panel()
    const waiting = screen.getByTestId('presence-waiting')
    expect(within(waiting).getAllByTestId('presence-proposal')).toHaveLength(1)
    expect(within(waiting).getByText('Para Ana · Mi mensajería')).toBeTruthy()
    expect(within(waiting).getByText('Te escribió: «¿Llegas a las 7?»')).toBeTruthy()
    expect(within(waiting).getByTestId('presence-proposal-text').textContent).toBe('Sí, a las 7 estoy.')
    expect(within(waiting).queryByText('Nada espera tu respuesta.')).toBeNull()
  })

  it('sends it as is', async () => {
    const resolve = vi.spyOn(engineApi, 'presenceProposalResolve').mockResolvedValue({ proposal: reply({ status: 'approved' }) })
    usePresenceStore.setState({ replies: [reply()] })
    panel()
    await userEvent.click(screen.getByTestId('presence-proposal-send'))
    expect(resolve).toHaveBeenCalledWith('rep_1', 'send', undefined, 'local')
    // Approved is not sent yet: it waits in line until she starts sending it.
    await waitFor(() => expect(screen.getByTestId('presence-proposal-status').textContent).toBe('Aprobada, en cola'))
    expect(screen.queryByText('Rinari la está enviando…')).toBeNull()
    expect(screen.queryByTestId('presence-proposal-send')).toBeNull()
  })

  it('says she is sending it only once she really started', () => {
    usePresenceStore.setState({ replies: [reply({ status: 'sending' })] })
    panel()
    expect(screen.getByTestId('presence-proposal-status').textContent).toBe('Rinari la está enviando…')
  })

  it('sends it changed', async () => {
    const resolve = vi.spyOn(engineApi, 'presenceProposalResolve').mockResolvedValue({ proposal: reply({ status: 'approved', text: 'Llego 7:15' }) })
    usePresenceStore.setState({ replies: [reply()] })
    panel()
    await userEvent.click(screen.getByTestId('presence-proposal-change'))
    const box = screen.getByTestId('presence-proposal-edit')
    await userEvent.clear(box)
    await userEvent.type(box, 'Llego 7:15')
    await userEvent.click(screen.getByTestId('presence-proposal-send'))
    expect(resolve).toHaveBeenCalledWith('rep_1', 'send', 'Llego 7:15', 'local')
  })

  it('discards it', async () => {
    const resolve = vi.spyOn(engineApi, 'presenceProposalResolve').mockResolvedValue({ proposal: reply({ status: 'discarded' }) })
    usePresenceStore.setState({ replies: [reply()] })
    panel()
    await userEvent.click(screen.getByTestId('presence-proposal-discard'))
    expect(resolve).toHaveBeenCalledWith('rep_1', 'discard', undefined, 'local')
    await waitFor(() => expect(screen.queryByTestId('presence-proposal')).toBeNull())
    expect(screen.getByText('Nada espera tu respuesta.')).toBeTruthy()
  })
})

describe('a reply that came back, or whose send is not known (presence_reply_check_v1)', () => {
  const panel = () => wrap(
    <PresencePanel waiting={[]} working={[]} today={[]} schedules={false} onOpen={() => {}} onOpenTarget={() => {}} onOpenSchedules={() => {}} />,
  )
  const unconfirmed = (partial: Partial<PresenceReply> = {}) => reply({
    status: 'unconfirmed', error: 'not known whether it went: her turn was stopped while sending it', reason: 'turn_stopped',
    destination: { origin: 'https://chat.example.com', url: 'https://chat.example.com/', target_id: 'tab_ana' }, ...partial,
  })

  it('says why it came back, in the owner’s words, and is approved or changed like any other', async () => {
    const resolve = vi.spyOn(engineApi, 'presenceProposalResolve').mockResolvedValue({ proposal: reply({ status: 'approved' }) })
    usePresenceStore.setState({ replies: [reply({ error: 'the conversation changed since it was approved: …', reason: 'conversation_changed', seen_who: 'Luis' })] })
    panel()
    expect(screen.getByTestId('presence-proposal-status').textContent).toBe('Volvió sin enviarse: la conversación abierta es con «Luis», no con «Ana».')
    expect(screen.queryByText(/the conversation changed/)).toBeNull()
    expect(screen.getByTestId('presence-proposal-change')).toBeTruthy()
    // Approving it again sends it to the conversation that is open: the button says to whom.
    expect(screen.getByTestId('presence-proposal-send').textContent).toBe('Enviar a Luis')
    await userEvent.click(screen.getByTestId('presence-proposal-send'))
    expect(resolve).toHaveBeenCalledWith('rep_1', 'send', undefined, 'local')
  })

  it('a reply that came back without another person, or a fresh one, still says only «Enviar»', () => {
    expect(sendLabel(reply({ error: 'x', reason: 'conversation_changed' }), t)).toBe('Enviar')
    expect(sendLabel(reply({ error: 'x', reason: 'conversation_changed', seen_who: 'Ana' }), t)).toBe('Enviar')
    expect(sendLabel(reply({ seen_who: 'Luis' }), t)).toBe('Enviar')
    expect(sendLabel(reply({ error: 'x', reason: 'conversation_changed', seen_who: 'Luis' }), (key, vars) => translate('en', key, vars))).toBe('Send to Luis')
  })

  it('one not confirmed waits for the owner: check it, it went, again or discard', async () => {
    const resolve = vi.spyOn(engineApi, 'presenceProposalResolve').mockResolvedValue({ proposal: reply({ kind: 'sent', status: 'sent', how: 'approved' }) })
    // The Engine may already count it as sent by kind: it still waits.
    usePresenceStore.setState({ replies: [unconfirmed({ kind: 'sent' })] })
    panel()
    const waiting = screen.getByTestId('presence-waiting')
    expect(within(waiting).getByTestId('presence-proposal-status').textContent).toBe('Sin confirmar: se detuvo mientras la enviaba.')
    // «Enviar» alone would duplicate it without a word.
    expect(within(waiting).queryByTestId('presence-proposal-send')).toBeNull()
    expect(within(waiting).getByTestId('presence-proposal-send-again').textContent).toContain('Enviar de nuevo')
    expect(within(waiting).getByTestId('presence-proposal-discard')).toBeTruthy()
    await userEvent.click(within(waiting).getByTestId('presence-proposal-mark-sent'))
    expect(resolve).toHaveBeenCalledWith('rep_1', 'mark_sent', undefined, 'local')
    await waitFor(() => expect(screen.queryByTestId('presence-proposal')).toBeNull())
  })

  it('an unknown reason still says it is not confirmed', () => {
    expect(replyNote(unconfirmed({ reason: 'something_new' }), t)).toBe('Sin confirmar: no se sabe si salió.')
    // It may have reached someone else: the name comes first, whatever the reason.
    expect(replyNote(unconfirmed({ reason: 'elsewhere', seen_who: 'Luis' }), t)).toBe('Sin confirmar: dice que la envió, pero en la conversación de «Luis», no en la de «Ana».')
    expect(replyNote(unconfirmed({ reason: 'elsewhere' }), t)).toBe('Sin confirmar: dice que la envió, pero no parecía la conversación que aprobaste.')
    expect(replyNote(reply({ error: 'x', reason: 'conversation_changed' }), t)).toBe('Volvió sin enviarse: la conversación cambió desde que la aprobaste.')
    // Nothing changed there: she never got to it.
    expect(replyNote(reply({ error: 'x', reason: 'not_reached' }), t)).toBe('Volvió sin enviarse: Rinari no logró llegar a esa conversación.')
    expect(replyNote(reply(), t)).toBeNull()
    expect(replyNote(reply({ status: 'failed', error: 'no page' }), t)).toBeNull()
  })

  it('«Comprobar envío» opens her browser on that conversation, without touching another tab', async () => {
    const seen: string[] = []
    const listen = (event: Event) => seen.push((event as CustomEvent<string>).detail)
    window.addEventListener('rinari-action', listen)
    const tabs = [{ target_id: 'tab_other', url: 'https://mail.example.org/' }, { target_id: 'tab_ana', url: 'https://chat.example.com/' }]
    const browser = {
      context: vi.fn(async () => ({ targets: tabs })), selectTarget: vi.fn(async () => {}), newTab: vi.fn(async () => {}), navigate: vi.fn(async () => {}),
    }
    vi.spyOn(host, 'platform').mockReturnValue({ browser } as never)
    usePresenceStore.setState({ sessionId: 'p', replies: [unconfirmed()] })
    panel()
    await userEvent.click(screen.getByTestId('presence-proposal-check'))
    await waitFor(() => expect(browser.selectTarget).toHaveBeenCalledWith('p', 'tab_ana'))
    expect(seen).toEqual(['presence-browser'])

    // The tab was closed: another of the same site, then a new one; never over an open page.
    const page = { url: 'https://chat.example.com/', targetId: 'tab_gone' }
    await openReplyPage(page)
    expect(browser.selectTarget).toHaveBeenLastCalledWith('p', 'tab_ana')
    tabs.pop()
    await openReplyPage(page)
    expect(browser.newTab).toHaveBeenCalledWith('p', 'https://chat.example.com/')
    tabs.pop()
    await openReplyPage(page)
    expect(browser.navigate).toHaveBeenCalledWith('p', 'https://chat.example.com/')
    window.removeEventListener('rinari-action', listen)
  })

  it('a tab that moved on to another conversation of the site is not it: the saved address opens in a new one', async () => {
    let tabs = [{ target_id: 't1', url: 'https://chat.example.com/t/456' }]
    const browser = {
      context: vi.fn(async () => ({ targets: tabs })), selectTarget: vi.fn(async () => {}), newTab: vi.fn(async () => {}), navigate: vi.fn(async () => {}),
    }
    vi.spyOn(host, 'platform').mockReturnValue({ browser } as never)
    usePresenceStore.setState({ sessionId: 'p' })
    const page = { url: 'https://chat.example.com/t/123', targetId: 't1' }
    await openReplyPage(page)
    expect(browser.selectTarget).not.toHaveBeenCalled()
    expect(browser.newTab).toHaveBeenCalledWith('p', 'https://chat.example.com/t/123')
    // Its tab closed and another of the site is elsewhere: a new one too.
    tabs = [{ target_id: 't9', url: 'https://chat.example.com/t/456' }]
    await openReplyPage(page)
    expect(browser.selectTarget).not.toHaveBeenCalled()
    expect(browser.newTab).toHaveBeenCalledTimes(2)
    // Another tab on that same conversation is fine; a trailing slash or an empty fragment does not matter.
    tabs = [{ target_id: 't9', url: 'https://chat.example.com/t/456' }, { target_id: 't7', url: 'https://chat.example.com/t/123/#' }]
    await openReplyPage(page)
    expect(browser.selectTarget).toHaveBeenCalledWith('p', 't7')
    expect(sameAddress('https://chat.example.com/t/123?x=1', 'https://chat.example.com/t/123?x=2')).toBe(false)
    expect(sameAddress('https://chat.example.com/#/t/1', 'https://chat.example.com/#/t/2')).toBe(false)
    expect(sameAddress('not a page', 'not a page')).toBe(false)
  })

  it('offers to check only what this computer can open', () => {
    const here = unconfirmed()
    expect(replyPage(here, 'local', 'env_pc')).toEqual({ url: 'https://chat.example.com/', targetId: 'tab_ana' })
    // She lives on a server and the page is in its browser, not here.
    expect(replyPage(here, 'server', 'env_pc')).toBeNull()
    // She lives on a server and the page is on this computer.
    const watched = unconfirmed({ destination: { origin: 'https://chat.example.com', environment: 'env_pc' } })
    expect(replyPage(watched, 'server', 'env_pc')).toEqual({ url: 'https://chat.example.com', targetId: null })
    expect(replyPage(watched, 'server', 'env_laptop')).toBeNull()
    // A connector has no page, and nothing but a web page is opened.
    expect(replyPage(unconfirmed({ destination: { server: 'chat', tool: 'send' } }), 'local', null)).toBeNull()
    expect(replyPage(unconfirmed({ destination: { url: 'file:///c:/x', origin: 'null' } }), 'local', null)).toBeNull()
    expect(replyPage(unconfirmed({ destination: null }), 'local', null)).toBeNull()

    usePresenceStore.setState({ replies: [unconfirmed({ destination: { server: 'chat', tool: 'send' } })] })
    panel()
    expect(screen.queryByTestId('presence-proposal-check')).toBeNull()
    expect(screen.getByTestId('presence-proposal-mark-sent')).toBeTruthy()
  })

  it('its notice carries no «Enviar»: sending without looking would duplicate it', async () => {
    let emit: ((event: { event: string; engine?: string; payload: Record<string, unknown> }) => void) | null = null
    vi.spyOn(engine, 'onEngineEvent').mockImplementation(async (callback) => { emit = callback as never; return () => {} })
    let activate: ((target: { sessionId?: string; proposalId?: string; action?: string }) => void) | null = null
    vi.spyOn(notifications, 'onNotificationActivated').mockImplementation(async (callback) => { activate = callback as never; return () => {} })
    vi.spyOn(notifications, 'onNotificationReplied').mockResolvedValue(() => {})
    const send = vi.spyOn(notifications, 'sendSystemNotification').mockResolvedValue(true)
    vi.spyOn(engineApi, 'presenceGet').mockResolvedValue({ presence: { enabled: true, session: null, autonomy: AUTONOMY, messages: MESSAGES } } as never)
    vi.spyOn(engineApi, 'presenceOrders').mockResolvedValue({ orders: [] })
    vi.spyOn(engineApi, 'presenceActions').mockResolvedValue({ actions: [], spent_today_usd: 0 })
    vi.spyOn(engineApi, 'presenceInbox').mockResolvedValue({ items: [] })
    vi.spyOn(engineApi, 'presenceMessages').mockResolvedValue({ messages: MESSAGES, replies: [] })
    const onOpenReplies = vi.fn()
    wrap(<AutonomyNotifier onOpenReplies={onOpenReplies} />)
    await waitFor(() => expect(emit).not.toBeNull())
    act(() => emit!({ event: 'presence.attention', payload: { kind: 'proposal', proposal: unconfirmed() } }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    const notice = send.mock.calls[0][0]
    expect(notice.title).toBe('¿Salió la respuesta para Ana? · Mi mensajería')
    expect(notice.body).toBe('Sin confirmar: se detuvo mientras la enviaba. «Sí, a las 7 estoy.»')
    expect(notice.actions).toBeUndefined()
    expect(notice.reply).toBeUndefined()
    // Its click opens the replies that wait, to check it.
    expect(notice.target).toEqual({ kind: 'replies', engine: 'local' })
    // One that came back says why, and one tap still sends it, saying to whom.
    act(() => emit!({ event: 'presence.attention', payload: { kind: 'proposal', proposal: reply({ error: 'x', reason: 'conversation_changed', seen_who: 'Luis' }) } }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1][0]).toMatchObject({
      title: 'Volvió la respuesta para Ana · Mi mensajería',
      body: 'Volvió sin enviarse: la conversación abierta es con «Luis», no con «Ana». «Sí, a las 7 estoy.»',
      actions: [{ id: 'send-reply', label: 'Enviar a Luis' }],
    })
    // Something she could not wait to say about another chat: its click opens that chat.
    act(() => emit!({ event: 'presence.attention', payload: { kind: 'event', item: { id: 'it_1', event: 'presence.note', title: 'El deploy terminó', detail: '', session_id: 'ses_deploy' } } }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    const deploy = { kind: 'session', sessionId: 'ses_deploy', engine: 'local' }
    expect(send.mock.calls[2][0].target).toEqual(deploy)
    expect(useNotificationCenter.getState().items[0]).toMatchObject({ id: 'presence:it_1', target: deploy })
    // A conversation is not its to open: whoever sent that notice said where it goes.
    await waitFor(() => expect(activate).not.toBeNull())
    act(() => activate!({ sessionId: 'ses_deploy' }))
    expect(onOpenReplies).not.toHaveBeenCalled()
  })

  it('what she says goes to the environment where she lives', async () => {
    let emit: ((event: { event: string; engine?: string; payload: Record<string, unknown> }) => void) | null = null
    vi.spyOn(engine, 'onEngineEvent').mockImplementation(async (callback) => { emit = callback as never; return () => {} })
    vi.spyOn(notifications, 'onNotificationActivated').mockResolvedValue(() => {})
    vi.spyOn(notifications, 'onNotificationReplied').mockResolvedValue(() => {})
    const send = vi.spyOn(notifications, 'sendSystemNotification').mockResolvedValue(true)
    vi.spyOn(usePresenceStore.getState(), 'refreshAutonomy').mockResolvedValue()
    usePresenceStore.setState({ engine: 'srv' })
    wrap(<AutonomyNotifier onOpenReplies={() => {}} />)
    await waitFor(() => expect(emit).not.toBeNull())
    const tell = (payload: Record<string, unknown>) => act(() => emit!({ event: 'presence.attention', engine: 'srv', payload }))
    tell({ kind: 'action', action: { id: 'act_1', summary: 'Ordené la bandeja.' } })
    tell({ kind: 'proposal', proposal: reply() })
    tell({ kind: 'proposal', proposal: unconfirmed() })
    expect(send.mock.calls.map(([notice]) => notice.target)).toEqual([
      { kind: 'session', sessionId: 'p', engine: 'srv' },
      { sessionId: 'p', proposalId: 'rep_1', engine: 'srv' },
      { kind: 'replies', engine: 'srv' },
    ])
  })
})

describe('a proposed reply in the bell', () => {
  it('leaves it once sent or discarded, wherever that was done; one that waits or failed stays', () => {
    vi.spyOn(engine, 'onEngineEvent').mockResolvedValue(() => {})
    vi.spyOn(notifications, 'onNotificationActivated').mockResolvedValue(() => {})
    vi.spyOn(notifications, 'onNotificationReplied').mockResolvedValue(() => {})
    resetNotificationCenterForTests()
    const ids = ['rep_sent', 'rep_gone', 'rep_wait', 'rep_check', 'rep_failed', 'rep_unknown']
    for (const id of ids) useNotificationCenter.getState().push({ id: `presence:proposal:${id}`, module: 'system', title: 'Respuesta para Ana' })
    const bell = () => useNotificationCenter.getState().items.map((item) => item.id.replace('presence:proposal:', '')).sort()
    // Saved by an earlier window and already sent when this one opens.
    usePresenceStore.setState({ replies: [reply({ id: 'rep_sent', kind: 'sent', status: 'sent', how: 'approved' })] })
    wrap(<AutonomyNotifier onOpenReplies={() => {}} />)
    expect(bell()).toEqual(['rep_check', 'rep_failed', 'rep_gone', 'rep_unknown', 'rep_wait'])
    // Discarded in her conversation, and one whose send failed: nobody has told that yet.
    act(() => usePresenceStore.setState({
      replies: [
        reply({ id: 'rep_gone', status: 'discarded' }), reply({ id: 'rep_wait' }), reply({ id: 'rep_check', status: 'unconfirmed' }),
        reply({ id: 'rep_failed', kind: 'sent', status: 'failed', error: 'no page' }),
      ],
    }))
    expect(bell()).toEqual(['rep_check', 'rep_failed', 'rep_unknown', 'rep_wait'])
  })
})

describe('«Mensajes» in «Su día»', () => {
  it('shows what went out and how', () => {
    usePresenceStore.setState({
      replies: [
        reply({ id: 'rep_auto', kind: 'sent', status: 'sent', how: 'auto', text: 'Ya voy' }),
        reply({ id: 'rep_ok', status: 'sent', how: 'approved', text: 'Sí' }),
        reply({ id: 'rep_pending' }),
      ],
    })
    wrap(<PresenceAutonomy index={2} />)
    const group = screen.getByTestId('presence-replies')
    const rows = within(group).getAllByTestId('presence-reply')
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('A Ana · Mi mensajería: «Ya voy»')
    expect(rows[0].textContent).toContain('Por su cuenta')
    expect(rows[1].textContent).toContain('Aprobada por ti')
  })
})

describe('Ajustes → Presencia → Mensajes', () => {
  const echo = () =>
    vi.spyOn(engineApi, 'presenceMessagesSet').mockImplementation(async (change) => ({
      messages: {
        ...usePresenceStore.getState().messages!,
        ...change,
        inboxes: (change.inboxes ?? usePresenceStore.getState().messages!.inboxes).map((inbox, index) => ({ id: inbox.id ?? `inb_new${index}`, ...inbox })),
        rules: (change.rules ?? usePresenceStore.getState().messages!.rules).map((rule, index) => ({ id: rule.id ?? `rul_new${index}`, ...rule })),
      } as PresenceMessages,
    }))

  it('lists the inboxes and rules, and shows nothing on a version without them', () => {
    const { unmount } = wrap(<MessagesSettings />)
    expect(screen.getByTestId('presence-msg-inbox').textContent).toContain('Mi mensajería')
    expect(screen.getByTestId('presence-msg-inbox').textContent).toContain('https://chat.example.com/')
    expect(screen.getByTestId('presence-msg-rule').textContent).toContain('Ana')
    expect(screen.getByTestId('presence-msg-rule').textContent).toContain('«Breve»')
    unmount()
    usePresenceStore.setState({ messages: null })
    const { container } = wrap(<MessagesSettings />)
    expect(container.textContent).toBe('')
  })

  it('adds a page inbox with its whole list, and refuses an address that is not a page', async () => {
    const set = echo()
    wrap(<MessagesSettings />)
    await userEvent.click(screen.getByTestId('presence-msg-add-inbox'))
    await userEvent.type(screen.getByTestId('presence-msg-url'), 'chat.example.org')
    await userEvent.click(screen.getByTestId('presence-msg-inbox-save'))
    expect(set).not.toHaveBeenCalled()
    await userEvent.clear(screen.getByTestId('presence-msg-url'))
    await userEvent.type(screen.getByTestId('presence-msg-url'), 'https://mail.example.org/inbox')
    await userEvent.click(screen.getByTestId('presence-msg-inbox-save'))
    expect(set).toHaveBeenCalledWith({
      inboxes: [PAGE, { kind: 'browser', name: 'mail.example.org', enabled: true, url: 'https://mail.example.org/inbox' }],
    }, 'local')
    await waitFor(() => expect(screen.getAllByTestId('presence-msg-inbox')).toHaveLength(2))
    expect(screen.queryByTestId('presence-msg-inbox-form')).toBeNull()
  })

  it('offers the connectors of where Presence lives, not those of the environment in use', async () => {
    usePresenceStore.setState({ engine: 'srv' })
    const server = (name: string) => ({ name, enabled: true, connected: true }) as engine.McpServer
    const list = vi.spyOn(engineApi, 'mcpList').mockImplementation(async (from) => ({ servers: [server(from === 'srv' ? 'server-mail' : 'desk-mail')] }))
    const tools = vi.spyOn(engineApi, 'mcpToolsList').mockResolvedValue({ server: { tools: [{ tool: 'list_messages', title: 'Listar', description: '' }] } } as never)
    wrap(<MessagesSettings />)
    await userEvent.click(screen.getByTestId('presence-msg-add-inbox'))
    await userEvent.click(screen.getByTestId('presence-msg-kind'))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Conector/ }))
    await waitFor(() => expect(list).toHaveBeenCalledWith('srv'))
    await userEvent.click(await screen.findByRole('button', { name: /^Conector/ }))
    expect(screen.queryByRole('menuitem', { name: 'desk-mail' })).toBeNull()
    await userEvent.click(await screen.findByRole('menuitem', { name: 'server-mail' }))
    await waitFor(() => expect(tools).toHaveBeenCalledWith('server-mail', undefined, 'srv'))
  })

  it('adds a rule for everyone else, and refuses one without a name', async () => {
    const set = echo()
    wrap(<MessagesSettings />)
    await userEvent.click(screen.getByTestId('presence-msg-add-rule'))
    await userEvent.click(screen.getByTestId('presence-msg-rule-save'))
    expect(set).not.toHaveBeenCalled()
    await userEvent.type(screen.getByTestId('presence-msg-who'), '*')
    await userEvent.click(screen.getByTestId('presence-msg-rule-save'))
    expect(set).toHaveBeenCalledWith({
      rules: [MESSAGES.rules[0], { who: '*', group: false, inbox_id: null, mode: 'propose', instructions: '', until: null }],
    }, 'local')
    await waitFor(() => expect(screen.getAllByTestId('presence-msg-rule')[1].textContent).toContain('Todos los demás'))
  })

  it('turns an inbox off, and asks before removing it', async () => {
    const set = echo()
    wrap(<MessagesSettings />)
    await userEvent.click(screen.getByRole('switch', { name: 'Vigilar «Mi mensajería»' }))
    expect(set).toHaveBeenLastCalledWith({ inboxes: [{ ...PAGE, enabled: false }] }, 'local')
    await userEvent.click(screen.getByRole('button', { name: 'Quitar «Mi mensajería»' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Quitar' }))
    await waitFor(() => expect(set).toHaveBeenLastCalledWith({ inboxes: [] }, 'local'))
  })

  it('opens her browser to sign in to a page inbox', async () => {
    const seen: string[] = []
    const listen = (event: Event) => seen.push((event as CustomEvent<string>).detail)
    window.addEventListener('rinari-action', listen)
    wrap(<MessagesSettings />)
    await userEvent.click(screen.getByTestId('presence-msg-sign-in'))
    window.removeEventListener('rinari-action', listen)
    expect(seen).toEqual(['presence-browser'])
  })
})

describe('the notice of a proposal', () => {
  it('carries «Enviar» and the box to change it, and both go to the proposal', async () => {
    let emit: ((event: { event: string; engine?: string; payload: Record<string, unknown> }) => void) | null = null
    vi.spyOn(engine, 'onEngineEvent').mockImplementation(async (callback) => {
      emit = callback as never
      return () => {}
    })
    let activate: ((target: { proposalId?: string; action?: string }) => void) | null = null
    let replied: ((reply: { target: { proposalId?: string }; text: string }) => void) | null = null
    vi.spyOn(notifications, 'onNotificationActivated').mockImplementation(async (callback) => { activate = callback as never; return () => {} })
    vi.spyOn(notifications, 'onNotificationReplied').mockImplementation(async (callback) => { replied = callback as never; return () => {} })
    const send = vi.spyOn(notifications, 'sendSystemNotification').mockResolvedValue(true)
    vi.spyOn(engineApi, 'presenceGet').mockResolvedValue({ presence: { enabled: true, session: null, autonomy: AUTONOMY, messages: MESSAGES } } as never)
    vi.spyOn(engineApi, 'presenceOrders').mockResolvedValue({ orders: [] })
    vi.spyOn(engineApi, 'presenceActions').mockResolvedValue({ actions: [], spent_today_usd: 0 })
    vi.spyOn(engineApi, 'presenceInbox').mockResolvedValue({ items: [] })
    vi.spyOn(engineApi, 'presenceMessages').mockResolvedValue({ messages: MESSAGES, replies: [reply()] })
    const resolve = vi.spyOn(engineApi, 'presenceProposalResolve').mockResolvedValue({ proposal: reply({ status: 'approved' }) })
    const onOpenReplies = vi.fn()
    wrap(<AutonomyNotifier onOpenReplies={onOpenReplies} />)
    await waitFor(() => expect(emit).not.toBeNull())
    act(() => emit!({ event: 'presence.attention', payload: { kind: 'proposal', proposal: reply() } }))
    await waitFor(() => expect(send).toHaveBeenCalled())
    expect(send.mock.calls[0][0]).toMatchObject({
      title: 'Respuesta para Ana · Mi mensajería',
      body: 'Sí, a las 7 estoy.',
      needsYou: true,
      target: { sessionId: 'p', proposalId: 'rep_1' },
      actions: [{ id: 'send-reply', label: 'Enviar' }],
      reply: { placeholder: 'Escribe otra respuesta…' },
    })
    await waitFor(() => expect(activate).not.toBeNull())
    act(() => activate!({ proposalId: 'rep_1', action: 'send-reply' }))
    await waitFor(() => expect(resolve).toHaveBeenCalledWith('rep_1', 'send', undefined, 'local'))
    act(() => replied!({ target: { proposalId: 'rep_1' }, text: '  Llego 7:15 ' }))
    await waitFor(() => expect(resolve).toHaveBeenLastCalledWith('rep_1', 'send', 'Llego 7:15', 'local'))
    // A plain click opens it (a long one arrives without «Enviar»); it sends nothing.
    act(() => activate!({ proposalId: 'rep_1' }))
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(onOpenReplies).toHaveBeenCalledTimes(1)
  })
})
