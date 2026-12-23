// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { useChecklistStore } from '../checklist/checklistStore'
import type { TurnTimeline } from '../activity/types'
import TurnTimelineView from '../activity/TurnTimelineView'
import { createInitialTimelineState, turnTimelineReducer } from '../activity/turnTimelineReducer'
import type { PaneSession } from './usePaneSession'
import type { BoardPane } from '../../stores/board'
import CollapsedPaneStrip, { COLUMN_WIDTH } from './CollapsedPaneStrip'
import { collapsedVariantFor } from './BoardView'
import { PEEK_OPEN_DELAY_MS } from './PanePeek'

const running: TurnTimeline = {
  turnId: 't2', sessionId: 'ses_a', status: 'running', startedAt: Date.now() - 4_000, userMessage: 'Migra los pagos',
  items: [{ id: 'tool:a', type: 'tool', activitySeq: 1, occurredAt: Date.now() - 1_000, toolCallId: 'a', tool: 'shell.exec', status: 'running' }],
}
const finished: TurnTimeline = {
  turnId: 't1', sessionId: 'ses_a', status: 'completed', startedAt: 1_000, completedAt: 2_000, userMessage: 'Hola',
  items: [{ id: 'model:m1', type: 'model', activitySeq: 1, occurredAt: 2_000, modelCallId: 'm1', status: 'completed', content: '## Listo\nMigré los webhooks a la versión 3.', outputKind: 'final' }],
}

function session(patch: Partial<PaneSession> = {}): PaneSession {
  return {
    sessionId: 'ses_a',
    record: { id: 'ses_a', title: 'Migrar pagos a Stripe v3', model_id: 'main' },
    project: { name: 'pagos' },
    projectRoot: '/repo/pagos',
    activeModel: { alias: 'main', provider: 'local' },
    catalog: { models: [], providers: [], known: true },
    gitStatus: { status: { branch: 'stripe-v3' } },
    timelines: { t1: finished, t2: running },
    approvals: [],
    connected: true,
    availability: { state: 'ready' },
    status: { kind: 'working', sessionId: 'ses_a', turnId: 't2', latestTerminalTurnId: 't1', latestOutcome: 'completed', unread: false, unreadResultCount: 0, pendingApprovals: 0, pendingQuestions: 0, queued: 0, availability: 'ready' },
    resolveApproval: vi.fn(),
    markAllSeen: vi.fn(),
    ...patch,
  } as unknown as PaneSession
}

function mount(value: PaneSession, variant: 'column' | 'strip' = 'column', onExpand = vi.fn()) {
  render(
    <I18nProvider lang="es">
      <CollapsedPaneStrip paneId="pane_0" session={value} focused={false} variant={variant} onExpand={onExpand} onOpenSingle={vi.fn()} onRemove={vi.fn()} />
    </I18nProvider>,
  )
  return onExpand
}

beforeEach(() => {
  useChecklistStore.setState({ bySession: {} })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('collapsed pane as a column (plan-boards B.2)', () => {
  it('keeps telling its live state: title, project and branch, steps, the action and the footer', () => {
    useChecklistStore.getState().apply('ses_a', {
      session_id: 'ses_a', turn_id: 't2', revision: 1, state: 'active', explanation: '', updated_at: '',
      counts: { total: 6, completed: 4, in_progress: 1, pending: 1, blocked: 0 },
      items: [
        ...Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, content: `Paso ${i + 1}`, status: 'completed' as const })),
        { id: 's4', content: 'Integrar las ramas', status: 'in_progress' as const },
        { id: 's5', content: 'Probar', status: 'pending' as const },
      ],
    } as never, true)
    mount(session())
    const column = screen.getByRole('region', { name: 'Migrar pagos a Stripe v3' })
    expect(column.dataset.variant).toBe('column')
    expect(column.style.width).toBe(`${COLUMN_WIDTH}px`)
    expect(column.textContent).toContain('pagos · stripe-v3')
    expect(screen.getByTestId('pane-column-steps').textContent).toContain('4/6')
    expect(screen.getByTestId('pane-column-steps').textContent).toContain('Integrar las ramas · Paso 5 de 6')
    expect(screen.getByTestId('pane-column-now').textContent).toBeTruthy()
  })

  it('resolves an approval without unfolding', () => {
    const resolve = vi.fn()
    mount(session({
      approvals: [{ approval_id: 'apr_1', session_id: 'ses_a', turn_id: 't2', capability: 'shell.exec', target: 'npm test', risk: 'medium', description: 'Correr npm test' }],
      status: { kind: 'needs_you', sessionId: 'ses_a', turnId: 't2', latestTerminalTurnId: 't1', latestOutcome: 'completed', unread: false, unreadResultCount: 0, pendingApprovals: 1, pendingQuestions: 0, availability: 'ready' } as never,
      resolveApproval: resolve,
    }))
    expect(screen.getByText('Correr npm test')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Permitir una vez' }))
    expect(resolve).toHaveBeenCalledWith('apr_1', 'allow_once')
  })

  const ask = (id: string, card: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
    const events: Array<Record<string, unknown>> = [
      { event: 'turn.started', payload: { session_id: 'ses_a', turn_id: 't2', message: 'Migra', ...extra } },
      { event: 'approval.requested', payload: { session_id: 'ses_a', turn_id: 't2', approval_id: id, activity_seq: 1, capability: 'shell.exec', target: 'git push', risk: 'high', description: 'shell.exec: git push', ...card } },
    ]
    return events.reduce((state, event) => turnTimelineReducer(state, { type: 'engine/event', event: event as never, now: 1_000 }), createInitialTimelineState())
  }
  const asking = (state: ReturnType<typeof ask>, resolve = vi.fn()) => session({ approvals: state.approvals, timelines: state.timelines, resolveApproval: resolve })
  const answers = (box: HTMLElement) => within(box).getAllByRole('button').map((button) => button.textContent)

  it.each([
    ['in a project', { choices: ['deny', 'allow_once', 'allow_session', 'allow_project'], grant_scope: 'project', rule_id: 'git_remote_mutation' }, {}],
    ['in a loose chat', { choices: ['deny', 'allow_once', 'allow_session'], grant_scope: 'chats', rule_id: 'write_outside_root', grant_target: 'C:/notas' }, {}],
    ['a connector tool', { choices: ['deny', 'allow_once', 'allow_session', 'allow_project'], grant_scope: 'mcp_tool', rule_id: 'mcp_tool_ask' }, {}],
    ['one that cannot be left allowed', { choices: ['deny', 'allow_once'], grant_scope: 'project', rule_id: 'external_content_send', reusable: false }, {}],
    ['a scheduled run', { choices: ['deny', 'allow_once', 'allow_session'], grant_scope: 'project', rule_id: 'network_host' }, { origin: { kind: 'schedule', task_id: 'task_1' } }],
  ])('%s: its request is answered folded with the same choices as in the chat', (_name, card, extra) => {
    const state = ask('apr_1', card, extra)
    render(<I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t2} onResolveApproval={vi.fn()} /></I18nProvider>)
    const full = document.querySelector<HTMLElement>('.approval-card')!
    const offered = answers(full)
    expect(offered).toHaveLength(card.choices.length + ('origin' in extra ? 1 : 0))
    const title = full.querySelector('[title]')!.childNodes[0].textContent!
    const covers = within(full).queryByTestId('approval-covers')?.textContent
    cleanup()

    const resolve = vi.fn()
    mount(asking(state, resolve))
    const quick = document.querySelector<HTMLElement>('.pane-needs')!
    expect(answers(quick)).toEqual(offered)
    expect(quick.textContent).toContain(title)
    if (covers) expect(quick.textContent).toContain(covers)
    if (card.rule_id === 'external_content_send') expect(quick.querySelector('.is-warning')?.textContent).toBeTruthy()
    fireEvent.click(within(quick).getAllByRole('button').at(-1)!)
    if (!('origin' in extra)) expect(resolve).toHaveBeenCalledWith('apr_1', card.choices.at(-1))
  })

  it('a request being answered stays with its buttons off, and a double click does not answer the next one', () => {
    const state = ask('apr_1')
    const [first] = state.approvals
    const second = { ...first, approval_id: 'apr_2', card: { ...first.card!, approvalId: 'apr_2' } }
    const resolve = vi.fn()
    const view = (approvals: typeof state.approvals) => (
      <I18nProvider lang="es">
        <CollapsedPaneStrip paneId="pane_0" session={{ ...asking(state, resolve), approvals }} focused={false} variant="column" onExpand={vi.fn()} onOpenSingle={vi.fn()} onRemove={vi.fn()} />
      </I18nProvider>
    )
    const { rerender } = render(view([first, second]))
    const allow = () => screen.getByRole('button', { name: 'Permitir una vez' }) as HTMLButtonElement
    fireEvent.click(allow(), { detail: 1 })
    expect(resolve.mock.calls).toEqual([['apr_1', 'allow_once']])
    rerender(view([{ ...first, status: 'resolving' }, second]))
    expect(allow().disabled).toBe(true)
    rerender(view([second]))
    fireEvent.click(allow(), { detail: 2 })
    expect(resolve).toHaveBeenCalledTimes(1)
    fireEvent.click(allow(), { detail: 1 })
    expect(resolve).toHaveBeenLastCalledWith('apr_2', 'allow_once')
  })

  it('a finished session shows its result in one line, marked new while unread', () => {
    mount(session({
      timelines: { t1: finished },
      status: { kind: 'done', sessionId: 'ses_a', turnId: 't1', latestTerminalTurnId: 't1', latestOutcome: 'completed', unread: true, unreadResultCount: 1, pendingApprovals: 0, pendingQuestions: 0, availability: 'ready' } as never,
    }))
    const result = screen.getByTestId('pane-column-result')
    expect(result.textContent).toContain('Listo')
    expect(result.textContent).toContain('Nuevo')
  })

  it.each([
    ['nothing was checked', undefined, false, 'Finalizó'],
    ['the checks passed', 'DONE', true, 'Finalizó · Verificado'],
    ['the checks did not cover it', 'IMPLEMENTED_UNVERIFIED', false, 'Finalizó · Sin evidencia de que funcione'],
  ])('finished is not verified: %s', (_name, outcome, check, says) => {
    const items = outcome ? [{ id: 'v', type: 'verification' as const, activitySeq: 2, occurredAt: 2_000, status: 'completed', outcome }, ...finished.items] : finished.items
    mount(session({
      timelines: { t1: { ...finished, items } as TurnTimeline },
      status: { kind: 'done', sessionId: 'ses_a', turnId: 't1', latestTerminalTurnId: 't1', latestOutcome: 'completed', unread: false, unreadResultCount: 0, pendingApprovals: 0, pendingQuestions: 0, queued: 0, availability: 'ready' } as never,
    }))
    const result = screen.getByTestId('pane-column-result')
    expect(Boolean(result.querySelector('svg'))).toBe(check)
    expect(result.title).toBe(says)
  })

  it('messages waiting in its queue are said with its state', () => {
    mount(session({
      timelines: { t2: running },
      status: { kind: 'working', sessionId: 'ses_a', turnId: 't2', latestTerminalTurnId: null, latestOutcome: null, unread: false, unreadResultCount: 0, pendingApprovals: 0, pendingQuestions: 0, queued: 2, availability: 'ready' } as never,
    }), 'strip')
    expect(screen.getByRole('button', { name: 'Expandir «Migrar pagos a Stripe v3»' }).title).toContain('Trabajando · 2 mensajes en cola')
  })

  it('the peek opens after a pause, not when passing by, and Space opens it from the keyboard', () => {
    vi.useFakeTimers()
    const expand = mount(session({ timelines: { t1: finished } }), 'strip')
    const strip = screen.getByRole('region', { name: 'Migrar pagos a Stripe v3' })
    fireEvent.pointerEnter(strip)
    act(() => { vi.advanceTimersByTime(PEEK_OPEN_DELAY_MS - 100) })
    fireEvent.pointerLeave(strip)
    act(() => { vi.advanceTimersByTime(400) })
    expect(screen.queryByTestId('pane-peek')).toBeNull()

    fireEvent.pointerEnter(strip)
    act(() => { vi.advanceTimersByTime(PEEK_OPEN_DELAY_MS + 10) })
    const peek = screen.getByTestId('pane-peek')
    expect(peek.textContent).toContain('Migré los webhooks a la versión 3.')
    fireEvent.click(screen.getByRole('button', { name: 'Ver todo' }))
    expect(expand).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(screen.getByRole('button', { name: 'Expandir «Migrar pagos a Stripe v3»' }), { key: ' ', code: 'Space' })
    expect(screen.getByTestId('pane-peek')).toBeTruthy()
    expect(expand).toHaveBeenCalledTimes(1)
  })
})

describe('column or strip', () => {
  const pane = (id: string, collapsed: boolean, width = 700): BoardPane => ({ paneId: id, sessionId: `ses_${id}`, width, collapsed })
  it('is a column when every collapsed pane fits beside the open ones, a strip otherwise', () => {
    const panes = [pane('a', false), pane('b', true), pane('c', true)]
    expect(collapsedVariantFor(panes, true, 320 + 2 * COLUMN_WIDTH)).toBe('column')
    expect(collapsedVariantFor(panes, true, 320 + 2 * COLUMN_WIDTH - 1)).toBe('strip')
    expect(collapsedVariantFor(panes, false, 700 + 2 * COLUMN_WIDTH)).toBe('column')
    expect(collapsedVariantFor(panes, false, 700 + 2 * COLUMN_WIDTH - 1)).toBe('strip')
    // Not measured yet: the strip, as before.
    expect(collapsedVariantFor(panes, true, 0)).toBe('strip')
  })
})
