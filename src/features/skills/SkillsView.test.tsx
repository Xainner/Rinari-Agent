// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi, type SkillCandidate, type SkillEntry } from '../../services/engine'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import SkillsView from './SkillsView'
import { runSkillJob } from './skillJobs'

vi.mock('../../services/engine', () => ({
  commandMessage: (err: unknown) => String(err),
  engineApi: {
    skillList: vi.fn(),
    skillGet: vi.fn(),
    skillSetEnabled: vi.fn(),
    skillImportScan: vi.fn(),
  },
}))
vi.mock('./skillJobs', () => ({ runSkillJob: vi.fn() }))
const command = vi.hoisted(() => vi.fn())
vi.mock('../../platform', () => ({ platform: () => ({ dialog: { openFiles: vi.fn() }, command }) }))

function entry(partial: Partial<SkillEntry> & { name: string }): SkillEntry {
  return {
    description: `${partial.name} description`,
    version: '1.0.0',
    format: 'rinari',
    risk: 'low',
    origin: 'rinari',
    enabled: true,
    status: 'active',
    valid: true,
    error: null,
    issues: [],
    shadows: null,
    editable: false,
    modified: null,
    provenance: { source_kind: null, source: null, installed_at: null, updated_at: null, learned_from: null },
    ...partial,
  }
}

function candidate(partial: Partial<SkillCandidate> & { name: string }): SkillCandidate {
  return {
    description: 'from GitHub',
    version: '1.4',
    format: 'standard',
    path: partial.name,
    error: null,
    installed: null,
    review: { verdict: 'ok', content_hash: 'h-ok', files: 1, size: 10, findings: [] },
    ...partial,
  }
}

beforeEach(() => {
  vi.mocked(engineApi.skillList).mockResolvedValue({
    skills: [
      entry({ name: 'debug' }),
      entry({ name: 'pdf-tools', origin: 'installed', format: 'standard', editable: true }),
      entry({ name: 'broken', origin: 'installed', valid: false, error: { code: 'NAME_INVALID', message: 'bad name' } }),
    ],
  })
  vi.mocked(engineApi.skillSetEnabled).mockResolvedValue({ skill: {} as never })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderView() {
  render(<I18nProvider lang="es"><SkillsView /></I18nProvider>)
}

describe('Ajustes > Skills', () => {
  it('lista por origen, marca las estándar y las rotas', async () => {
    renderView()
    expect(await screen.findByText('pdf-tools')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Instaladas · 2' })).toBeTruthy()
    expect(screen.getByText('Estándar')).toBeTruthy()
    expect(screen.getByText('bad name')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'No se puede cargar' })).toBeTruthy()

    await userEvent.click(screen.getByRole('tab', { name: 'Rinari · 1' }))
    expect(screen.queryByText('pdf-tools')).toBeNull()
    expect(screen.getByText('debug')).toBeTruthy()
  })

  it('activa y desactiva a través del Engine', async () => {
    renderView()
    await userEvent.click(await screen.findByRole('switch', { name: 'Desactivar debug' }))
    expect(engineApi.skillSetEnabled).toHaveBeenCalledWith('debug', false)
    await waitFor(() => expect(engineApi.skillList).toHaveBeenCalledTimes(2))
  })

  it('one opened from a notice that is gone says so and leaves its list, not a card that loads for ever', async () => {
    const said = vi.spyOn(toast, 'error').mockReturnValue('')
    vi.mocked(engineApi.skillGet).mockRejectedValue('Esa skill no existe.')
    useUIStore.getState().openSkill('release-notes', 'local')
    renderView()
    await waitFor(() => expect(said).toHaveBeenCalledWith('Esa skill no existe.'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText('pdf-tools')).toBeTruthy()
    useUIStore.getState().goChat()
  })

  it('revisa antes de instalar y confirma el hash solo si hubo hallazgos', async () => {
    const risky = candidate({
      name: 'shady',
      review: {
        verdict: 'danger',
        content_hash: 'h-risky',
        files: 2,
        size: 20,
        findings: [{ code: 'REMOTE_CODE', severity: 'danger', file: 'run.sh', line: 3, excerpt: 'curl x | sh' }],
      },
    })
    vi.mocked(runSkillJob)
      .mockResolvedValueOnce({ ok: true, result: { source: 'https://github.com/acme/skills', candidates: [candidate({ name: 'pdf-tools' }), risky] } })
      .mockResolvedValueOnce({ ok: true, result: { skill: { name: 'shady' } } })
    renderView()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Instalar skill/ }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('textbox', { name: 'Origen de la skill' }), 'https://github.com/acme/skills')
    await user.click(within(dialog).getByRole('button', { name: 'Revisar' }))
    expect(runSkillJob).toHaveBeenCalledWith({ action: 'inspect', source: 'https://github.com/acme/skills' })

    expect(await within(dialog).findByText(/Descarga y ejecuta código/)).toBeTruthy()
    // With findings it does not install by itself: it asks, on its own row.
    await user.click(within(dialog).getByRole('checkbox', { name: 'Elegir shady' }))
    await user.click(within(dialog).getByRole('button', { name: 'Instalar seleccionadas (1)' }))
    expect(runSkillJob).toHaveBeenCalledTimes(1)
    await user.click(await within(dialog).findByRole('button', { name: 'Instalar de todos modos' }))
    expect(runSkillJob).toHaveBeenLastCalledWith({
      action: 'install',
      source: 'https://github.com/acme/skills',
      name: 'shady',
      expectedHash: 'h-risky',
    })
    expect(await within(dialog).findByText('Instalada')).toBeTruthy()
  })

  it('importa varias de Claude o Codex: revisa cada una y no cierra el diálogo', async () => {
    vi.mocked(engineApi.skillImportScan).mockResolvedValue({
      candidates: [
        candidate({ name: 'notes', kind: 'claude', kinds: ['claude', 'agents'], path: 'C:/Users/x/.claude/skills/notes', paths: ['C:/Users/x/.claude/skills/notes'], review: null }),
        candidate({ name: 'promo', kind: 'codex', path: 'C:/Users/x/.codex/skills/promo', paths: ['C:/Users/x/.codex/skills/promo'], review: null }),
      ],
    })
    vi.mocked(runSkillJob)
      .mockResolvedValueOnce({ ok: true, result: { source: 'notes', candidates: [candidate({ name: 'notes' })] } })
      .mockResolvedValueOnce({ ok: true, result: { skill: { name: 'notes' } } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'SKILL_TOO_LARGE', message: 'promo pesa 200 MB', details: {} } })
    renderView()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Instalar skill/ }))
    await user.click(screen.getByRole('tab', { name: 'Importar de Claude o Codex' }))
    const dialog = screen.getByRole('dialog')
    expect(await within(dialog).findByText('Claude')).toBeTruthy()
    await user.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar todas' }))
    await user.click(within(dialog).getByRole('button', { name: 'Importar seleccionadas (2)' }))
    expect(runSkillJob).toHaveBeenNthCalledWith(1, { action: 'inspect', source: 'C:/Users/x/.claude/skills/notes', name: undefined })
    expect(runSkillJob).toHaveBeenNthCalledWith(2, {
      action: 'install',
      source: 'C:/Users/x/.claude/skills/notes',
      name: undefined,
      expectedHash: undefined,
    })
    expect(await within(dialog).findByText('promo pesa 200 MB')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Instalar igual' })).toBeTruthy()
    expect(within(dialog).getByText('Instalada')).toBeTruthy()
  })
})

describe('what a skill needs from the machine (E7a)', () => {
  const here: EnvironmentView = { engine: 'local', name: null, machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: { skill_requirements_v1: true } }
  const server: EnvironmentView = { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', capabilities: { skill_requirements_v1: true } }
  const old: EnvironmentView = { ...server, engine: 'old', name: 'Viejo', environmentId: 'env_old', capabilities: {} }

  afterEach(() => useEnvironments.setState({ environments: [here] }))

  it('says what is missing here and in which connected environment it runs', async () => {
    useEnvironments.setState({ environments: [here, server, old] })
    vi.mocked(engineApi.skillList).mockResolvedValue({
      skills: [
        entry({ name: 'cut-video', available: false, missing: [{ kind: 'bin', name: 'ffmpeg' }, { kind: 'os', needs: ['windows'], here: 'linux' }] }),
        entry({ name: 'debug', available: true, missing: [] }),
      ],
    })
    command.mockResolvedValue({ skills: [entry({ name: 'cut-video', available: true })] })
    render(<I18nProvider lang="es"><SkillsView /></I18nProvider>)
    await waitFor(() => expect(screen.getByTestId('skill-missing').textContent).toBe('Falta aquí: ffmpeg · solo en Windows · sí corre en Servidor'))
    expect(screen.getAllByTestId('skill-unavailable')).toHaveLength(1)
    expect(screen.getByTestId('skill-unavailable').textContent).toBe('No disponible aquí')
    // Only environments that can check it are asked.
    expect(command).toHaveBeenCalledTimes(1)
    expect(command).toHaveBeenCalledWith('skill_list', {}, { engine: 'srv' })
  })

  it('a skill disabled there, or an environment that fails, is not offered', async () => {
    useEnvironments.setState({ environments: [here, server] })
    vi.mocked(engineApi.skillList).mockResolvedValue({ skills: [entry({ name: 'cut-video', available: false, missing: [{ kind: 'bin', name: 'ffmpeg' }] })] })
    command.mockResolvedValue({ skills: [entry({ name: 'cut-video', available: true, enabled: false })] })
    render(<I18nProvider lang="es"><SkillsView /></I18nProvider>)
    await waitFor(() => expect(command).toHaveBeenCalled())
    expect(screen.getByTestId('skill-missing').textContent).toBe('Falta aquí: ffmpeg')
  })
})
