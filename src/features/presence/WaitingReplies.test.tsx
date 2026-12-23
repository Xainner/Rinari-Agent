// @vitest-environment jsdom
// Responder desde su panel a lo que espera (plan 0.4.6 §11.1): aprobar, negar
// y contestar en «Te espera» sin abrir el chat.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { createRuntimeStore } from '../engine/runtimeStore'

const runtime = createRuntimeStore()
const resolveApproval = vi.fn(async () => {})
let withEngine = true
vi.mock('../engine/EngineContext', () => ({
  useEngineCommands: () => ({ runtime, resolveApproval }),
  useOptionalRuntimeStore: () => (withEngine ? runtime : null),
}))
const QUESTION = {
  request_id: 'q1',
  session_id: 'chat-1',
  turn_id: 't1',
  status: 'pending' as const,
  questions: [{ id: 'go', title: '¿Despliego?', options: [{ label: 'Sí' }, { label: 'No' }] }],
}
let questions: (typeof QUESTION)[] = []
vi.mock('../questions/usePendingQuestions', () => ({ usePendingQuestions: () => questions }))
vi.mock('../questions/Questions', () => ({
  QuestionCard: ({ request }: { request: typeof QUESTION }) => <div data-testid="question-card">{request.questions[0].title}</div>,
}))

const { default: PresencePanel } = await import('./PresencePanel')

function panel() {
  return render(
    <I18nProvider lang="es">
      <PresencePanel
        waiting={[{ id: 'chat-1', title: 'Login del panel', project: 'web' }]}
        working={[]}
        today={[]}
        schedules={false}
        onOpen={vi.fn()}
        onOpenTarget={vi.fn()}
        onOpenSchedules={vi.fn()}
      />
    </I18nProvider>,
  )
}

afterEach(() => {
  cleanup()
  questions = []
  withEngine = true
  resolveApproval.mockClear()
})

describe('«Te espera» answers in place', () => {
  it('allows or denies a chat\'s approval without opening the chat', async () => {
    act(() => runtime.getState().dispatch({
      type: 'approvals/restored',
      approvals: [{ approval_id: 'ap1', session_id: 'chat-1', turn_id: 't1', capability: 'network.outbound', target: 'github.com', risk: 'medium', description: 'Subir la rama' }],
    }))
    panel()
    const card = screen.getByTestId('presence-waiting-approval')
    expect(card.textContent).toContain('Subir la rama')
    expect(card.textContent).toContain('github.com')
    let finish = () => {}
    resolveApproval.mockImplementationOnce(() => new Promise<void>((done) => { finish = done }))
    await userEvent.click(screen.getByRole('button', { name: 'Permitir una vez' }))
    expect(resolveApproval).toHaveBeenCalledWith('ap1', 'allow_once')
    // While it is being decided, no second decision.
    expect((screen.getByRole('button', { name: 'Denegar' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => finish())
    await userEvent.click(screen.getByRole('button', { name: 'Denegar' }))
    expect(resolveApproval).toHaveBeenCalledWith('ap1', 'deny')
  })

  it('offers the lasting answers the request has, as its card does', async () => {
    act(() => runtime.getState().dispatch({
      type: 'approvals/restored',
      approvals: [{
        approval_id: 'ap2', session_id: 'chat-1', turn_id: 't1', capability: 'mcp.tool', target: 'mail.send', risk: 'medium', description: 'Enviar correo',
        grant_scope: 'mcp_tool', choices: ['deny', 'allow_once', 'allow_project'],
      }],
    }))
    panel()
    await userEvent.click(screen.getByRole('button', { name: /Siempre/ }))
    expect(resolveApproval).toHaveBeenCalledWith('ap2', 'allow_project')
  })

  it('answers a chat\'s question in place, with the question card', () => {
    questions = [QUESTION]
    panel()
    expect(screen.getByTestId('presence-waiting-replies').getAttribute('data-session-id')).toBe('chat-1')
    expect(screen.getByTestId('question-card').textContent).toBe('¿Despliego?')
  })

  it('shows nothing extra without an Engine or with nothing to answer', () => {
    withEngine = false
    questions = [QUESTION]
    panel()
    expect(screen.queryByTestId('presence-waiting-replies')).toBeNull()
    // The row itself still opens the chat.
    expect(screen.getByRole('button', { name: /Login del panel/ })).toBeTruthy()
  })
})
