// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider, translate } from '../../i18n'
import { usePresenceStore } from '../../stores/presence'
import { useSessionDockStore } from '../../stores/sessionDock'
import { useEnvironments } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { attentionText, itemText } from './autonomy'

const commands = {
  sendTo: vi.fn(async () => true),
  steerTo: vi.fn(async () => true),
  queueTo: vi.fn(async () => true),
  forkSession: vi.fn(),
  renameSession: vi.fn(),
  discoverCatalog: vi.fn(),
  refreshModels: vi.fn(),
  retryHistoryFor: vi.fn(),
  loadEarlierFor: vi.fn(),
}
const busy = new Set<string>()
let capabilities: Record<string, boolean> = { turn_context_v1: true, turn_steering_v1: true }
vi.mock('../engine/EngineContext', () => ({
  useEngineCommands: () => commands,
  useEngineData: () => ({ status: { capabilities }, ready: true, models: [], providers: [], historyInfo: {}, historyPhases: {} }),
  useOptionalEngineData: () => ({ status: { capabilities } }),
  useRuntimeStore: () => ({ getState: () => ({ busySessions: busy }) }),
}))
const paneSend = vi.fn(async () => true)
/** What the place where she works has: not what the chat next to her has. */
const catalog = { models: [{ id: 'mdl_1', alias: 'qwen' }], providers: [{ alias: 'ollama' }], known: true, discover: vi.fn(), refresh: vi.fn() }
let connected = true
vi.mock('../board/usePaneSession', () => ({
  usePaneSession: (sessionId: string) => ({
    sessionId, record: null, messages: [], timelines: {}, busy: false, connected, activeModel: null, catalog, capabilities,
    send: paneSend, stop: vi.fn(), setMode: vi.fn(), setPermission: vi.fn(), useModel: vi.fn(),
    searchFiles: vi.fn(), prepareAttachments: vi.fn(), cancelAttachmentPreparation: vi.fn(), implementPlan: vi.fn(),
    resolveApproval: vi.fn(), reasoningEffort: 'off', setReasoningEffort: vi.fn(),
  }),
}))
let chatProps: Record<string, unknown> | null = null
vi.mock('../../components/ChatView', () => ({
  default: (props: Record<string, unknown>) => {
    chatProps = props
    return <div data-testid="chat-view" />
  },
}))
vi.mock('../../components/chat/QueueBar', () => ({ default: () => null }))

import PresenceSideChat from './PresenceSideChat'
import { useRinariMention } from './useRinariMention'

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('es', key, vars)

beforeEach(() => {
  window.localStorage.clear()
  vi.clearAllMocks()
  busy.clear()
  chatProps = null
  connected = true
  resetEnvironmentsForTests()
  capabilities = { turn_context_v1: true, turn_steering_v1: true }
  usePresenceStore.setState({ enabled: true, sessionId: 'p' })
  useSessionDockStore.setState({ layouts: {} })
})
afterEach(cleanup)

describe('Rinari in the side panel (plan 0.4.6 §11.1)', () => {
  it('sends what the owner writes there with the open chat as context', async () => {
    render(<I18nProvider lang="es"><PresenceSideChat hostSessionId="ses_chat" /></I18nProvider>)
    expect(screen.getByTestId('presence-side').getAttribute('data-session-id')).toBe('p')
    const onSend = chatProps?.onSend as (text: string) => Promise<boolean>
    await act(async () => { await onSend('resume esto') })
    expect(paneSend).toHaveBeenCalledWith('resume esto', [], { context: { session_id: 'ses_chat' } })
    const onSteer = chatProps?.onSteer as (text: string, files: unknown[], now?: boolean) => Promise<boolean>
    await act(async () => { await onSteer('y además', [], false) })
    expect(commands.steerTo).toHaveBeenCalledWith('p', 'y además', [], false, { session_id: 'ses_chat' })
    expect(chatProps?.composerAcceptsGlobalFocus).toBe(false)
  })

  it('sends nothing extra to a version of Rinari without the context', async () => {
    capabilities = { turn_steering_v1: true }
    render(<I18nProvider lang="es"><PresenceSideChat hostSessionId="ses_chat" /></I18nProvider>)
    const onSend = chatProps?.onSend as (text: string) => Promise<boolean>
    await act(async () => { await onSend('hola') })
    expect(paneSend).toHaveBeenCalledWith('hola', [], {})
  })

  it('works with what there is where her conversation lives, and its settings are the ones opened', () => {
    rememberSessionEngine('p', 'srv_1')
    connected = false
    render(<I18nProvider lang="es"><PresenceSideChat hostSessionId="ses_chat" /></I18nProvider>)
    expect(chatProps).toMatchObject({ models: catalog.models, providers: catalog.providers, engineReady: false })
    ;(chatProps?.onRefreshModels as () => void)()
    expect(catalog.refresh).toHaveBeenCalled()
    act(() => (chatProps?.onOpenProviders as () => void)())
    expect(useUIStore.getState()).toMatchObject({ view: 'settings', settingsSection: 'providers' })
    expect(useEnvironments.getState().settingsEngine).toBe('srv_1')
  })

  it('says how to turn Presencia on when it is off', () => {
    usePresenceStore.setState({ enabled: false, sessionId: null })
    render(<I18nProvider lang="es"><PresenceSideChat hostSessionId="ses_chat" /></I18nProvider>)
    expect(screen.getByTestId('presence-side-off').textContent).toContain('Presencia está apagada')
    expect(screen.queryByTestId('chat-view')).toBeNull()
  })
})

describe('@Rinari from a chat (RC-11)', () => {
  it('starts her turn with the chat as context and opens her in the side panel', async () => {
    const { result } = renderHook(() => useRinariMention('ses_chat'))
    await act(async () => { await result.current?.('avísame cuando acabe', []) })
    expect(commands.sendTo).toHaveBeenCalledWith('p', 'avísame cuando acabe', [], { context: { session_id: 'ses_chat' } })
    const layout = useSessionDockStore.getState().layoutFor('ses_chat')
    expect(layout.visible && layout.views.includes('presence')).toBe(true)
  })

  it('joins her running turn when she is working', async () => {
    busy.add('p')
    const { result } = renderHook(() => useRinariMention('ses_chat'))
    await act(async () => { await result.current?.('¿y eso?', []) })
    expect(commands.steerTo).toHaveBeenCalledWith('p', '¿y eso?', [], false, { session_id: 'ses_chat' })
    expect(commands.sendTo).not.toHaveBeenCalled()
  })

  it('is offered by what the Rinari that answers can do, whatever this computer has', () => {
    capabilities = {}
    rememberSessionEngine('p', 'srv_1')
    const environments = useEnvironments.getState().environments
    useEnvironments.setState({ environments: [...environments, { engine: 'srv_1', name: 'Taller', machineName: null, kind: 'remote', state: 'ready', environmentId: null, capabilities: { turn_context_v1: true } }] })
    expect(renderHook(() => useRinariMention('ses_chat')).result.current).toBeTruthy()
    useEnvironments.setState({ environments })
  })

  it('is not offered in her own conversation, with Presencia off, or without the context', () => {
    expect(renderHook(() => useRinariMention('p')).result.current).toBeUndefined()
    capabilities = { turn_steering_v1: true }
    expect(renderHook(() => useRinariMention('ses_chat')).result.current).toBeUndefined()
    capabilities = { turn_context_v1: true }
    usePresenceStore.setState({ enabled: false })
    expect(renderHook(() => useRinariMention('ses_chat')).result.current).toBeUndefined()
  })
})

describe('a notice she wrote', () => {
  it('reaches the system in her words', () => {
    const item = {
      id: 'inb_1', event: 'presence.note', category: 'system' as const, session_id: 'p', title: 'El panel ya terminó.',
      detail: '', attention: 'now' as const, status: 'filed' as const, order_id: null, action_id: null, repeats: 1,
      created_at: '2026-12-16T10:00:00Z', updated_at: '2026-12-16T10:00:00Z',
    }
    expect(attentionText({ kind: 'event', item }, t)).toEqual({ title: 'Rinari te avisa', body: 'El panel ya terminó.', sessionId: 'p' })
    expect(itemText(item, t)).toBe('Rinari te avisó: «El panel ya terminó.»')
  })
})
