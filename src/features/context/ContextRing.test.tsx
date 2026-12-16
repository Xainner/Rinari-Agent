// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi, onEngineEvent, type EngineEventMsg } from '../../services/engine'
import ContextRing, { nextResetDelay, ringFigures, windowReset } from './ContextRing'

let emit: (event: EngineEventMsg) => void = () => {}
vi.mock('../../services/engine', () => ({
  engineApi: { contextStatus: vi.fn() },
  onEngineEvent: vi.fn(async (listener: (event: EngineEventMsg) => void) => { emit = listener; return () => {} }),
}))

const measured = (input: number) => ({
  window_tokens: 131072,
  window_source: 'provider',
  window_estimated: false,
  compact_at_percent: 80,
  compaction_enabled: true,
  last_request: { input_tokens: input, measurement: 'reported', at: '2026-09-23T00:00:00Z' },
}) as Record<string, unknown> as never

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })

const ring = (sessionId = 'ses_a') => render(<I18nProvider lang="es"><ContextRing sessionId={sessionId} /></I18nProvider>)
const flush = async () => { await act(async () => { await vi.runOnlyPendingTimersAsync() }) }

it('shows nothing until the provider has measured a request of this session', async () => {
  vi.mocked(engineApi.contextStatus).mockResolvedValue({ ...(measured(0) as object), last_request: null } as never)
  ring()
  await flush()
  expect(screen.queryByRole('img')).toBeNull()
})

it('shows the used context over the window and says it for assistive technology', async () => {
  vi.mocked(engineApi.contextStatus).mockResolvedValue(measured(42300))
  ring()
  await flush()
  const img = screen.getByRole('img')
  // Spanish separates the percent sign with a no-break space.
  expect(img.getAttribute('aria-label')).toBe('Contexto: 42.300 de 131.072 tokens (32 %)')
  expect(img.getAttribute('data-near')).toBeNull()
  expect(engineApi.contextStatus).toHaveBeenCalledWith({ session_id: 'ses_a' })
})

it('follows the session as it grows, in one call per burst, and ignores other sessions', async () => {
  vi.mocked(engineApi.contextStatus).mockResolvedValue(measured(42300))
  ring()
  await flush()
  expect(onEngineEvent).toHaveBeenCalledOnce()
  vi.mocked(engineApi.contextStatus).mockResolvedValue(measured(110000))
  act(() => {
    emit({ type: 'event', event: 'usage.updated', payload: { session_id: 'ses_b' } })
  })
  await flush()
  expect(engineApi.contextStatus).toHaveBeenCalledTimes(1)
  act(() => {
    for (let i = 0; i < 5; i++) emit({ type: 'event', event: 'usage.updated', payload: { session_id: 'ses_a' } })
  })
  await flush()
  expect(engineApi.contextStatus).toHaveBeenCalledTimes(2)
  // Past the compaction threshold the ring says so, not only by color.
  expect(screen.getByRole('img').getAttribute('data-near')).toBe('true')
})

it('computes its figures only from a reported measurement', () => {
  expect(ringFigures(null)).toBeNull()
  expect(ringFigures({ ...(measured(10) as object), window_tokens: 0 } as never)).toBeNull()
  expect(ringFigures(measured(131072 * 2))?.ratio).toBe(1)
  expect(ringFigures({ ...(measured(120000) as object), compaction_enabled: false } as never)?.near).toBe(false)
})

it('after a compaction shows what it left, as an estimate, until the next measurement', async () => {
  // ses_01M3M992…: the ring vanished after compacting 137,737 → 69,862 tokens.
  const compacted = {
    ...(measured(0) as object),
    last_request: null,
    projection_revision: 1,
    last_compaction: { status: 'completed', reason: 'manual', after_tokens: 69862, checks: {} },
  } as never
  expect(ringFigures(compacted)).toMatchObject({ used: 69862, estimated: true })
  expect(ringFigures(measured(70000))?.estimated).toBe(false)
  vi.mocked(engineApi.contextStatus).mockResolvedValue(compacted)
  ring()
  await flush()
  expect(screen.getByRole('img').getAttribute('aria-label')).toContain('estimado tras compactar')
})

it('a window whose reset passed is not shown with its old percentage (#27)', () => {
  const now = Date.parse('2026-10-18T23:03:10Z')
  expect(windowReset('2026-10-18T23:03:00Z', now)).toBe(true)
  expect(windowReset('2026-10-19T23:03:00Z', now)).toBe(false)
  expect(windowReset(null, now)).toBe(false)
})

it('reads the limits again a few seconds after the next reset (#27)', () => {
  const now = Date.parse('2026-10-18T23:00:00Z')
  expect(nextResetDelay([{ resets_at: '2026-10-18T23:03:00Z' }, { resets_at: '2026-10-25T00:00:00Z' }], now)).toBe(185_000)
  expect(nextResetDelay([{ resets_at: '2026-10-18T22:59:30Z' }], now)).toBe(3_000)
  expect(nextResetDelay([{ resets_at: '2026-10-18T20:00:00Z' }], now)).toBeNull()
  expect(nextResetDelay([{ resets_at: null }], now)).toBeNull()
})

it('with an amount set for the model, fills toward it and says so (/autocompact)', async () => {
  const opus = { ...(measured(227400) as object), window_tokens: 1_000_000, compact_at_tokens: 400_000, compact_at_source: 'model' }
  expect(ringFigures(opus as never)).toMatchObject({ total: 400_000, window: 1_000_000, scale: 'model', near: false })
  expect(ringFigures({ ...opus, last_request: { input_tokens: 400_000, measurement: 'reported', at: '2026-09-23T00:00:00Z' } } as never)?.near).toBe(true)
  // An amount above the window, or compaction off, changes nothing.
  expect(ringFigures({ ...opus, compact_at_tokens: 2_000_000 } as never)?.scale).toBe('window')
  expect(ringFigures({ ...opus, compaction_enabled: false } as never)?.total).toBe(1_000_000)
  vi.mocked(engineApi.contextStatus).mockResolvedValue(opus as never)
  ring()
  await flush()
  expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/^Contexto: 227\.400 de 400\.000 tokens \(57\s%\)$/)
})
