// @vitest-environment jsdom
// A connector added for an agent or a team is saved where they live: their
// sign-in is asked of that environment, whatever the chat in use is in.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'

const api = vi.hoisted(() => ({
  mcpCatalogList: vi.fn(async () => ({
    version: 1,
    entries: [{ id: 'notion', name: 'Notion', category: 'docs', description: { es: 'Notas', en: 'Notes' }, setup: { kind: 'oauth' }, server: { transport: 'http', url: 'https://example.test/mcp' } }],
  })),
  mcpCatalogAdd: vi.fn(async () => ({ server: { name: 'notion' }, entry_id: 'notion', next: 'sign_in' })),
  mcpCreate: vi.fn(async () => ({ server: { name: 'mine' } })),
  mcpProbe: vi.fn(async () => ({ test: { ok: true, tools: [] } })),
}))
vi.mock('../../services/engine', () => ({ engineApi: api, commandMessage: String, isCommandError: () => false }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { CatalogDialog } from './CatalogDialog'
import { McpServerDialog } from './McpServerDialog'

afterEach(() => { cleanup(); vi.clearAllMocks() })

it('the catalog reads and adds in the environment of its owner', async () => {
  render(<I18nProvider lang="es"><CatalogDialog open entryId="notion" owner="team:t1" engine="srv" onClose={() => {}} onAdded={() => {}} /></I18nProvider>)
  const setup = await screen.findByTestId('catalog-setup')
  const add = [...setup.ownerDocument.querySelectorAll('button')].find((button) => button.classList.contains('btn-primary'))!
  fireEvent.click(add)
  await waitFor(() => expect(api.mcpCatalogAdd).toHaveBeenCalledWith({ id: 'notion', owner: 'team:t1' }, 'srv'))
  expect(api.mcpCatalogList).toHaveBeenCalledWith('srv')
})

it('a server added by hand is tried and saved there too', async () => {
  render(<I18nProvider lang="es"><McpServerDialog target="new" caps={{ remote: true, oauth: false, scoped: false } as never} owner="agent:a1" engine="srv" onClose={() => {}} onSaved={() => {}} /></I18nProvider>)
  fireEvent.change(document.getElementById('mcp-name')!, { target: { value: 'mine' } })
  fireEvent.change(document.getElementById('mcp-command')!, { target: { value: 'npx server' } })
  const buttons = () => [...document.querySelectorAll('[data-testid="mcp-server-dialog"] button.btn')] as HTMLButtonElement[]
  fireEvent.click(buttons().find((button) => button.classList.contains('btn-secondary'))!)
  await waitFor(() => expect(api.mcpProbe).toHaveBeenCalledWith(expect.anything(), 'srv'))
  await waitFor(() => expect(buttons().find((button) => button.classList.contains('btn-primary'))!.disabled).toBe(false))
  fireEvent.click(buttons().find((button) => button.classList.contains('btn-primary'))!)
  await waitFor(() => expect(api.mcpCreate).toHaveBeenCalledWith('mine', expect.anything(), 'agent:a1', 'srv'))
})
