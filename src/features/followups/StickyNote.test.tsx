// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi, type SessionSummary } from '../../services/engine'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import type { FollowupSuggestion } from '../../types/protocol.generated'
const engineCommands: { current: null | { isBusy: (id: string) => boolean; sendTo: (id: string, text: string) => Promise<boolean>; steerTo: (id: string, text: string) => Promise<boolean> } } = { current: null }
vi.mock('../engine/EngineContext', () => ({ useOptionalEngineCommands: () => engineCommands.current }))
import { StickyNote } from './StickyNote'
import { applyFollowupEvent, useFollowupStore } from './followupStore'

function note(id: string, overrides: Partial<FollowupSuggestion> = {}): FollowupSuggestion {
  return {
    id, session_id: 's1', turn_id: 't1', project_id: null, title: `Idea ${id}`,
    prompt: 'Escribe pruebas para el parser y comprueba que pasan', rationale: '', status: 'pending',
    external_content: false, sources: [], accepted_session_id: null, created_at: '', resolved_at: null,
    ...overrides,
  }
}

function mount(compact = false) {
  return render(<I18nProvider lang="es"><div style={{ width: 1400 }}><StickyNote sessionId="s1" compact={compact} /></div></I18nProvider>)
}

beforeEach(() => {
  // Its conversation is of a server, as in a pane of Boards: a note is answered there.
  rememberSessionEngine('s1', 'srv_1')
  useFollowupStore.setState({ bySession: {}, loaded: {}, live: {} })
  vi.spyOn(engineApi, 'followupList').mockResolvedValue({ suggestions: [] })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); resetEnvironmentsForTests(); engineCommands.current = null })

describe('followup store', () => {
  it('keeps only pending notes and ignores malformed events', () => {
    applyFollowupEvent('followup.suggested', { suggestion: note('a') })
    applyFollowupEvent('followup.suggested', { suggestion: note('b') })
    expect(useFollowupStore.getState().bySession.s1.map((n) => n.id)).toEqual(['b', 'a'])
    applyFollowupEvent('followup.resolved', { suggestion: note('b', { status: 'superseded' }) })
    expect(useFollowupStore.getState().bySession.s1.map((n) => n.id)).toEqual(['a'])
    applyFollowupEvent('followup.suggested', {})
    applyFollowupEvent('turn.completed', { suggestion: note('c') })
    expect(useFollowupStore.getState().bySession.s1).toHaveLength(1)
  })
})

describe('StickyNote', () => {
  it('shows nothing without notes', async () => {
    mount()
    await waitFor(() => expect(engineApi.followupList).toHaveBeenCalledWith({ sessionId: 's1' }))
    expect(screen.queryByTestId('followup-note')).toBeNull()
  })

  it('a note that arrives shows without starting anything, with how many wait', async () => {
    const accept = vi.spyOn(engineApi, 'followupAccept')
    mount()
    act(() => {
      applyFollowupEvent('followup.suggested', { suggestion: note('a') })
      applyFollowupEvent('followup.suggested', { suggestion: note('b', { external_content: true }) })
    })
    const card = await screen.findByTestId('followup-note')
    expect(card.classList.contains('is-arriving')).toBe(true)
    expect(card.textContent).toContain('Idea b')
    expect(card.textContent).toContain('1/2')
    expect(card.textContent).toContain('contenido de internet')
    expect(accept).not.toHaveBeenCalled()
  })

  it('accepting opens another conversation; the next note takes its place', async () => {
    useFollowupStore.getState().setPending('s1', [note('b'), note('a')])
    const accept = vi.spyOn(engineApi, 'followupAccept').mockResolvedValue({
      suggestion: note('b', { status: 'accepted' }),
      session: { id: 'new', title: 'Idea b' } as SessionSummary,
      turn: { turn_id: 'tn' },
      already_accepted: false,
    })
    mount()
    const card = await screen.findByTestId('followup-note')
    expect(card.classList.contains('is-arriving')).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: /Hacer en otra conversación/ }))
    expect(accept).toHaveBeenCalledWith('b', undefined, 'srv_1')
    await waitFor(() => expect(screen.getByTestId('followup-note').textContent).toContain('Idea a'))
  })

  it('«Hacer aquí» sends the task as a message here, then takes the note (0.4.6)', async () => {
    useFollowupStore.getState().setPending('s1', [note('a')])
    const sendTo = vi.fn(async () => true)
    const steerTo = vi.fn(async () => true)
    engineCommands.current = { isBusy: () => false, sendTo, steerTo }
    const accept = vi.spyOn(engineApi, 'followupAccept').mockResolvedValue({
      suggestion: note('a', { status: 'accepted', accepted_session_id: 's1' }),
      session: { id: 's1', title: 'Esta' } as SessionSummary,
      turn: null,
      already_accepted: false,
      here: true,
    })
    mount()
    await screen.findByTestId('followup-note')
    await userEvent.click(screen.getByRole('button', { name: /Hacer aquí/ }))
    expect(sendTo).toHaveBeenCalledWith('s1', 'Escribe pruebas para el parser y comprueba que pasan')
    expect(steerTo).not.toHaveBeenCalled()
    expect(accept).toHaveBeenCalledWith('a', { here: true }, 'srv_1')
    await waitFor(() => expect(screen.queryByTestId('followup-note')).toBeNull())
  })

  it('«Hacer aquí» during a turn joins it; a refused message leaves the note', async () => {
    useFollowupStore.getState().setPending('s1', [note('a')])
    const steerTo = vi.fn(async () => false)
    engineCommands.current = { isBusy: () => true, sendTo: vi.fn(async () => true), steerTo }
    const accept = vi.spyOn(engineApi, 'followupAccept')
    mount()
    await screen.findByTestId('followup-note')
    await userEvent.click(screen.getByTestId('note-here'))
    expect(steerTo).toHaveBeenCalledWith('s1', 'Escribe pruebas para el parser y comprueba que pasan')
    expect(accept).not.toHaveBeenCalled()
    expect(screen.getByTestId('followup-note')).toBeTruthy()
  })

  it('a note the owner kept from «Queda» says so and does not print its item twice (0.4.6 §9.3)', async () => {
    useFollowupStore.setState({ bySession: { s1: [note('k', { title: 'Subir el instalador', prompt: 'Subir el instalador', rationale: 'necesita tu autorización', origin: 'owner', from_left: { turn_id: 't1', index: 1 } })] }, loaded: { s1: true } })
    mount()
    const card = await screen.findByTestId('followup-note')
    expect(card.textContent).toContain('Para recordar')
    expect(card.textContent).not.toContain('Una idea de Rinari')
    expect(card.textContent?.split('Subir el instalador').length).toBe(2)
    expect(card.textContent).toContain('necesita tu autorización')
    expect(card.getAttribute('aria-label')).toBe('Para recordar')
    cleanup()
    mount(true)
    expect((await screen.findByTestId('followup-chip')).textContent).toContain('Para recordar')
  })

  it('dismissing peels it away', async () => {
    useFollowupStore.getState().setPending('s1', [note('a')])
    const dismiss = vi.spyOn(engineApi, 'followupDismiss').mockResolvedValue({ suggestion: note('a', { status: 'dismissed' }) })
    mount()
    await screen.findByTestId('followup-note')
    await userEvent.click(screen.getByRole('button', { name: 'Descartar la nota' }))
    expect(dismiss).toHaveBeenCalledWith('a', 'srv_1')
    await waitFor(() => expect(screen.queryByTestId('followup-note')).toBeNull())
  })

  it('the next note never inherits the peel when the Engine resolves first, and the owner pages through them', async () => {
    // 28-oct: two notes arrived together; dismissing the first left the second
    // invisible (peeled) on the card and in the chip.
    useFollowupStore.getState().setPending('s1', [note('b'), note('a'), note('c')])
    vi.spyOn(engineApi, 'followupDismiss').mockImplementation(async (id: string) => {
      applyFollowupEvent('followup.resolved', { suggestion: note(id, { status: 'dismissed' }) })
      return { suggestion: note(id, { status: 'dismissed' }) }
    })
    mount()
    const user = userEvent.setup()
    expect((await screen.findByTestId('followup-note')).textContent).toContain('Idea b')
    await user.click(screen.getByRole('button', { name: 'Nota siguiente' }))
    expect(screen.getByTestId('followup-note').textContent).toContain('Idea a')
    expect(screen.getByTestId('followup-note').textContent).toContain('2/3')
    await user.click(screen.getByRole('button', { name: 'Nota anterior' }))
    await user.click(screen.getByRole('button', { name: 'Nota anterior' }))
    expect(screen.getByTestId('followup-note').textContent).toContain('Idea c')
    await user.click(screen.getByRole('button', { name: 'Descartar la nota' }))
    await waitFor(() => expect(screen.getByTestId('followup-note').textContent).not.toContain('Idea c'))
    const next = screen.getByTestId('followup-note')
    expect(next.className).not.toMatch(/is-leaving/)
    expect(screen.getByRole('button', { name: 'Descartar la nota' })).toHaveProperty('disabled', false)
  })

  it('in a Boards pane it waits as a chip and opens on demand', async () => {
    useFollowupStore.getState().setPending('s1', [note('a')])
    mount(true)
    const chip = await screen.findByTestId('followup-chip')
    expect(screen.queryByTestId('followup-note')).toBeNull()
    await userEvent.click(chip)
    expect(await screen.findByTestId('followup-note')).toBeTruthy()
  })
})
