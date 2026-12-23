// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import type { TurnTimeline } from './types'
import TurnTimelineView from './TurnTimelineView'
import { createInitialTimelineState, engineEventAction, turnTimelineReducer } from './turnTimelineReducer'
import { useActivityDisclosure } from '../../stores/activityDisclosure'
import { engineApi } from '../../services/engine'

const base: TurnTimeline = {
  turnId: 't1', sessionId: 's1', status: 'running', startedAt: 1_000,
  userMessage: 'Hola', items: [],
}

afterEach(() => { cleanup(); useActivityDisclosure.getState().reset() })

function view(timeline: TurnTimeline, now: number, resolve = vi.fn()) {
  return render(<I18nProvider lang="es"><TurnTimelineView timeline={timeline} now={now} onResolveApproval={resolve} onContinue={vi.fn()} /></I18nProvider>)
}

describe('TurnTimelineView', () => {
  it('says the verification outcome it got, with its reasons (#66c)', async () => {
    const verification = (id: string, outcome: string, reasons: string[]) => ({ id, type: 'verification' as const, activitySeq: 1, occurredAt: 1_500, status: 'completed' as const, outcome, reasons })
    view({ ...base, items: [verification('verification:a', 'IMPLEMENTED_UNVERIFIED', ['no validation evidence recorded'])] }, 2_000)
    const row = screen.getByTestId('verification-row')
    expect(row.getAttribute('data-tone')).toBe('warn')
    expect(screen.getByText('Sin evidencia de que funcione')).toBeTruthy()
    expect(screen.queryByText('Verificación completada')).toBeNull()
    await userEvent.click(screen.getByText('Sin evidencia de que funcione'))
    expect(screen.getByText('no validation evidence recorded')).toBeTruthy()
    cleanup()
    view({ ...base, items: [verification('verification:b', 'DONE', [])] }, 2_000)
    expect(screen.getByText('Verificado')).toBeTruthy()
    expect(screen.getByTestId('verification-row').getAttribute('data-tone')).toBe('done')
    // Without reasons there is nothing to unfold: the row does not open.
    await userEvent.click(screen.getByText('Verificado'))
    expect(screen.getByTestId('verification-row').hasAttribute('open')).toBe(false)
    expect(screen.getByTestId('verification-row').querySelector('[data-activity-body]')).toBeNull()
  })
  it('presents a completed plan in its own card', () => {
    view({ ...base, mode: 'plan', status: 'completed', completedAt: 2_000, items: [{ id: 'model:p', type: 'model', activitySeq: 1, occurredAt: 2_000, modelCallId: 'p', status: 'completed', content: '1. Revisar requisitos\n2. Implementar', outputKind: 'final' }] }, 2_000)
    expect(screen.getByRole('region', { name: 'Plan propuesto' })).toBeTruthy()
    expect(screen.getByText('Revisar requisitos')).toBeTruthy()
  })
  it('a running turn shows only its work: the live status is above the composer (plan C)', () => {
    const rendered = view({ ...base, items: [{ id: 'system:prep', type: 'system', activitySeq: 0, occurredAt: 1_010, kind: 'turn_preparing' }] }, 3_000)
    expect(document.querySelector('[data-live-activity]')).toBeNull()
    expect(screen.queryByText('Preparando el turno…')).toBeNull()
    rendered.rerender(<I18nProvider lang="es"><TurnTimelineView timeline={{ ...base, items: [{ id: 'tool:a', type: 'tool', activitySeq: 1, occurredAt: 2_900, toolCallId: 'a', tool: 'fs.read', status: 'running' }] }} now={3_000} onResolveApproval={vi.fn()} onContinue={vi.fn()} /></I18nProvider>)
    expect(document.querySelector('[data-live-activity]')).toBeNull()
    expect(document.querySelector('[data-operation-group]')).not.toBeNull()
    rendered.rerender(<I18nProvider lang="es"><TurnTimelineView timeline={{ ...base, status: 'completed', completedAt: 2_000, items: [{ id: 'model:m1', type: 'model', activitySeq: 1, occurredAt: 2_000, modelCallId: 'm1', status: 'completed', content: 'Hola', outputKind: 'final' }] }} now={2_000} onResolveApproval={vi.fn()} onContinue={vi.fn()} /></I18nProvider>)
    expect(screen.getAllByText('Hola')).toHaveLength(2)
    expect(screen.queryByText(/acciones/)).toBeNull()
    expect(screen.queryByText('Completado')).toBeNull()
  })

  it('resolves an approval from its chronological row', async () => {
    const resolve = vi.fn()
    view({ ...base, status: 'approval', items: [{ id: 'approval:p1', type: 'approval', activitySeq: 1, occurredAt: 1_100, approvalId: 'p1', status: 'pending', capability: 'shell.exec', risk: 'high', description: 'Ejecutar comando' }] }, 1_200, resolve)
    await userEvent.click(screen.getByRole('button', { name: 'Permitir una vez' }))
    expect(resolve).toHaveBeenCalledWith('p1', 'allow_once')
  })

  it('shows cancelling immediately and disables pending approval controls', () => {
    view({ ...base, status: 'cancelling', items: [{ id: 'approval:p1', type: 'approval', activitySeq: 1, occurredAt: 1_100, approvalId: 'p1', status: 'resolving', capability: 'shell.exec', risk: 'high', description: 'Ejecutar comando' }] }, 1_101)
    expect(screen.getByRole('button', { name: 'Permitir una vez' }).hasAttribute('disabled')).toBe(true)
  })

  it('does not offer a reusable grant when the engine forbids it', () => {
    view({ ...base, status: 'approval', items: [{ id: 'approval:p1', type: 'approval', activitySeq: 1, occurredAt: 1_100, approvalId: 'p1', status: 'pending', capability: 'fs.write', risk: 'high', description: 'Archivo sensible', choices: ['deny', 'allow_once'], reusable: false }] }, 1_200)
    expect(screen.getByRole('button', { name: 'Permitir una vez' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'En este chat' })).toBeNull()
  })

  it('scopes follow the conversation: «in this chat» loose, «in this session» and «always» in a project (#56)', async () => {
    const resolve = vi.fn()
    const approval = { id: 'approval:p1', type: 'approval' as const, activitySeq: 1, occurredAt: 1_100, approvalId: 'p1', status: 'pending' as const, capability: 'network.outbound', target: 'api.example.com', risk: 'medium', description: 'Enviar datos' }
    const legacy = view({ ...base, status: 'approval', items: [approval] }, 1_200, resolve)
    expect(screen.queryByRole('button', { name: /Siempre/ })).toBeNull()
    legacy.unmount()
    const offered = { ...approval, choices: ['deny', 'allow_once', 'allow_session', 'allow_project'], grantScope: 'project' as const }
    const project = view({ ...base, status: 'approval', items: [offered] }, 1_200, resolve)
    await userEvent.click(screen.getByRole('button', { name: 'Siempre en este proyecto' }))
    expect(resolve).toHaveBeenCalledWith('p1', 'allow_project')
    expect(screen.getByRole('button', { name: 'En esta sesión' })).toBeTruthy()
    project.unmount()
    // A loose chat: «in this chat», never «always» (even from an older Engine).
    view({ ...base, status: 'approval', items: [{ ...offered, grantScope: 'chats' as const }] }, 1_200, resolve)
    expect(screen.getByRole('button', { name: 'En este chat' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Siempre/ })).toBeNull()
  })

  it('a connector tool offers «always for this tool», in a loose chat too (mcp_tool_permissions_v1)', async () => {
    const resolve = vi.fn()
    const approval = { id: 'approval:p2', type: 'approval' as const, activitySeq: 1, occurredAt: 1_100, approvalId: 'p2', status: 'pending' as const, capability: 'mcp.tool', target: 'notion.create_page', risk: 'medium', description: 'Crear una página', choices: ['deny', 'allow_once', 'allow_session', 'allow_project'], grantScope: 'mcp_tool' as const }
    view({ ...base, status: 'approval', items: [approval] }, 1_200, resolve)
    expect(screen.getByRole('button', { name: 'En esta conversación' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Siempre para esta herramienta' }))
    expect(resolve).toHaveBeenCalledWith('p2', 'allow_project')
  })

  it('says how far «in this chat» goes when it is bound to one app (grant_binding_v1)', () => {
    const approval = { id: 'approval:p3', type: 'approval' as const, activitySeq: 1, occurredAt: 1_100, approvalId: 'p3', status: 'pending' as const, capability: 'desktop.commit', target: 'send|click «Enviar» (button) — Outlook', grantTarget: 'send|outlook', ruleId: 'desktop_commit', risk: 'high', description: 'it cannot be undone beyond this PC', choices: ['deny', 'allow_once', 'allow_session'] }
    const open = view({ ...base, status: 'approval', items: [approval] }, 1_200)
    expect(screen.getByText('Clic en «Enviar» (botón) — Outlook')).toBeTruthy()
    expect(screen.getByTestId('approval-covers').textContent).toBe('Si lo dejas permitido, vale solo para enviar desde Outlook.')
    open.unmount()
    // Nothing to keep allowed, or already answered: no such line.
    const once = view({ ...base, status: 'approval', items: [{ ...approval, choices: ['deny', 'allow_once'] }] }, 1_200)
    expect(screen.queryByTestId('approval-covers')).toBeNull()
    once.unmount()
    view({ ...base, status: 'running', items: [{ ...approval, status: 'allowed' as const }] }, 1_200)
    expect(screen.queryByTestId('approval-covers')).toBeNull()
  })

  it('what keeping it allowed covers breaks a long path like the line above it, instead of running out of the card', () => {
    const folder = 'D:/Clientes/Proyecto-con-un-nombre-muy-largo-sin-espacios/entregas/2026/diciembre/versiones-finales-aprobadas'
    const approval = { id: 'approval:p5', type: 'approval' as const, activitySeq: 1, occurredAt: 1_100, approvalId: 'p5', status: 'pending' as const, capability: 'fs.write', target: `${folder}/informe.pdf`, grantTarget: folder, ruleId: 'write_outside_root', risk: 'high', description: 'fs.write', choices: ['deny', 'allow_once', 'allow_session'] }
    view({ ...base, status: 'approval', items: [approval] }, 1_200)
    const covers = screen.getByTestId('approval-covers')
    expect(covers.textContent).toBe(`Si lo dejas permitido, vale solo para escribir en ${folder}.`)
    // The line above breaks anywhere (break-all); this one is prose, so it breaks only where a word does not fit.
    expect(screen.getByText(`${folder}/informe.pdf`).className).toMatch(/\bbreak-all\b/)
    expect(covers.className).toMatch(/\[overflow-wrap:anywhere\]/)
    expect(covers.className).toMatch(/\bmin-w-0\b/)
  })

  it('a card the new permissions refuse is withdrawn, not denied by the owner (permission_live_v1)', () => {
    const approval = { id: 'approval:p4', type: 'approval' as const, activitySeq: 1, occurredAt: 1_100, approvalId: 'p4', status: 'denied' as const, decision: 'deny', capability: 'fs.write', target: 'a.txt', risk: 'medium', description: 'Escribir' }
    const withdrawn = view({ ...base, status: 'running', items: [{ ...approval, reason: 'permission_changed' }] }, 1_200)
    expect(screen.getByText('Retirada')).toBeTruthy()
    expect(screen.queryByText('Denegado')).toBeNull()
    expect(screen.getByTestId('approval-withdrawn').textContent).toBe('Cambiaste los permisos y ya no dejan este paso: Rinari siguió sin él.')
    expect(screen.queryByRole('button', { name: 'Permitir una vez' })).toBeNull()
    withdrawn.unmount()
    view({ ...base, status: 'running', items: [approval] }, 1_200)
    expect(screen.getByText('Denegado')).toBeTruthy()
    expect(screen.queryByTestId('approval-withdrawn')).toBeNull()
  })

  it('says why in the owner language, not the Engine text (#56)', () => {
    view({ ...base, status: 'approval', items: [{ id: 'approval:p1', type: 'approval', activitySeq: 1, occurredAt: 1_100, approvalId: 'p1', status: 'pending', capability: 'shell.exec', target: 'npm test', risk: 'medium', description: 'shell.exec: read-only mode: a command could change files, so each one is asked', ruleId: 'read_only_command' }] }, 1_200)
    expect(screen.getByText('Correr un comando en modo solo lectura (podría cambiar archivos)')).toBeTruthy()
    expect(screen.queryByText(/read-only mode/)).toBeNull()
  })

  it('in read-only, the lasting answer names that it covers only this command', () => {
    view({ ...base, status: 'approval', items: [{ id: 'approval:p1', type: 'approval', activitySeq: 1, occurredAt: 1_100, approvalId: 'p1', status: 'pending', capability: 'shell.exec', target: 'npm test', risk: 'medium', description: 'x', ruleId: 'read_only_command', choices: ['deny', 'allow_once', 'allow_session'], grantScope: 'project' as const }] }, 1_200)
    expect(screen.getByRole('button', { name: 'Este comando, en esta sesión' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'En esta sesión' })).toBeNull()
  })

  it('names the rule that asked in plain words, and warns after external content', () => {
    view({ ...base, status: 'approval', items: [{ id: 'approval:p1', type: 'approval', activitySeq: 1, occurredAt: 1_100, approvalId: 'p1', status: 'pending', capability: 'network.outbound', target: 'api.example.com', risk: 'high', description: 'http.request: sending data to api.example.com, after reading external content in this turn', ruleId: 'external_content_send' }] }, 1_200)
    expect(screen.getByText('Enviar datos después de leer contenido externo')).toBeTruthy()
    expect(screen.getByText('http.request')).toBeTruthy()
    expect(screen.getByText('alto')).toBeTruthy()
    expect(screen.getByText(/Revisa que este envío sea lo que pediste/)).toBeTruthy()
  })

  it('a scheduled run offers to allow the capability for the whole task', async () => {
    const grant = vi.spyOn(engineApi, 'scheduleGrant').mockResolvedValue({} as never)
    const resolve = vi.fn()
    const approval = { id: 'approval:p1', type: 'approval' as const, activitySeq: 1, occurredAt: 1_100, approvalId: 'p1', status: 'pending' as const, capability: 'shell.exec', target: 'backup.ps1', risk: 'high', description: 'Ejecutar comando' }
    const rendered = view({ ...base, status: 'approval', items: [approval] }, 1_200, resolve)
    expect(screen.queryByRole('button', { name: 'Permitir para esta tarea' })).toBeNull()
    rendered.unmount()
    view({ ...base, status: 'approval', origin: { kind: 'schedule' }, items: [approval] }, 1_200, resolve)
    await userEvent.click(screen.getByRole('button', { name: 'Permitir para esta tarea' }))
    // The card too: the task keeps what this one covers, not the whole rule.
    expect(grant).toHaveBeenCalledWith({ sessionId: 's1', capability: 'shell.exec', target: 'backup.ps1', approvalId: 'p1' })
    expect(resolve).toHaveBeenCalledWith('p1', 'allow_session')
    grant.mockRestore()
  })

  it('a turn that changed files keeps only the count in its footer: the list lives in the Summary (0.4.6)', () => {
    view({ ...base, status: 'completed', completedAt: 2_000, items: [
      { id: 'model:m1', type: 'model', activitySeq: 1, occurredAt: 1_500, modelCallId: 'm1', status: 'completed', content: 'Listo', outputKind: 'final' },
      { id: 'changeset:c1', type: 'changeset', activitySeq: 2, occurredAt: 1_600, changesetId: 'c1', turnId: 't1', status: 'active', additions: 2, deletions: 1, undoable: true, attributionComplete: true, warnings: [], files: [{ path: 'a.ts', absolute_path: '/repo/a.ts', kind: 'modified', additions: 2, deletions: 1, ownership: 'agent', confidence: 'exact', binary: false, sensitive: false, diff: '+ok', diff_truncated: false, undoable: true }] },
    ] }, 2_000)
    expect(screen.getByText('Listo')).toBeTruthy()
    expect(screen.getByText('1 archivo cambiado')).toBeTruthy()
    expect(screen.queryByText('modificado')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })
})


it('opens an agent card with its own messages and execution context', async () => {
  view({ ...base, items: [{
    id: 'agent:a', type: 'agent', activitySeq: 1, occurredAt: 1_100,
    agentId: 'a', agent: 'explore', phase: 'started', status: 'running',
    objective: 'Inspeccionar SSH', cwd: 'C:/Proyecto', profile: 'full-access',
    items: [{ id: 'model:child', type: 'model', activitySeq: 2, occurredAt: 1_200, modelCallId: 'child', status: 'completed', content: 'Hardware encontrado', outputKind: 'progress' }],
  }] }, 1_300)
  const action = screen.getByText('Ver actividad')
  await userEvent.click(action)
  expect(action.closest('details')?.hasAttribute('open')).toBe(true)
  expect(screen.getByText('Hardware encontrado')).toBeTruthy()
  expect(screen.getByText('Inspeccionar SSH')).toBeTruthy()
  expect(screen.getByText('full-access · C:/Proyecto')).toBeTruthy()
})

it('offers to compact and continue when a compaction stopped the turn', async () => {
  const compact = vi.spyOn(engineApi, 'contextCompact').mockResolvedValue({} as never)
  view({ ...base, status: 'failed', completedAt: 2_000, items: [{
    id: 'context:c1', type: 'context', activitySeq: 1, occurredAt: 1_100, sessionId: 's1',
    status: 'failed', reason: 'automatic', error: 'The summarizer did not return a complete text summary (it returned no text).',
  }] as TurnTimeline['items'] }, 2_000)
  await userEvent.click(screen.getByText('Compactar y continuar'))
  expect(compact).toHaveBeenCalledWith('s1', 'Continúa')
  await userEvent.click(screen.getByText('Solo compactar'))
  expect(compact).toHaveBeenLastCalledWith('s1')
})

describe('agent activity follows its own end', () => {
  type Child = NonNullable<Extract<TurnTimeline['items'][number], { type: 'agent' }>['items']>[number]
  const message = (n: number, content = 'Paso ' + n): Child => ({ id: 'model:c' + n, type: 'model', activitySeq: n + 1, occurredAt: 1_100 + n, modelCallId: 'c' + n, status: 'completed', content, outputKind: 'progress' })
  const agent = (status: 'running' | 'completed', items: Child[]): TurnTimeline => ({ ...base, items: [{
    id: 'agent:a', type: 'agent', activitySeq: 1, occurredAt: 1_100, agentId: 'a', agent: 'explore', phase: status === 'running' ? 'started' : 'terminal', status, items,
  }] })
  /** Geometría simulada: viewport de 300 px y contenido de `height` px. */
  function geometry(height: { value: number }) {
    const box = screen.getByTestId('agent-activity')
    let top = 0
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => height.value })
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 300 })
    Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = Math.min(v, Math.max(0, height.value - 300)) } })
    return box
  }
  const render2 = (timeline: TurnTimeline) => <I18nProvider lang="es"><TurnTimelineView timeline={timeline} now={1_300} onResolveApproval={vi.fn()} onContinue={vi.fn()} /></I18nProvider>

  it('a running agent opens at its end, follows new and growing messages, pauses when the reader scrolls up and resumes with «Ir al final»', async () => {
    const height = { value: 1_000 }
    const rendered = view(agent('running', [message(1)]), 1_300)
      fireEvent.click(screen.getByText('Ver actividad'))
    const box = geometry(height)
    fireEvent(screen.getByTestId('agent-card'), new Event('toggle'))
    await waitFor(() => expect(box.scrollTop).toBe(700))

    height.value = 1_400
    rendered.rerender(render2(agent('running', [message(1), message(2)])))
    expect(box.scrollTop).toBe(1_100)
    // Un mensaje existente que crece, sin elementos nuevos.
    height.value = 1_600
    rendered.rerender(render2(agent('running', [message(1), message(2, 'Paso 2, más largo')])))
    expect(box.scrollTop).toBe(1_300)

    box.scrollTop = 200
    fireEvent.scroll(box)
    height.value = 2_000
    rendered.rerender(render2(agent('running', [message(1), message(2), message(3)])))
    expect(box.scrollTop).toBe(200)
    await userEvent.click(screen.getByRole('button', { name: 'Ir al final' }))
    expect(box.scrollTop).toBe(1_700)
    expect(screen.queryByRole('button', { name: 'Ir al final' })).toBeNull()
    height.value = 2_400
    rendered.rerender(render2(agent('completed', [message(1), message(2), message(3), message(4)])))
    expect(box.scrollTop).toBe(2_100)
  })

  it('a finished agent opens from the start, to be read', async () => {
    view(agent('completed', [message(1), message(2)]), 1_300)
      await userEvent.click(screen.getByText('Ver actividad'))
    const box = geometry({ value: 1_000 })
    await waitFor(() => expect(box.closest('details')?.hasAttribute('open')).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(box.scrollTop).toBe(0)
  })
})

describe('fallback model (#80)', () => {
  it('says the turn went on with the fallback and why', () => {
    view({ ...base, items: [{ id: 'system:f', type: 'system', activitySeq: 1, occurredAt: 1_100, kind: 'model_fallback', label: 'backup-model', status: 'QUOTA_EXHAUSTED' }] }, 1_200)
    expect(screen.getByTestId('model-fallback').textContent).toBe('Seguí con backup-model porque se acabaron los límites del modelo principal.')
  })

  const ev = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload: { session_id: 's', turn_id: 't', model_call_id: 'm1', ...payload } }, 1_000)!
  const half = () => [
    ev('turn.started', { message: 'hola' }),
    ev('model.started', { activity_seq: 1 }),
    ev('model.content.delta', { delta: 'a medias ', activity_seq: 1 }),
  ].reduce((state, action) => turnTimelineReducer(state, action), createInitialTimelineState())
  const written = (state: ReturnType<typeof half>) => state.timelines.t.items.filter((item) => item.type === 'model').map((item) => item.content)

  // Nunca salía: el evento se tomaba por uno más de la llamada, y lo que había
  // escrito el primer modelo quedaba pegado a la respuesta del segundo.
  it('says it when the event comes, and the answer starts again', () => {
    let state = turnTimelineReducer(half(), ev('model.fallback', { from_model: 'a', to_model: 'backup-model', reason: 'SERVER_ERROR', activity_seq: 1 }))
    expect(written(state)).toEqual([''])
    state = turnTimelineReducer(state, ev('model.content.delta', { delta: 'entera', activity_seq: 1 }))
    expect(written(state)).toEqual(['entera'])
    view(state.timelines.t, 1_200)
    expect(screen.getByTestId('model-fallback').textContent).toBe('Seguí con backup-model porque el proveedor del modelo principal falló.')
  })

  it('says why the fallback was not used, and keeps what was written', () => {
    const skipped = { from_model: 'a', to_model: 'a', reason: 'SERVER_ERROR', skipped: true, skipped_model: 'backup-model', activity_seq: 1 }
    const state = turnTimelineReducer(half(), ev('model.fallback', { ...skipped, skip_reason: 'window' }))
    expect(written(state)).toEqual(['a medias '])
    const { unmount } = view(state.timelines.t, 1_200)
    expect(screen.queryByTestId('model-fallback')).toBeNull()
    expect(screen.getByTestId('fallback-skipped').textContent).toBe('No usé backup-model como respaldo porque esta conversación no le cabe.')
    unmount()
    const failed = turnTimelineReducer(half(), ev('model.fallback', { ...skipped, skip_reason: 'failed', skip_message: 'summary refused' }))
    view(failed.timelines.t, 1_200)
    expect(screen.getByTestId('fallback-skipped').textContent).toBe('No usé backup-model como respaldo porque no se pudo preparar la conversación para él.summary refused')
  })

  it('a turn rebuilt after reconnecting says it too', () => {
    const call = { event: 'model.content.completed', model_call_id: 'm1', from_model: 'a', to_model: 'backup-model', reason: 'TIMEOUT', content: 'entera', output_kind: 'progress', activity_seq: 1 }
    const state = turnTimelineReducer(createInitialTimelineState(), { type: 'snapshot/restored', snapshot: { active_turns: [{ turn_id: 't', session_id: 's', status: 'running', activities: [call] }] }, now: 1_000 })
    expect(written(state)).toEqual(['entera'])
    expect(state.timelines.t.items.find((item) => item.type === 'system')).toMatchObject({ kind: 'model_fallback', label: 'backup-model', status: 'TIMEOUT' })
  })

  it('told again after reconnecting, it leaves what the second model wrote', () => {
    const fallback = { from_model: 'a', to_model: 'backup-model', reason: 'TIMEOUT', activity_seq: 1 }
    const state = [ev('model.fallback', fallback), ev('model.content.delta', { delta: 'entera', activity_seq: 1 })].reduce((all, action) => turnTimelineReducer(all, action), half())
    const call = { ...fallback, event: 'model.tool_input', model_call_id: 'm1', tool: 'fs.write', chars: 900, content: 'entera' }
    const back = turnTimelineReducer(state, { type: 'snapshot/restored', snapshot: { active_turns: [{ turn_id: 't', session_id: 's', status: 'running', activities: [call] }] }, now: 1_000 })
    expect(written(back)).toEqual(['entera'])
    expect(back.timelines.t.items.filter((item) => item.type === 'system')).toHaveLength(1)
  })
})

describe('learned protocol (#94)', () => {
  it('says the model uses another protocol and the turn went on', () => {
    view({ ...base, items: [{ id: 'system:p', type: 'system', activitySeq: 1, occurredAt: 1_100, kind: 'protocol_learned', label: 'gemini-4-argon-contributor', status: 'google' }] }, 1_200)
    expect(screen.getByTestId('protocol-learned').textContent).toBe('gemini-4-argon-contributor usa el protocolo de Google; Rinari lo cambió y siguió.')
  })
})

it('file.presented shows its card outside the folded activity and speech.setup_needed points to Dictation (#35, #36)', () => {
  const NOW_P = 1_700_000_000_000
  const ev = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload: { session_id: 's', turn_id: 't', ...payload } }, NOW_P)!
  let state = turnTimelineReducer(createInitialTimelineState(), ev('turn.started', { message: 'haz la canción' }))
  state = turnTimelineReducer(state, ev('file.presented', { present_id: 'c1', activity_seq: 2, items: [
    { kind: 'audio', name: 'cancion.mp3', path: 'C:/out/cancion.mp3', size_bytes: 2048, caption: 'versión final' },
    { kind: 'folder', name: 'salida', path: 'C:/out/salida', entry_count: 2, entries: ['a.png', 'b.png'] },
  ] }))
  state = turnTimelineReducer(state, ev('speech.setup_needed', { reason: 'NOT_INSTALLED', tool: 'audio.transcribe', file: 'cancion.mp3', activity_seq: 3 }))
  state = turnTimelineReducer(state, ev('turn.completed', { content: 'Listo', activity_seq: 4 }))
  const timeline = state.timelines.t
  render(<I18nProvider lang="es"><TurnTimelineView timeline={timeline} now={NOW_P} onResolveApproval={() => {}} /></I18nProvider>)
  const card = screen.getByTestId('presented-files')
  expect(card.textContent).toContain('cancion.mp3')
  expect(card.textContent).toContain('versión final')
  expect(card.textContent).toContain('2 elementos')
  expect(card.querySelector('[data-present-kind="audio"] a')?.getAttribute('data-file-path')).toBe('C:/out/cancion.mp3')
  expect(screen.getByTestId('speech-setup').textContent).toContain('Instalarlo en Ajustes → Dictado')
})

it('#30: checklist.update rows only show with technical names', async () => {
  const { useUIStore } = await import('../../stores/ui')
  const timeline: TurnTimeline = {
    turnId: 't9', sessionId: 's1', status: 'running', startedAt: 1_000, userMessage: 'haz tres cosas',
    items: [
      { id: 'tool:c1', type: 'tool', activitySeq: 1, occurredAt: 1_100, toolCallId: 'c1', tool: 'checklist.update', status: 'completed' },
      { id: 'tool:c2', type: 'tool', activitySeq: 2, occurredAt: 1_200, toolCallId: 'c2', tool: 'fs.read', status: 'completed', args: { path: 'a.txt' } },
    ],
  } as TurnTimeline
  const draw = () => render(<I18nProvider lang="es"><TurnTimelineView timeline={timeline} now={3_000} onResolveApproval={vi.fn()} /></I18nProvider>)
  useUIStore.setState({ showTechnicalActivityNames: false })
  const plain = draw()
  // Without technical names only the read counts: the list is in its dock.
  expect(plain.container.textContent).not.toContain('· 2')
  expect(plain.container.textContent).not.toContain('Herramientas')
  plain.unmount()
  useUIStore.setState({ showTechnicalActivityNames: true })
  const technical = draw()
  expect(technical.container.textContent).toContain('Herramientas · Lecturas · 2')
  technical.unmount()
  useUIStore.setState({ showTechnicalActivityNames: false })
})
