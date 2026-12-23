// @vitest-environment jsdom
// What is said of a provider's model list: Rinari keeps the kind of a query that
// gave none, never a text, so the card puts it in words.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import type { ProviderSummary } from '../../services/engine'
import ProviderDetails from './ProviderDetails'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
afterEach(cleanup)

const listed = (error: string, answeredAt: string | null = '2026-12-20T10:00:00Z') => {
  const provider = {
    id: 'prv_1', alias: 'main', type: 'openai', endpoint: null, auth_method: 'api-key', active: true, enabled: true, model_count: 1, has_credential: true,
    catalog: { coverage: 'complete', answered_at: answeredAt, complete_at: answeredAt, checked_at: '2026-12-21T10:00:00Z', error },
  } as never as ProviderSummary
  render(<I18nProvider lang="es"><ProviderDetails provider={provider} onChanged={() => {}} /></I18nProvider>)
}

it.each([
  ['AUTH', 'No se pudo volver a leer: la clave o la sesión no se aceptó'],
  ['NETWORK', 'No se pudo volver a leer: no hubo conexión'],
  ['NO_LIST', 'No se pudo volver a leer: no ofrece una lista de modelos'],
  ['SOMETHING_NEW', 'No se pudo volver a leer'],
])('says %s in words', (code, text) => {
  listed(code)
  expect(screen.getByText(text)).toBeTruthy()
  expect(document.body.textContent).not.toContain(code)
})

it('a list never read says one thing', () => {
  listed('AUTH', null)
  expect(screen.getByText('No se pudo leer: la clave o la sesión no se aceptó')).toBeTruthy()
  expect(screen.queryByText('Sin leer todavía')).toBeNull()
})
