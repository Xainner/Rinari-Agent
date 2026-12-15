// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi } from '../../services/engine'
import type { Checklist, ChecklistItem } from '../../types/protocol.generated'
import { ComposerStatus } from '../activity/ComposerStatus'
import { applyChecklistEvent, useChecklistStore } from './checklistStore'
import { followedStep, stepScrollTop } from './ChecklistDock'

function list(state: Checklist['state'], items: ChecklistItem[], revision = 1): Checklist {
  const counts = { pending: 0, in_progress: 0, completed: 0, blocked: 0, total: items.length }
  for (const item of items) counts[item.status] += 1
  return { session_id: 's1', turn_id: 't1', revision, state, items, explanation: '', counts, updated_at: '' }
}

const steps = (...statuses: ChecklistItem['status'][]): ChecklistItem[] =>
  statuses.map((status, i) => ({ id: `s${i + 1}`, content: `Paso ${i + 1}`, status }))

function mount() {
  return render(<I18nProvider lang="es"><ComposerStatus sessionId="s1" /></I18nProvider>)
}

beforeEach(() => {
  useChecklistStore.setState({ bySession: {}, expanded: {} })
  vi.spyOn(engineApi, 'sessionChecklist').mockResolvedValue({ checklist: null })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('checklist store', () => {
  it('never lets an older revision come back, even after a clear', () => {
    const store = useChecklistStore.getState()
    store.apply('s1', list('active', steps('pending'), 3), true)
    store.apply('s1', list('active', steps('completed'), 2), true)
    expect(useChecklistStore.getState().bySession.s1.checklist?.revision).toBe(3)
    store.apply('s1', { ...list('cleared', [], 4) }, true)
    expect(useChecklistStore.getState().bySession.s1.checklist).toBeNull()
    store.apply('s1', list('active', steps('pending'), 3), true)
    expect(useChecklistStore.getState().bySession.s1.checklist).toBeNull()
  })

  it('ignores malformed events', () => {
    applyChecklistEvent({ session_id: 's1' })
    applyChecklistEvent(null)
    expect(useChecklistStore.getState().bySession).toEqual({})
  })
})

describe('ChecklistDock', () => {
  it('#26: the inner scroll turns on only once open and off as soon as it closes', () => {
    vi.useFakeTimers()
    try {
      useChecklistStore.getState().apply('s1', list('active', steps('completed', 'in_progress', 'pending')), false)
      mount()
      const body = document.querySelector('.checklist-body') as HTMLElement
      expect(body.hasAttribute('data-settled')).toBe(false)
      act(() => useChecklistStore.getState().setExpanded('s1', true))
      expect(body.hasAttribute('data-open')).toBe(true)
      expect(body.hasAttribute('data-settled')).toBe(false)
      act(() => { vi.advanceTimersByTime(300) })
      expect(body.hasAttribute('data-settled')).toBe(true)
      act(() => useChecklistStore.getState().setExpanded('s1', false))
      expect(body.hasAttribute('data-settled')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a long list opens at the step in progress and follows it, until the owner scrolls (0.4.6)', () => {
    // jsdom has no layout: 28 px rows inside a 100 px view.
    const ROW = 28
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const inner = this.closest('.checklist-body-inner') as HTMLElement | null
      if (this.classList.contains('checklist-body-inner')) return rect(0, 100)
      const id = this.dataset.itemId
      if (inner && id) return rect(Number(id.slice(1)) * ROW - inner.scrollTop, ROW)
      return rect(0, 0)
    })
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100)
    try {
      const many = (current: number, revision: number) => list('active', Array.from({ length: 20 }, (_, i) => ({
        id: `s${i}`, content: `Paso ${i + 1}`, status: i < current ? 'completed' : i === current ? 'in_progress' : 'pending',
      }) as ChecklistItem), revision)
      useChecklistStore.getState().apply('s1', many(12, 1), false)
      mount()
      const inner = document.querySelector('.checklist-body-inner') as HTMLElement
      expect(inner.scrollTop).toBe(0)
      act(() => useChecklistStore.getState().setExpanded('s1', true))
      // Step 13 in view, with the one before it above as context.
      expect(inner.scrollTop).toBe(12 * ROW - 35)
      act(() => applyChecklistEvent({ session_id: 's1', checklist: many(16, 2) }))
      expect(inner.scrollTop).toBe(16 * ROW - 35)
      // The owner scrolls up to read: the list stays where he left it.
      act(() => { inner.scrollTop = 40; inner.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 })) })
      act(() => applyChecklistEvent({ session_id: 's1', checklist: many(18, 3) }))
      expect(inner.scrollTop).toBe(40)
      // Closed and opened again, it goes back to the step in progress.
      act(() => useChecklistStore.getState().setExpanded('s1', false))
      act(() => useChecklistStore.getState().setExpanded('s1', true))
      expect(inner.scrollTop).toBe(18 * ROW - 35)
    } finally {
      box.mockRestore()
      height.mockRestore()
    }
  })

  it('the followed step: in progress, then blocked, then pending, else the last', () => {
    expect(followedStep(list('active', steps('completed', 'in_progress', 'blocked')))).toBe('s2')
    expect(followedStep(list('open', steps('completed', 'blocked', 'pending')))).toBe('s2')
    expect(followedStep(list('open', steps('completed', 'pending', 'pending')))).toBe('s2')
    expect(followedStep(list('completed', steps('completed', 'completed')))).toBe('s2')
    expect(followedStep(list('active', []))).toBeNull()
    // Already in full view: no move, except the first time it opens.
    expect(stepScrollTop({ rowTop: 56, rowHeight: 28, scrollTop: 0, viewHeight: 100, first: false })).toBeNull()
    expect(stepScrollTop({ rowTop: 56, rowHeight: 28, scrollTop: 0, viewHeight: 100, first: true })).toBe(21)
    expect(stepScrollTop({ rowTop: 10, rowHeight: 28, scrollTop: 0, viewHeight: 100, first: true })).toBe(0)
    expect(stepScrollTop({ rowTop: 300, rowHeight: 28, scrollTop: 0, viewHeight: 100, first: false })).toBe(265)
  })

  it('#6: one step left is singular, two are plural, also when interrupted', async () => {
    mount()
    act(() => applyChecklistEvent({ session_id: 's1', checklist: list('open', steps('completed', 'pending')) }))
    expect((await screen.findByTestId('checklist-dock')).textContent).toContain('Queda 1 paso')
    act(() => applyChecklistEvent({ session_id: 's1', checklist: list('open', steps('pending', 'pending'), 2) }))
    await waitFor(() => expect(screen.getByTestId('checklist-dock').textContent).toContain('Quedan 2 pasos'))
    act(() => applyChecklistEvent({ session_id: 's1', checklist: list('interrupted', steps('completed', 'pending'), 3) }))
    await waitFor(() => expect(screen.getByTestId('checklist-dock').textContent).toContain('Interrumpida: quedó 1 paso'))
  })

  it('shows nothing for a conversation without a list', async () => {
    mount()
    await waitFor(() => expect(engineApi.sessionChecklist).toHaveBeenCalledWith('s1'))
    expect(screen.queryByTestId('checklist-dock')).toBeNull()
  })

  it('collapsed: progress and the step in progress; expanded: every step', async () => {
    const items = steps('completed', 'in_progress', 'pending')
    items[1].active_form = 'Escribiendo las pruebas'
    mount()
    act(() => applyChecklistEvent({ session_id: 's1', checklist: list('active', items) }))
    const dock = await screen.findByTestId('checklist-dock')
    expect(dock.getAttribute('data-state')).toBe('active')
    // The step in progress, like the turn's header: «Paso 2/3», not the 1 done.
    expect(dock.textContent).toContain('Paso 2/3')
    expect(dock.textContent).toContain('Escribiendo las pruebas')
    expect(screen.queryByRole('button', { name: 'Quitar la lista' })).toBeNull()
    const toggle = screen.getByRole('button', { expanded: false })
    await userEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const rows = dock.querySelectorAll('.checklist-item')
    expect([...rows].map((row) => row.getAttribute('data-status'))).toEqual(['completed', 'in_progress', 'pending'])
    expect(rows[0].textContent).toContain('Hecho')
  })

  it('says honestly when the work was interrupted, and can be dismissed', async () => {
    const clear = vi.spyOn(engineApi, 'clearSessionChecklist').mockResolvedValue({ checklist: { ...list('cleared', [], 3) } })
    vi.mocked(engineApi.sessionChecklist).mockResolvedValue({ checklist: list('interrupted', steps('completed', 'pending', 'pending'), 2) })
    mount()
    const dock = await screen.findByTestId('checklist-dock')
    expect(dock.textContent).toContain('Interrumpida: quedaron 2 pasos')
    await userEvent.click(screen.getByRole('button', { name: 'Quitar la lista' }))
    expect(clear).toHaveBeenCalledWith('s1')
    await waitFor(() => expect(screen.queryByTestId('checklist-dock')).toBeNull())
  })

  it('a list left open can be marked done by the owner (#59)', async () => {
    const complete = vi.spyOn(engineApi, 'completeSessionChecklist').mockResolvedValue({ checklist: list('completed', steps('completed', 'completed', 'completed'), 3) })
    vi.mocked(engineApi.sessionChecklist).mockResolvedValue({ checklist: list('open', steps('completed', 'in_progress', 'pending'), 2) })
    mount()
    const dock = await screen.findByTestId('checklist-dock')
    expect(dock.textContent).toContain('2')
    await userEvent.click(screen.getByRole('button', { name: 'Marcar todo como hecho' }))
    expect(complete).toHaveBeenCalledWith('s1')
    await waitFor(() => expect(screen.getByTestId('checklist-dock').getAttribute('data-state')).toBe('completed'))
    expect(screen.queryByRole('button', { name: 'Marcar todo como hecho' })).toBeNull()
  })

  it('animates only what it sees change, not a list already there', async () => {
    vi.mocked(engineApi.sessionChecklist).mockResolvedValue({ checklist: list('active', steps('in_progress', 'pending'), 1) })
    mount()
    const dock = await screen.findByTestId('checklist-dock')
    expect(dock.classList.contains('is-live')).toBe(false)
    expect(dock.querySelector('.is-new, .just-done')).toBeNull()
    act(() => applyChecklistEvent({ session_id: 's1', checklist: list('active', [...steps('completed', 'in_progress'), { id: 's3', content: 'Nuevo', status: 'pending' }], 2) }))
    await waitFor(() => expect(dock.querySelector('.just-done')?.getAttribute('data-status')).toBe('completed'))
    expect(dock.querySelector('.is-new')?.textContent).toContain('Nuevo')
  })

  it('a completed list reads as done', async () => {
    vi.mocked(engineApi.sessionChecklist).mockResolvedValue({ checklist: list('completed', steps('completed', 'completed')) })
    mount()
    expect((await screen.findByTestId('checklist-dock')).textContent).toContain('Todo hecho')
  })
})
