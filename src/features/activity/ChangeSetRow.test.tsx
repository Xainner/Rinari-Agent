// @vitest-environment jsdom
// La lista de archivos cambiados de un turno (en el Resumen desde la 0.4.6) se pliega con muchos archivos (#99.4).
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import TurnResult from './TurnResult'
import { ChangeSetList } from './ChangeSetRow'

afterEach(cleanup)

const file = (n: number) => ({ path: `src/archivo${n}.ts`, absolute_path: `/w/src/archivo${n}.ts`, kind: 'modified' as const, additions: n, deletions: 0 })
const item = (count: number) => ({
  type: 'changeset' as const,
  id: 'c1',
  seq: 1,
  changesetId: 'c1',
  turnId: 't1',
  status: 'active' as const,
  additions: 10,
  deletions: 0,
  undoable: true,
  attributionComplete: true,
  warnings: [],
  files: Array.from({ length: count }, (_, index) => file(index + 1)),
}) as never

it('shows the first files and «Ver los N restantes», which unfolds and folds back', () => {
  render(<I18nProvider lang="es"><ChangeSetList item={item(12)} turnActive={false} /></I18nProvider>)
  expect(document.querySelectorAll('.turn-changes-file')).toHaveLength(5)
  fireEvent.click(screen.getByRole('button', { name: /Ver los 7 restantes/ }))
  expect(document.querySelectorAll('.turn-changes-file')).toHaveLength(12)
  fireEvent.click(screen.getByRole('button', { name: /Ver menos/ }))
  expect(document.querySelectorAll('.turn-changes-file')).toHaveLength(5)
})

it('a short list shows every file, with nothing to unfold', () => {
  render(<I18nProvider lang="es"><ChangeSetList item={item(6)} turnActive={false} /></I18nProvider>)
  expect(document.querySelectorAll('.turn-changes-file')).toHaveLength(6)
  expect(screen.queryByRole('button', { name: /restantes/ })).toBeNull()
})

it('names each file first and its folder after, and a file opens the review on it', () => {
  const review = vi.fn()
  render(<I18nProvider lang="es"><ChangeSetList item={item(1)} turnActive={false} onReview={review} /></I18nProvider>)
  const row = document.querySelector('.turn-changes-file')!
  expect(row.querySelector('.turn-changes-name')?.textContent).toBe('archivo1.ts')
  expect(row.querySelector('.turn-changes-dir')?.textContent).toBe('src')
  fireEvent.click(screen.getByRole('button', { name: 'Ver src/archivo1.ts en Cambios' }))
  expect(review).toHaveBeenCalledWith('src/archivo1.ts')
  fireEvent.click(screen.getByRole('button', { name: 'Revisar' }))
  expect(review).toHaveBeenLastCalledWith()
})

it('a running turn cannot be undone yet, nor one already undone', () => {
  const { rerender } = render(<I18nProvider lang="es"><ChangeSetList item={item(2)} turnActive onReview={() => {}} /></I18nProvider>)
  expect((screen.getByRole('button', { name: 'Deshacer' }) as HTMLButtonElement).disabled).toBe(true)
  rerender(<I18nProvider lang="es"><ChangeSetList item={{ ...(item(2) as object), status: 'undone' } as never} turnActive={false} onReview={() => {}} /></I18nProvider>)
  expect((screen.getByRole('button', { name: 'Deshacer' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText('Deshecho')).toBeTruthy()
})

it('the chat no longer shows the card: the answer, and the count stays in the footer (0.4.6)', () => {
  const timeline = { turnId: 't1', sessionId: 's', startedAt: 1, completedAt: 2, status: 'completed', userMessage: 'hola', items: [
    { id: 'm', type: 'model', outputKind: 'final', content: 'Listo, cambié dos archivos.', occurredAt: 2 },
    item(2),
  ] } as never
  render(<I18nProvider lang="es"><TurnResult timeline={timeline} /></I18nProvider>)
  expect(screen.getByText('Listo, cambié dos archivos.')).toBeTruthy()
  expect(document.querySelector('[data-testid="turn-changes"]')).toBeNull()
  expect(document.querySelector('[data-testid="turn-changes-pointer"]')).toBeNull()
})

it('a turn that changed files without writing an answer says so in one line', () => {
  const timeline = { turnId: 't1', sessionId: 's', startedAt: 1, completedAt: 2, status: 'stopped', userMessage: 'hola', items: [item(2)] } as never
  render(<I18nProvider lang="es"><TurnResult timeline={timeline} /></I18nProvider>)
  expect(screen.getByTestId('turn-changes-pointer').textContent).toBe('Sin respuesta escrita · 2 archivos cambiados')
})
