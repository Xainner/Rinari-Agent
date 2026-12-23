// @vitest-environment jsdom
// Plan 0.4.0 #41: la tarjeta de cambios del turno con el estilo nuevo y la
// vista Cambios del panel lateral, que enseña el turno con colores sin git.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const projectChanges = vi.fn()
const reviewTurnChanges = vi.fn()
const previewTurnUndo = vi.fn()
const undoTurnChanges = vi.fn()
const runtimeRef = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../engine/EngineContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../engine/EngineContext')>()),
  useOptionalRuntimeStore: () => runtimeRef.current,
}))
vi.mock('../../services/engine', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/engine')>()
  return {
    ...original,
    engineApi: {
      ...original.engineApi,
      projectChanges: (...args: unknown[]) => projectChanges(...args),
      reviewTurnChanges: (...args: unknown[]) => reviewTurnChanges(...args),
      previewTurnUndo: (...args: unknown[]) => previewTurnUndo(...args),
      undoTurnChanges: (...args: unknown[]) => undoTurnChanges(...args),
    },
  }
})
vi.mock('./ChangesPanel', () => ({ default: ({ path, engine }: { path: string; engine?: string }) => <div data-testid={`repo-${path}`} data-engine={engine} /> }))

import { I18nProvider } from '../../i18n'
import { ChangeSetList } from '../activity/ChangeSetRow'
import type { ChangeSetTimelineItem } from '../activity/types'
import { engineEventAction } from '../activity/turnTimelineReducer'
import { createRuntimeStore } from '../engine/runtimeStore'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { dockNamespaceKey, resetSessionDockForTests, useSessionDockStore } from '../../stores/sessionDock'
import TurnChangesView from './TurnChangesView'

const files = [
  { path: 'src/caja/ticket.ts', absolute_path: '/repo/src/caja/ticket.ts', kind: 'modified' as const, additions: 3, deletions: 1, ownership: 'agent' as const, confidence: 'exact', binary: false, sensitive: false, diff: '@@ -1,2 +1,2 @@\n-const a = 1\n+const a = 2\n keep', diff_truncated: false, undoable: true },
  { path: 'src/caja/qr.ts', absolute_path: '/repo/src/caja/qr.ts', kind: 'created' as const, additions: 7, deletions: 0, ownership: 'agent' as const, confidence: 'exact', binary: false, sensitive: false, diff: '@@ -0,0 +1,1 @@\n+export const qr = true', diff_truncated: false, undoable: true },
]
const item: ChangeSetTimelineItem = { id: 'c1', type: 'changeset', changesetId: 'c1', turnId: 't1', activitySeq: 1, occurredAt: 1000, status: 'active', additions: 10, deletions: 1, undoable: true, attributionComplete: true, warnings: [], files }

beforeEach(() => {
  window.localStorage.clear()
  resetSessionDockForTests()
  projectChanges.mockReset()
  reviewTurnChanges.mockReset()
  reviewTurnChanges.mockResolvedValue({ changeset_id: 'c1', turn_id: 't1', files })
  previewTurnUndo.mockReset()
  undoTurnChanges.mockReset()
  runtimeRef.current = null
  // La conversación es de un servidor: todo lo suyo se pide allí, aunque en
  // Normal esté abierta otra de este equipo.
  rememberSessionEngine('ses_a', 'srv_1')
})
afterEach(() => { cleanup(); resetEnvironmentsForTests() })

it('la lista del Resumen dice cuántos archivos (bien en plural), cada uno con su tipo y su +/−', async () => {
  const review = (path?: string) => useSessionDockStore.getState().reviewTurn('ses_a', 't1', path)
  render(<I18nProvider lang="es"><ChangeSetList item={item} turnActive={false} onReview={review} /></I18nProvider>)
  const card = screen.getByTestId('turn-changes')
  expect(within(card).getByText('2 archivos cambiados')).toBeTruthy()
  expect(within(card).getByText('modificado')).toBeTruthy()
  expect(within(card).getByText('creado')).toBeTruthy()
  expect(within(card).getByText('+7')).toBeTruthy()
  // Un archivo de la lista abre Cambios del panel lateral en ese archivo.
  await userEvent.click(within(card).getByRole('button', { name: /src\/caja\/qr\.ts/ }))
  const state = useSessionDockStore.getState()
  expect(state.layoutFor('ses_a').views).toEqual(['changes'])
  expect(state.changesFocus[dockNamespaceKey(null, 'ses_a')]).toMatchObject({ turnId: 't1', path: 'src/caja/qr.ts' })
  // «Revisar» abre el turno entero.
  await userEvent.click(within(card).getByRole('button', { name: 'Revisar' }))
  expect(useSessionDockStore.getState().changesFocus[dockNamespaceKey(null, 'ses_a')]).toMatchObject({ turnId: 't1', path: undefined })
})

it('en inglés también', () => {
  render(<I18nProvider lang="en"><ChangeSetList item={{ ...item, files: [files[0]!] }} turnActive={false} /></I18nProvider>)
  expect(screen.getByText('1 file changed')).toBeTruthy()
  expect(screen.getByText('modified')).toBeTruthy()
})

it('sin git, «Este turno» enseña los archivos y el diff a color, y sin selector de alcance', async () => {
  projectChanges.mockResolvedValue({ available: false, branch: null, dirty: false, files: [] })
  useSessionDockStore.setState({ changesFocus: { [dockNamespaceKey(null, 'ses_a')]: { turnId: 't1', path: 'src/caja/ticket.ts', at: 1 } } })
  render(<I18nProvider lang="es"><TurnChangesView sessionId="ses_a" path="/repo" /></I18nProvider>)
  // Sin turnos en el runtime, el foco no basta: la vista dice que no hay cambios.
  expect(await screen.findByText('Esta conversación todavía no cambió archivos.')).toBeTruthy()
  await waitFor(() => expect(projectChanges).toHaveBeenCalledWith('/repo', 'srv_1'))
  expect(screen.queryByRole('radiogroup', { name: 'Qué cambios ver' })).toBeNull()
})

it('con git, el selector cambia a todo el repo', async () => {
  projectChanges.mockResolvedValue({ available: true, branch: 'main', dirty: true, files: [] })
  render(<I18nProvider lang="es"><TurnChangesView sessionId="ses_a" path="/repo" /></I18nProvider>)
  const scope = await screen.findByRole('radiogroup', { name: 'Qué cambios ver' })
  await userEvent.click(within(scope).getByRole('radio', { name: 'Todo el repo' }))
  expect(screen.getByTestId('repo-/repo').dataset.engine).toBe('srv_1')
})

it('«Deshacer» también está en la vista Cambios, para el turno elegido (0.4.6)', async () => {
  const runtime = createRuntimeStore()
  const at = 1_700_000_000_000
  const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, at)!
  runtime.getState().dispatch(event('turn.started', { turn_id: 't1', session_id: 'ses_a' }))
  runtime.getState().dispatch(event('turn.changes.completed', { turn_id: 't1', session_id: 'ses_a', id: 'c1', activity_seq: 1, files, warnings: [], attribution_complete: true, additions: 10, deletions: 1, undoable: true }))
  runtime.getState().dispatch(event('turn.completed', { turn_id: 't1', session_id: 'ses_a', content: 'Listo' }))
  runtimeRef.current = runtime
  previewTurnUndo.mockResolvedValue({ turn_id: 't1', operations: [{ path: 'src/caja/qr.ts' }], conflicts: [] })
  undoTurnChanges.mockResolvedValue({ applied: [{ path: 'src/caja/qr.ts' }] })
  render(<I18nProvider lang="es"><TurnChangesView sessionId="ses_a" path={null} /></I18nProvider>)
  await userEvent.click(await screen.findByRole('button', { name: 'Deshacer' }))
  expect(reviewTurnChanges).toHaveBeenCalledWith('t1', undefined, 'srv_1')
  expect(previewTurnUndo).toHaveBeenCalledWith('t1', undefined, 'srv_1')
  const dialog = await screen.findByRole('alertdialog')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deshacer' }))
  await waitFor(() => expect(undoTurnChanges).toHaveBeenCalledWith('t1', undefined, false, 'srv_1'))
})
