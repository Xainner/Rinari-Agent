import { beforeEach, describe, expect, it, vi } from 'vitest'

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const projectInitStart = vi.hoisted(() => vi.fn(async () => ({ status: 'started', turn_id: 't1', session_id: 's1' })))
const goalSet = vi.hoisted(() => vi.fn(async (sessionId: string, objective: string) => ({ goal: { session_id: sessionId, objective, state: 'active' } })))
const contextStatus = vi.hoisted(() => vi.fn())
const contextSettingsGet = vi.hoisted(() => vi.fn())
const contextSettingsSet = vi.hoisted(() => vi.fn(async (value: unknown) => value))
vi.mock('../../services/engine', async (original) => ({
  ...(await original<typeof import('../../services/engine')>()),
  engineApi: { projectInitStart, goalSet, contextStatus, contextSettingsGet, contextSettingsSet },
}))

import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import { runUiCommand, type UiCommandDeps } from './slashUi'

const deps = (patch: Partial<UiCommandDeps> = {}): UiCommandDeps => ({
  sessionId: 's1',
  reveal: vi.fn(),
  fork: vi.fn(),
  rename: vi.fn(),
  hasProject: true,
  ...patch,
})

describe('/init (#81)', () => {
  beforeEach(() => {
    projectInitStart.mockClear()
    toast.mockClear()
  })

  it('starts the read-only turn of the conversation', async () => {
    expect(await runUiCommand('init', '', deps())).toBe(true)
    expect(projectInitStart).toHaveBeenCalledWith('s1')
  })

  it('a new conversation is created first', async () => {
    const ensureSession = vi.fn(async () => 's_new')
    await runUiCommand('init', '', deps({ sessionId: '', ensureSession }))
    expect(ensureSession).toHaveBeenCalled()
    expect(projectInitStart).toHaveBeenCalledWith('s_new')
  })

  it('without a project it says why and starts nothing', async () => {
    await runUiCommand('init', '', deps({ hasProject: false }))
    expect(projectInitStart).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('a conversation that could not be created says so', async () => {
    await runUiCommand('init', '', deps({ sessionId: '', ensureSession: async () => null }))
    expect(projectInitStart).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledTimes(1)
  })
})

it('/skills opens the library of the environment its conversation lives in', async () => {
  rememberSessionEngine('ses_far', 'srv')
  expect(await runUiCommand('skills', '', deps({ sessionId: 'ses_far' }))).toBe(true)
  expect(useUIStore.getState()).toMatchObject({ view: 'settings', settingsSection: 'skills' })
  expect(useEnvironments.getState().settingsEngine).toBe('srv')
  useUIStore.getState().goChat()
  resetEnvironmentsForTests()
})

describe('/goal in a new conversation', () => {
  beforeEach(() => {
    goalSet.mockClear()
    toast.mockClear()
  })

  it('an objective creates the conversation first, then the goal', async () => {
    const ensureSession = vi.fn(async () => 's_new')
    expect(await runUiCommand('goal', 'ship the menu', deps({ sessionId: '', ensureSession }))).toBe(true)
    expect(goalSet).toHaveBeenCalledWith('s_new', 'ship the menu')
  })

  it('when the conversation cannot be created it says so and gives the text back', async () => {
    expect(await runUiCommand('goal', 'ship the menu', deps({ sessionId: '', ensureSession: async () => null }))).toBe(false)
    expect(goalSet).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('a failed command gives its text back', async () => {
    goalSet.mockRejectedValueOnce(new Error('boom'))
    expect(await runUiCommand('goal', 'ship the menu', deps())).toBe(false)
  })
})

describe('/autocompact', () => {
  const settings = { enabled: true, compact_at_percent: 80, model_id: null, model_windows: {}, compact_at_tokens: null, model_compact_at: { other: 300000 } }
  beforeEach(() => {
    toast.mockClear()
    toast.error.mockClear()
    contextSettingsSet.mockClear()
    contextSettingsGet.mockResolvedValue({ ...settings })
  })

  it('sets the amount for this chat\'s model and says what applies now', async () => {
    contextStatus
      .mockResolvedValueOnce({ model_id: 'opus', model_alias: 'claude-opus-5-5', compact_at_tokens: 800000, compact_at_percent: 80, compact_at_source: 'percent' })
      .mockResolvedValueOnce({ model_id: 'opus', model_alias: 'claude-opus-5-5', compact_at_tokens: 500000, compact_at_percent: 80, compact_at_source: 'model' })
    expect(await runUiCommand('autocompact', '500k', deps())).toBe(true)
    expect(contextStatus).toHaveBeenCalledWith({ session_id: 's1' })
    expect(contextSettingsSet).toHaveBeenCalledWith({ ...settings, model_compact_at: { other: 300000, opus: 500000 } }, undefined)
    expect(String(toast.mock.calls.at(-1)?.[0])).toContain('claude-opus-5-5 compacta al llegar a 500k tokens')
  })

  it('the limits it changes are the ones of where the conversation lives', async () => {
    contextStatus.mockResolvedValue({ model_id: 'opus', model_alias: 'opus', compact_at_tokens: 500000, compact_at_percent: 80, compact_at_source: 'model' })
    contextSettingsGet.mockClear()
    rememberSessionEngine('s1', 'srv_1')
    expect(await runUiCommand('autocompact', '500k', deps())).toBe(true)
    resetEnvironmentsForTests()
    expect(contextSettingsGet).toHaveBeenCalledWith('srv_1')
    expect(contextSettingsSet).toHaveBeenCalledWith(expect.objectContaining({ model_compact_at: { other: 300000, opus: 500000 } }), 'srv_1')
  })

  it('off removes it, and an unreadable amount changes nothing and keeps the text', async () => {
    contextSettingsGet.mockResolvedValue({ ...settings, model_compact_at: { opus: 500000 } })
    contextStatus.mockResolvedValue({ model_id: 'opus', model_alias: 'opus', compact_at_tokens: 800000, compact_at_percent: 80, compact_at_source: 'percent' })
    await runUiCommand('autocompact', 'off', deps())
    expect(contextSettingsSet).toHaveBeenCalledWith({ ...settings, model_compact_at: {} }, undefined)
    contextSettingsSet.mockClear()
    expect(await runUiCommand('autocompact', 'mucho', deps())).toBe(false)
    expect(contextSettingsSet).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('alone it only tells', async () => {
    contextStatus.mockResolvedValue({ model_id: 'opus', model_alias: 'opus', compact_at_tokens: 800000, compact_at_percent: 80, compact_at_source: 'percent' })
    await runUiCommand('autocompact', '', deps())
    expect(contextSettingsSet).not.toHaveBeenCalled()
    expect(String(toast.mock.calls.at(-1)?.[0])).toContain('80 %')
  })
})
