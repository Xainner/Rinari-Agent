// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { translate, type I18nKey } from '../../i18n'
import { failureText } from './turnFailure'

const NOW = new Date(2026, 11, 23, 16, 0, 0)
const said = (seconds: number, details: Record<string, unknown> = { retry_at: new Date(NOW.getTime() + seconds * 1000).toISOString() }) => failureText(
  { error: '429', errorCode: 'PROVIDER_ERROR', errorDetails: { provider_error_code: 'RATE_LIMIT', limit_kind: 'rate', provider_alias: 'acme', retry_after_s: seconds, ...details } },
  (key: I18nKey, vars) => translate('es', key, vars),
)
const alone = said(0, { retry_after_s: undefined })

beforeEach(() => {
  document.documentElement.lang = 'es'
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => { vi.useRealTimers() })

// «Pide esperar 5400 s.» obliga a sacar la cuenta, y al leerlo más tarde ya no se sabe desde cuándo.
it('says until when its provider asked to wait', () => {
  expect(said(45)).toBe(`${alone} Pide esperar 45 s.`)
  expect(said(5400)).toBe(`${alone} Pide esperar hasta las 17:30.`)
  expect(said(18 * 3600)).toBe(`${alone} Pide esperar hasta el 24 dic 2026, 10:00.`)
})

it('says nothing of a wait that is over, and the seconds when that is all there is', () => {
  const line = said(5400)
  vi.setSystemTime(NOW.getTime() + 2 * 3_600_000)
  expect(said(0, { retry_at: new Date(NOW.getTime() + 5_400_000).toISOString(), retry_after_s: 5400 })).toBe(alone)
  expect(line).not.toBe(alone)
  expect(said(5400, {})).toBe(`${alone} Pide esperar 5400 s.`)
})
