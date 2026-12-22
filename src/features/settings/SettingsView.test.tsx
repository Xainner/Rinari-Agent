// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { contextEngine, rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import type { ProviderSummary, SkillEntry } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import { useContextEngine } from '../environments/useEnvironmentSync'
import SettingsView from './SettingsView'

const environment = (engine: string, name: string | null): EnvironmentView => ({
  engine, name, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state: 'ready', environmentId: `env_${engine}`, capabilities: {},
})
const skill = (name: string, description: string): SkillEntry => ({
  name, description, version: '1.0.0', format: 'rinari', risk: 'low', origin: 'learned', enabled: true, status: 'active', valid: true,
  error: null, issues: [], shadows: null, editable: true, modified: false,
  provenance: { source_kind: 'learned', source: null, installed_at: null, updated_at: null, learned_from: null },
})
const provider = (id: string, alias: string): ProviderSummary => ({
  id, alias, type: 'openai', auth_method: 'none', account_hint: null, endpoint: null, settings: {}, status_connected: true, status_checked_at: null,
  default_model_id: null, last_used_model_id: null, active: true, has_credential: false, enabled: true, created_at: '', updated_at: 'u1',
} as unknown as ProviderSummary)

let bridge: TestBridge
let restore: () => void

/** The app around Settings: the chat it is on decides the environment in use. */
function Host({ chat = '', ...props }: Partial<Parameters<typeof SettingsView>[0]> & { chat?: string }) {
  const view = useUIStore((state) => state.view)
  useContextEngine(chat, undefined)
  if (view !== 'settings') return null
  return (
    <I18nProvider lang="es">
      <SettingsView appVersion="0" providers={[]} models={[]} activeSessionId={chat || null} engineCapabilities={{}} onCatalogChanged={() => {}} {...props} />
    </I18nProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  bridge = createTestBridge()
  bridge.mockCommand('skill_list', (_args, engine) => ({ skills: [skill('release-notes', engine === 'srv' ? 'La del servidor' : 'La de este equipo')] }))
  bridge.mockCommand('skill_get', (args, engine) => ({
    skill: { ...skill(String(args.name), engine === 'srv' ? 'La del servidor' : 'La de este equipo'), path: '/skills/release-notes', skill_md: '# Notas', body: '# Notas', references: [], review: { verdict: 'ok', content_hash: 'h', files: 1, size: 10, findings: [] } },
  }))
  bridge.mockCommand('skill_pending_list', () => ({ pending: [] }))
  bridge.mockCommand('skill_settings_get', () => ({ auto_learn: 'propose' }))
  restore = setPlatformForTests(bridge)
  useEnvironments.setState({ environments: [environment('local', null), environment('srv', 'Servidor')], settingsEngine: null, draftEngine: null, defaultEngine: 'local' })
})
afterEach(() => {
  cleanup()
  useUIStore.setState({ view: 'chat', skillFocus: null })
  resetEnvironmentsForTests()
  restore()
})

it('opens what was asked for with a chat of another environment in use, reading its section once', async () => {
  rememberSessionEngine('ses_far', 'srv')
  render(<Host chat="ses_far" />)
  act(() => useUIStore.getState().openSkill('release-notes'))
  expect(within(await screen.findByRole('dialog')).getByText('La del servidor')).toBeTruthy()
  expect(bridge.calls.filter((call) => call.name === 'skill_list')).toEqual([{ name: 'skill_list', args: {}, engine: 'srv' }])
  expect(screen.getByTestId('settings-environment').textContent).toContain('Servidor')
})

it('opens it in the environment that has it, whichever the chat is in, and lets it go on leaving', async () => {
  render(<Host />)
  act(() => useUIStore.getState().openSkill('release-notes', 'srv'))
  expect(within(await screen.findByRole('dialog')).getByText('La del servidor')).toBeTruthy()
  expect(screen.getByTestId('settings-environment').textContent).toContain('Servidor')
  expect(contextEngine()).toBe('srv')
  act(() => useUIStore.getState().goBackToWork())
  expect(contextEngine()).toBe('local')
})

it('never lists the providers of the environment before, nor says there are none until it knows', async () => {
  bridge.mockCommand('models_roles_get', () => ({ roles: {} }))
  act(() => useUIStore.getState().goSettings('providers', 'srv'))
  const here = [provider('p1', 'cuenta-de-aqui')]
  const there = [provider('p2', 'cuenta-de-alla')]
  const { container, rerender } = render(<Host providers={here} catalogEngine="local" />)
  expect(screen.queryByText('cuenta-de-aqui')).toBeNull()
  expect(screen.queryByText('Aún no hay proveedores')).toBeNull()
  expect(container.querySelector('[aria-busy="true"]')).toBeTruthy()

  // It could not be read: the app's banner says so, and here nothing pretends to be loading.
  rerender(<Host providers={[]} catalogEngine={null} />)
  expect(screen.queryByText('Aún no hay proveedores')).toBeNull()
  expect(container.querySelector('[aria-busy="true"]')).toBeNull()

  rerender(<Host providers={there} catalogEngine="srv" />)
  expect(await screen.findByText('cuenta-de-alla')).toBeTruthy()
  rerender(<Host providers={[]} catalogEngine="srv" />)
  expect(screen.getByText('Aún no hay proveedores')).toBeTruthy()

  // The same in Models.
  act(() => useUIStore.getState().setSettingsSection('models'))
  expect(screen.getByRole('button', { name: 'Agregar proveedor' })).toBeTruthy()
  rerender(<Host providers={here} catalogEngine="local" />)
  expect(screen.queryByRole('button', { name: 'Agregar proveedor' })).toBeNull()
})
