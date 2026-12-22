// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { installMockPlatform } from '../../test/mockPlatform'
import { I18nProvider } from '../../i18n'
import CheckpointsPanel from './CheckpointsPanel'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
const { invoke } = installMockPlatform()
const error = { code: 'INVALID_USAGE', message: 'Checkpoints require a Git repository: C:/chats/test' }
beforeEach(() => { invoke.mockReset(); vi.mocked(toast.error).mockClear() })
afterEach(cleanup)

it('reports a load error once under StrictMode, with retry and no misleading empty state', async () => {
  invoke.mockRejectedValue(error)
  render(<StrictMode><I18nProvider lang="es"><CheckpointsPanel path="C:/chats/test" /></I18nProvider></StrictMode>)
  expect((await screen.findByRole('alert')).textContent).toContain(error.message)
  expect(screen.getAllByRole('alert')).toHaveLength(1)
  expect(toast.error).not.toHaveBeenCalled()
  expect(screen.queryByText('Sin checkpoints.')).toBeNull()
  invoke.mockResolvedValue({ checkpoints: [{ id: 'checkpoint-1', label: 'Estado inicial' }] })
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  expect(await screen.findByRole('button', { name: 'Estado inicial' })).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('ignores a stale load failure after changing the workspace', async () => {
  let reject!: (reason: unknown) => void
  invoke.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    .mockResolvedValue({ checkpoints: [] })
  const view = render(<I18nProvider lang="es"><CheckpointsPanel path="C:/old" /></I18nProvider>)
  view.rerender(<I18nProvider lang="es"><CheckpointsPanel path="C:/new" /></I18nProvider>)
  expect(await screen.findByText('Sin checkpoints.')).toBeTruthy()
  await act(async () => reject(error))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(toast.error).not.toHaveBeenCalled()
})

const POINT = {
  id: 'ckpt_1', label: 'Antes del cambio',
  files: [
    { path: 'src/año.ts', ownership: 'agent', prior_status: '??', prior_source: 'snapshot', exists: true, bytes: 12 },
    { path: 'viejo.ts', ownership: 'agent', prior_status: 'D', prior_source: 'absent', exists: false, bytes: null },
    { path: 'notas.md', ownership: 'user', prior_status: 'M', prior_source: 'unstored', exists: true, bytes: null },
    { path: 'video.mp4', ownership: 'agent', prior_status: '??', prior_source: 'unstored', exists: true, bytes: null },
  ],
}

/** El panel con `POINT` abierto; `result` es lo que responde una restauración de verdad. */
async function openPoint(result: Record<string, unknown> = {}) {
  invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === 'checkpoint_list') return { checkpoints: [POINT] }
    if (command === 'checkpoint_show') return { checkpoint: POINT }
    if (!args?.preview) return { result }
    return {
      result: {
        checkpoint_id: 'ckpt_1', preview: true,
        operations: [
          { path: 'src/año.ts', action: 'restore', code: 'agent', reason: 'agent-owned', ownership: 'agent' },
          { path: 'viejo.ts', action: 'delete', code: 'agent', reason: 'agent-owned, and it was not there', ownership: 'agent' },
          { path: 'igual.ts', action: 'noop', code: 'same', reason: 'already as it was', ownership: 'agent' },
          { path: 'notas.md', action: 'skip', code: 'user', reason: 'user-owned (pre-session)', ownership: 'user' },
          { path: 'video.mp4', action: 'skip', code: 'not_kept', reason: 'its content was not kept', ownership: 'agent' },
          { path: 'otro.ts', action: 'skip', code: 'algo_nuevo', reason: 'some new reason', ownership: 'agent' },
        ],
      },
    }
  })
  render(<I18nProvider lang="es"><CheckpointsPanel path="C:/repo" /></I18nProvider>)
  fireEvent.click(await screen.findByRole('button', { name: /Antes del cambio/ }))
  await screen.findByText('src/año.ts')
}

const listed = () => screen.getAllByRole('listitem').map(item => Array.from(item.children, part => part.textContent).join(' · '))

it('dice de cada archivo del punto lo que no se va a tocar, y en la vista previa qué pasaría con cada uno', async () => {
  await openPoint()
  expect(listed()).toEqual([
    'src/año.ts', 'viejo.ts · borrado', 'notas.md · es tuyo, no se toca', 'video.mp4 · no se guardó su contenido, no se toca',
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Vista previa' }))
  await screen.findByText('igual.ts')
  expect(listed().slice(4)).toEqual([
    'src/año.ts · vuelve a como estaba', 'viejo.ts · se borra: entonces no estaba', 'igual.ts · está igual que entonces',
    'notas.md · es tuyo, no se toca', 'video.mp4 · no se guardó su contenido, no se toca', 'otro.ts · some new reason',
  ])
  expect(invoke).toHaveBeenLastCalledWith('checkpoint_restore', { path: 'C:/repo', checkpoint_id: 'ckpt_1', preview: true, allow_mixed: null })
})

it.each([
  [{ applied: ['a.ts', 'b.ts'], skipped: [{ path: 'notas.md', code: 'user' }] }, ['2 archivos restaurados.'], []],
  [{ applied: ['a.ts'], skipped: [{ path: 'b.ts', code: 'failed' }] }, ['1 archivo restaurado.'], ['No se pudo restaurar: b.ts']],
  [{ applied: [], skipped: [] }, ['No hay nada que restaurar.'], []],
  [{ applied: [], skipped: ['b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts'].map(path => ({ path, code: 'failed' })) }, [], ['No se pudo restaurar: b.ts, c.ts, d.ts (+2)']],
])('al restaurar dice lo que volvió y lo que no se pudo (%#)', async (result, done, failed) => {
  vi.mocked(toast.success).mockClear()
  await openPoint(result)
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }))
  const dialog = await screen.findByRole('alertdialog')
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Restaurar' })) })
  expect(vi.mocked(toast.success).mock.calls.map(([text]) => text)).toEqual(done)
  expect(vi.mocked(toast.error).mock.calls.map(([text]) => text)).toEqual(failed)
})
