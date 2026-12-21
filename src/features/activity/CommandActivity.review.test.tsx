// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import TurnTimelineView from './TurnTimelineView'
import { useActivityDisclosure } from '../../stores/activityDisclosure'
import type { ToolPresentation, TurnTimeline } from './types'

afterEach(() => { cleanup(); useActivityDisclosure.getState().reset() })

function show(presentation: ToolPresentation) {
  const timeline: TurnTimeline = {
    turnId: 'review-turn', sessionId: 'review-session', status: 'completed',
    startedAt: 1000, completedAt: 2000, userMessage: 'Prueba',
    items: [{ id: 'tool:review', type: 'tool', tool: 'shell.exec',
      toolCallId: 'review', activitySeq: 1, occurredAt: 1100,
      status: presentation.status === 'failed' ? 'failed' : 'completed',
      durationMs: 500, presentation }],
  }
  const rendered = render(<I18nProvider lang="es"><TurnTimelineView timeline={timeline} now={2000} onResolveApproval={vi.fn()} onContinue={vi.fn()} /></I18nProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Ver actividad del turno' }))
  fireEvent.click(rendered.container.querySelector('details > summary')!)
  return rendered
}

it('preserves output newlines and separates stderr from stdout', () => {
  const { container } = show({ kind: 'command', command: 'echo prueba',
    cwd: 'C:\\Proyecto con espacios', exit_code: 0, status: 'success',
    stdout: 'Primera línea\nMañana', stderr: 'Aviso independiente', stderr_warning: true })
  const outputs = [...container.querySelectorAll('pre')].map(node => node.textContent)
  expect(outputs).toContain('Primera línea\nMañana')
  expect(outputs).toContain('Aviso independiente')
  expect(container.textContent).not.toContain('PS&gt;')
  expect(container.textContent).toContain('PS>')
})

it('makes timeout errors visible even when the command produced no output', () => {
  show({ kind: 'command', command: 'slow-command', status: 'failed', stdout: '', stderr: '',
    error: { code: 'TIMEOUT', message: 'Se agotó el tiempo de ejecución', retryable: true } })
  expect(screen.getByText('Se agotó el tiempo de ejecución')).toBeTruthy()
})

it('does not interpret HTML from process output', () => {
  const text = '<img src=x onerror="alert(1)">'
  const { container } = show({ kind: 'command', command: 'echo', status: 'success', stdout: text })
  expect(container.querySelector('pre')?.parentElement).toBeTruthy()
  expect(container.textContent).toContain(text)
  // The avatar of the live header is an <img>; the process output must not add one.
  expect(container.querySelector('img[src="x"]')).toBeNull()
})

it('renders structured results for tools without a model observation string', () => {
  const { container } = show({ kind: 'tool', status: 'success', data: {
    files: ['mañana.txt', 'café.md'], count: 2,
  } })
  expect(container.textContent).toContain('mañana.txt')
  expect(container.textContent).toContain('café.md')
})

it('an output the history cut can be shown whole (#91)', async () => {
  const { engineApi } = await import('../../services/engine')
  const toolOutput = vi.spyOn(engineApi, 'toolOutput').mockResolvedValue({ tool_call_id: 'review', stdout: `${'A'.repeat(20)}FIN`, stderr: null })
  const { container } = show({ kind: 'command', command: 'build', status: 'success', exit_code: 0, stdout: 'A'.repeat(20), page_truncated: true })
  fireEvent.click(screen.getByTestId('tool-output-whole'))
  await waitFor(() => expect(container.textContent).toContain('FIN'))
  expect(toolOutput).toHaveBeenCalledWith('review-session', 'review')
  expect(screen.queryByTestId('tool-output-whole')).toBeNull()
})

it('a tool result whose data the history cut can be shown whole (#91)', async () => {
  const { engineApi } = await import('../../services/engine')
  vi.spyOn(engineApi, 'toolOutput').mockResolvedValue({ tool_call_id: 'review', stdout: null, stderr: null, data: { content: 'TODO EL CONTENIDO' } })
  const { container } = show({ kind: 'tool', status: 'success', data: { content: 'TODO…' }, page_truncated: true })
  fireEvent.click(screen.getByTestId('tool-output-whole'))
  await waitFor(() => expect(container.textContent).toContain('TODO EL CONTENIDO'))
  expect(screen.queryByTestId('tool-output-whole')).toBeNull()
})

it('a non-zero exit the Engine read as expected is not painted as a failure', () => {
  // `expect_exit`: a red the model ran on purpose comes with status success.
  const { container } = show({ kind: 'command', command: 'pytest tests/test_login.py', status: 'success', exit_code: 1, stdout: '1 failed' })
  expect(exitBadge(container, 'salida 1').className).toContain('var(--success)')
})

it('without the Engine verdict, a non-zero exit is still a failure', async () => {
  const failed = show({ kind: 'command', command: 'npm test', status: 'failed', exit_code: 1 })
  expect(exitBadge(failed.container, 'salida 1').className).toContain('var(--danger)')
  cleanup()
  useActivityDisclosure.getState().reset()
  // What the reducer keeps from a presentation that says nothing about it.
  const { createInitialTimelineState, engineEventAction, turnTimelineReducer } = await import('./turnTimelineReducer')
  const state = turnTimelineReducer(createInitialTimelineState(), engineEventAction({
    type: 'event', event: 'tool.completed',
    payload: { session_id: 's', turn_id: 't', tool_call_id: 'c', tool: 'shell.exec', activity_seq: 1, presentation: { kind: 'command', exit_code: 2 } },
  }, 1000)!)
  const item = state.timelines.t.items[0]
  if (item.type !== 'tool' || !item.presentation) throw new Error('Missing tool presentation')
  expect(item.presentation.status).toBeUndefined()
  const silent = show(item.presentation)
  expect(exitBadge(silent.container, 'salida 2').className).toContain('var(--danger)')
})

/** The exit code in the command card's head (the row may repeat it in amber). */
function exitBadge(container: HTMLElement, text: string): HTMLElement {
  const head = container.querySelector('.term-card-head')
  const badge = [...(head?.querySelectorAll('span') ?? [])].find((node) => node.textContent === text)
  if (!badge) throw new Error(`No «${text}» in the command card`)
  return badge as HTMLElement
}
