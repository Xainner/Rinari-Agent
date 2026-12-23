// @vitest-environment jsdom
// La autonomía de Presencia en la app (idea-presencia §5): «Hice sola» con su
// costo y «Deshacer», lo que te guardó, sus encargos, el freno y sus ajustes,
// y lo que cuenta «Mientras no estabas».
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider, translate } from '../../i18n'
import { engineApi, type PresenceAction, type PresenceAutonomy as Autonomy, type PresenceInboxItem, type PresenceOrder } from '../../services/engine'
import { usePresenceStore } from '../../stores/presence'
import { useEnvironments } from '../../stores/environments'
import { attentionNeedsYou, attentionText, costText, itemDetail, itemText, triggerText } from './autonomy'
import AutonomySettings from './AutonomySettings'
import { buildBriefing } from './briefing'
import PresenceAutonomy from './PresenceAutonomy'

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)
const wrap = (node: ReactNode) => render(<I18nProvider lang="es">{node}</I18nProvider>)

const AUTONOMY: Autonomy = {
  paused: false,
  quiet_hours: null,
  budget_turn_usd: null,
  budget_day_usd: null,
  pulse_minutes: 0,
  spent_today_usd: 0,
  running: false,
  orders: 1,
}
const order = (partial: Partial<PresenceOrder> = {}): PresenceOrder => ({
  id: 'ord_1',
  text: 'Cuando falle el panel, mira por qué',
  trigger: 'event',
  categories: ['chat_failed'],
  words: ['panel'],
  status: 'active',
  fired_count: 2,
  last_fired_at: '2026-12-15T14:00:00Z',
  created_at: '2026-12-15T10:00:00Z',
  ...partial,
})
const action = (partial: Partial<PresenceAction> = {}): PresenceAction => ({
  id: 'act_1',
  turn_id: 'turn_9',
  trigger: 'order',
  order_id: 'ord_1',
  reason: 'Cuando falle el panel, mira por qué',
  summary: 'El panel falló por el build; abrí un chat para arreglarlo.',
  attention: 'later',
  status: 'done',
  input_tokens: 1200,
  output_tokens: 300,
  cost_usd: 0.0123,
  undo: [{ kind: 'archive_chat', label: 'Arreglar el build', state: 'can' }],
  started_at: '2026-12-15T14:00:00Z',
  ended_at: '2026-12-15T14:01:00Z',
  ...partial,
})
const kept = (partial: Partial<PresenceInboxItem> = {}): PresenceInboxItem => ({
  id: 'inb_1',
  event: 'repo.pr.failed',
  category: 'repo',
  session_id: null,
  title: 'Panel',
  detail: 'push rejected',
  attention: 'later',
  status: 'filed',
  order_id: null,
  action_id: null,
  repeats: 1,
  created_at: '2026-12-15T14:00:00Z',
  updated_at: '2026-12-15T14:00:00Z',
  ...partial,
})

beforeEach(() => {
  usePresenceStore.setState({
    supported: true, loaded: true, enabled: true, engine: 'local', sessionId: 'p', session: null, full: true, chatPermissions: 'full-access',
    autonomy: AUTONOMY, orders: [order()], actions: [action()], kept: [kept()],
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('the words', () => {
  it('names the event, the cost and why she acted', () => {
    expect(itemText(kept(), t)).toBe('No se pudo abrir un PR: «Panel»')
    expect(itemText(kept({ event: 'something.new', title: '' }), t)).toBe('Pasó algo que debes ver')
    // Where the Engine kept a code, its words; the rest, as it came.
    expect(itemDetail(kept({ event: 'schedule.run.completed', detail: 'loop' }), t)).toBe('Se detuvo sola: se repetía sin avanzar.')
    expect(itemDetail(kept({ event: 'schedule.run.completed', detail: 'Started the flow «Informe» (run flowrun_1).' }), t)).toBe('Empezó el flujo «Informe».')
    expect(itemDetail(kept({ event: 'agency.chain.stopped', detail: 'too_many_hops' }), t)).toBe('Llegó a 8 saltos entre agentes, el tope de una cadena.')
    expect(itemDetail(kept({ event: 'mcp.status.changed', detail: 'reauth_required' }), t)).toContain('La sesión venció')
    expect(itemDetail(kept({ event: 'mcp.status.changed', detail: 'error' }), t)).toBe('Prueba de nuevo; si sigue, revisa la configuración del conector.')
    expect(itemDetail(kept(), t)).toBe('push rejected')
    expect(attentionText({ kind: 'event', item: kept({ event: 'agency.chain.stopped', detail: 'no_chief' }) }, t)?.body).toBe('Un recado sin destinatario espera: el equipo no tiene jefe todavía.')
    expect(costText(0.0123, 'en')).toBe('$0.01')
    expect(costText(0.004, 'en')).toBe('$0.004')
    expect(costText(null, 'en')).toBeNull()
    expect(triggerText(action(), [order()], t)).toBe('Encargo: «Cuando falle el panel, mira por qué»')
    expect(triggerText(action({ trigger: 'schedule', reason: 'Resumen' }), [], t)).toBe('Tarea programada: «Resumen»')
    expect(triggerText(action({ trigger: 'pulse' }), [], t)).toBe('Su vistazo periódico')
  })

  it('never tells a scheduled task that did not get done as one that finished', () => {
    const run = (outcome: PresenceInboxItem['outcome'], detail = '') => kept({ event: 'schedule.run.completed', category: 'schedule', title: 'Resumen diario', detail, outcome })
    expect(itemText(run('completed'), t)).toBe('Terminó una tarea programada: «Resumen diario»')
    expect(itemText(run('failed'), t)).toBe('Falló una tarea programada: «Resumen diario»')
    expect(itemText(run('blocked'), t)).toBe('Una tarea programada quedó bloqueada: «Resumen diario»')
    expect(itemText(run('cancelled'), t)).toBe('Se canceló una tarea programada: «Resumen diario»')
    expect(itemText(run('skipped'), t)).toBe('Una tarea programada no corrió: «Resumen diario»')
    expect(itemText(run('completed', 'not delivered: its team no longer exists'), t)).toBe('Una tarea programada no entregó su resultado: «Resumen diario»')
    // Un Engine de antes no dice cómo acabó.
    expect(itemText(run(undefined), t)).toBe('Terminó una tarea programada: «Resumen diario»')
    const item = run('blocked', 'nobody answered in time: fs.write: D:/nota.md')
    expect(attentionText({ kind: 'event', item }, t)).toMatchObject({
      title: 'Una tarea programada quedó bloqueada: «Resumen diario»', body: 'Nadie respondió a tiempo el permiso que pedía: fs.write: D:/nota.md',
    })
    usePresenceStore.setState({ orders: [], actions: [], kept: [item] })
    wrap(<PresenceAutonomy index={2} />)
    expect(screen.getByTestId('presence-kept-item').textContent).toBe('Una tarea programada quedó bloqueada: «Resumen diario»Nadie respondió a tiempo el permiso que pedía: fs.write: D:/nota.md')
  })

  it('does not repeat what the app already tells', () => {
    expect(attentionText({ kind: 'event', item: kept({ event: 'schedule.run.needs_you', category: 'schedule' }) }, t)).toBeNull()
    expect(attentionText({ kind: 'event', item: kept() }, t)).toEqual({ title: 'No se pudo abrir un PR: «Panel»', body: 'push rejected', sessionId: null })
    expect(attentionText({ kind: 'action', action: action() }, t)).toMatchObject({ title: 'Rinari te avisa', body: action().summary })
    expect(attentionText({ kind: 'nope' }, t)).toBeNull()
  })

  it('tells what waits for the owner from what it only reports', () => {
    const waits = (event: string) => attentionNeedsYou({ kind: 'event', item: kept({ event }) })
    expect(['approval.requested', 'question.requested', 'channel.requested'].map(waits)).toEqual([true, true, false])
    expect(['repo.pr.failed', 'presence.note', 'turn.completed'].map(waits)).toEqual([false, false, false])
    expect(attentionNeedsYou({ kind: 'action', action: action() })).toBe(false)
    expect(attentionNeedsYou({ kind: 'nope' })).toBe(false)
  })
})

describe('«Su día» with autonomy', () => {
  it('shows what she did with its cost, what she kept and her orders', () => {
    wrap(<PresenceAutonomy index={2} />)
    const did = screen.getByTestId('presence-did')
    expect(within(did).getByText(action().summary)).toBeTruthy()
    expect(within(did).getByText(/1500 tokens · 0,01/)).toBeTruthy()
    expect(within(screen.getByTestId('presence-kept')).getByText('No se pudo abrir un PR: «Panel»')).toBeTruthy()
    expect(within(screen.getByTestId('presence-orders')).getByText('Lo hizo 2 veces')).toBeTruthy()
  })

  it('shows nothing on an Engine without autonomy, and only the sections with something', () => {
    usePresenceStore.setState({ autonomy: null })
    const { container, unmount } = wrap(<PresenceAutonomy index={2} />)
    expect(container.textContent).toBe('')
    unmount()
    usePresenceStore.setState({ autonomy: AUTONOMY, orders: [], actions: [], kept: [] })
    wrap(<PresenceAutonomy index={2} />)
    expect(screen.queryByTestId('presence-did')).toBeNull()
    expect(screen.queryByTestId('presence-orders')).toBeNull()
    // Nothing to brake: no brake.
    expect(screen.queryByTestId('presence-auto-brake')).toBeNull()
  })

  it('offers the brake when all she does on her own is watch an inbox, or while she is acting', () => {
    const inbox = { id: 'inb_page', kind: 'browser' as const, name: 'Mi mensajería', enabled: true, url: 'https://chat.example.com/' }
    usePresenceStore.setState({ autonomy: AUTONOMY, orders: [], actions: [], kept: [], messages: { inboxes: [inbox], rules: [], unknown: 'nothing', max_in_row: 3 } })
    const { unmount } = wrap(<PresenceAutonomy index={2} />)
    expect(screen.getByTestId('presence-auto-pause').textContent).toBe('Pausar autonomía')
    unmount()
    // A switched-off inbox is nothing to brake.
    usePresenceStore.setState({ messages: { inboxes: [{ ...inbox, enabled: false }], rules: [], unknown: 'nothing', max_in_row: 3 } })
    const again = wrap(<PresenceAutonomy index={2} />)
    expect(screen.queryByTestId('presence-auto-brake')).toBeNull()
    again.unmount()
    usePresenceStore.setState({ messages: null, autonomy: { ...AUTONOMY, running: true } })
    wrap(<PresenceAutonomy index={2} />)
    expect(screen.getByTestId('presence-auto-pause')).toBeTruthy()
  })

  it('says what pausing and switching off really do', () => {
    // Paused: nothing on her own, but she answers.
    expect(t('presence.settings.autoPausedHint')).not.toMatch(/Nada la despierta/)
    expect(t('presence.settings.autoPausedHint')).toContain('Si le hablas, te contesta')
    // Pause stops what wakes her on her own, never the reports of chats she watches.
    expect(t('presence.settings.autoPausedHint')).toContain('Los avisos de los chats que dejó trabajando sí le llegan')
    // Off (presence_off_v1): inboxes and channels are refused and her scheduled tasks end blocked;
    // only the reports of the chats she left working wait. Nothing promises that all of it waits.
    expect(t('presence.settings.enableHint')).toBe('Apagada no usa el modelo: no atiende tus bandejas ni tus canales, sus tareas programadas no corren solas y solo los avisos de los chats que dejó trabajando la esperan. Apagarla no borra nada.')
    for (const key of ['presence.settings.enableHint', 'presence.settings.enableHintOlder', 'presence.settings.autoPausedHint', 'presence.settings.autoPausedOff'] as const) {
      expect(t(key)).not.toMatch(/lo que llegue te espera|en absoluto/)
      expect(translate('en', key)).not.toMatch(/whatever arrives waits|at all/)
    }
  })

  it('undoes what she did', async () => {
    const undo = vi.spyOn(engineApi, 'presenceActionUndo').mockResolvedValue({
      action: action({ undo: [{ kind: 'archive_chat', label: 'Arreglar el build', state: 'undone' }] }),
    })
    wrap(<PresenceAutonomy index={2} />)
    await userEvent.click(screen.getByTestId('presence-action-undo'))
    expect(undo).toHaveBeenCalledWith('act_1', 'local')
    await waitFor(() => expect(screen.queryByTestId('presence-action-undo')).toBeNull())
  })

  it('pauses her, and pauses or removes an order', async () => {
    const set = vi.spyOn(engineApi, 'presenceSetAutonomy').mockResolvedValue({
      presence: { enabled: true, session: null, autonomy: { ...AUTONOMY, paused: true } },
    } as never)
    const update = vi.spyOn(engineApi, 'presenceOrderUpdate').mockResolvedValue({ order: order({ status: 'paused' }) })
    const remove = vi.spyOn(engineApi, 'presenceOrderDelete').mockResolvedValue({ deleted: 'ord_1' })
    wrap(<PresenceAutonomy index={2} />)
    await userEvent.click(screen.getByTestId('presence-auto-pause'))
    expect(set).toHaveBeenCalledWith({ paused: true }, 'local')
    await waitFor(() => expect(screen.getByText('Autonomía en pausa: no actúa sola.')).toBeTruthy())
    await userEvent.click(screen.getByTestId('presence-order-toggle'))
    expect(update).toHaveBeenCalledWith('ord_1', { status: 'paused' }, 'local')
    await waitFor(() => expect(screen.getByText('En pausa')).toBeTruthy())
    await userEvent.click(screen.getByTestId('presence-order-delete'))
    expect(remove).toHaveBeenCalledWith('ord_1', 'local')
    await waitFor(() => expect(screen.queryByTestId('presence-orders')).toBeNull())
  })

  it('marks what she kept as seen', async () => {
    const seen = vi.spyOn(engineApi, 'presenceInboxSeen').mockResolvedValue({ ok: true })
    wrap(<PresenceAutonomy index={2} />)
    await userEvent.click(screen.getByTestId('presence-kept-seen'))
    expect(seen).toHaveBeenCalledWith({ ids: ['inb_1'] }, 'local')
    await waitFor(() => expect(screen.queryByTestId('presence-kept')).toBeNull())
  })
})

describe('Ajustes → Presencia → Autonomía', () => {
  it('says that off she does not use the model only when the Engine where she lives keeps it (presence_off_v1)', () => {
    const here = { engine: 'local', name: 'PC', machineName: 'pc', kind: 'local' as const, state: 'ready' as const, environmentId: 'env_pc' }
    usePresenceStore.setState({ engine: 'local' })
    useEnvironments.setState({ environments: [{ ...here, capabilities: { presence_v1: true, presence_off_v1: true } }] })
    const keeps = wrap(<AutonomySettings />)
    expect(screen.getByText(`${t('presence.settings.autoPausedHint')} Apagada, en cambio, no usa el modelo.`)).toBeTruthy()
    keeps.unmount()
    useEnvironments.setState({ environments: [{ ...here, capabilities: { presence_v1: true } }] })
    wrap(<AutonomySettings />)
    expect(screen.getByText(t('presence.settings.autoPausedHint'))).toBeTruthy()
    expect(screen.queryByText(/no usa el modelo/)).toBeNull()
  })

  it('sets the brake, quiet hours, caps and the pulse', async () => {
    const set = vi.spyOn(engineApi, 'presenceSetAutonomy').mockImplementation(async (change) => ({
      presence: { enabled: true, session: null, autonomy: { ...usePresenceStore.getState().autonomy!, ...change } },
    }) as never)
    wrap(<AutonomySettings />)
    await userEvent.click(screen.getByTestId('presence-autonomy-quiet'))
    expect(set).toHaveBeenLastCalledWith({ quiet_hours: { start: '22:00', end: '07:00' } }, 'local')
    await waitFor(() => expect(screen.getByTestId('presence-autonomy-quiet-hours')).toBeTruthy())
    const day = screen.getByTestId('presence-autonomy-budget-day')
    await userEvent.type(day, '2,5{Enter}')
    expect(set).toHaveBeenLastCalledWith({ budget_day_usd: 2.5 }, 'local')
    await userEvent.clear(day)
    await userEvent.type(day, '-1{Enter}')
    expect(set).toHaveBeenCalledTimes(2)
    await userEvent.click(screen.getByTestId('presence-autonomy-paused'))
    expect(set).toHaveBeenLastCalledWith({ paused: true }, 'local')
  })
})

describe('«Mientras no estabas» with autonomy', () => {
  const since = Date.parse('2026-12-15T13:00:00Z')
  const base = { since, presenceId: 'p', profileId: null, attention: {}, pending: {}, notifications: [], titleOf: (id: string) => id, noticeTitle: () => '' }

  it('tells what she did and what she kept, without repeating the chats or the bell', () => {
    const items = buildBriefing({
      ...base,
      actions: [action(), action({ id: 'act_log', attention: 'log' }), action({ id: 'act_run', status: 'running', ended_at: null }), action({ id: 'act_old', ended_at: '2026-12-15T12:00:00Z' })],
      kept: [kept(), kept({ id: 'inb_chat', event: 'turn.failed', category: 'chat_failed' }), kept({ id: 'inb_now', attention: 'now' })],
      keptTitle: (item) => itemText(item, t),
    })
    expect(items.map((item) => item.id)).toEqual(['action:act_1', 'kept:inb_1'])
    expect(items[0]).toMatchObject({ kind: 'action', sessionId: 'p', turnId: 'turn_9' })
    expect(items[1]).toMatchObject({ kind: 'kept', title: 'No se pudo abrir un PR: «Panel»' })
  })
})
