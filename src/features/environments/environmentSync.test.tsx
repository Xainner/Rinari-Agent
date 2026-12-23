// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { I18nProvider } from '../../i18n'
import MessageBubble from '../../components/MessageBubble'
import { createInitialTimelineState, turnTimelineReducer } from '../activity/turnTimelineReducer'
import { createRuntimeStore } from '../engine/runtimeStore'
import { historyToMessages } from '../engine/history'
import { rememberSessionEngine, resetEnvironmentsForTests, engineOfSession } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import { SettingsEnvironmentPicker } from './SettingsEnvironmentPicker'
import type { HistoryMessage } from '../../services/engine'

afterEach(() => {
  cleanup()
  resetEnvironmentsForTests()
  useEnvironments.setState({ settingsEngine: null, draftEngine: null, defaultEngine: 'local' })
})

describe('approvals pending before this window connected', () => {
  it('count as waiting, once each, with the card approval.requested had', () => {
    const card = {
      approval_id: 'apr_1',
      session_id: 'ses_a',
      turn_id: 'turn_1',
      tool: 'shell.exec',
      target: 'npm test',
      risk: 'high',
      description: 'Run the tests',
    }
    let state = turnTimelineReducer(createInitialTimelineState(), { type: 'approvals/restored', approvals: [card, { junk: true }] })
    expect(state.approvals).toMatchObject([
      {
        approval_id: 'apr_1',
        session_id: 'ses_a',
        turn_id: 'turn_1',
        capability: 'shell.exec',
        target: 'npm test',
        risk: 'high',
        description: 'Run the tests',
        status: 'pending',
        card: { type: 'approval', approvalId: 'apr_1', status: 'pending', target: 'npm test' },
      },
    ])
    // Reading the list again (another reconnection) does not duplicate it.
    const again = turnTimelineReducer(state, { type: 'approvals/restored', approvals: [card] })
    expect(again).toBe(state)
    state = turnTimelineReducer(state, { type: 'approvals/restored', approvals: [] })
    expect(state.approvals).toHaveLength(1)
  })
})

describe('a reconnected environment', () => {
  it('forgets only its own conversations', () => {
    rememberSessionEngine('ses_remote', 'srv')
    const store = createRuntimeStore()
    store.getState().dispatch({
      type: 'approvals/restored',
      approvals: [
        { approval_id: 'a_local', session_id: 'ses_local', turn_id: 't1' },
        { approval_id: 'a_remote', session_id: 'ses_remote', turn_id: 't2' },
      ],
    })
    const before = store.getState().generation
    store.getState().resetSessions((sessionId) => (engineOfSession(sessionId) ?? 'local') === 'srv')
    expect(store.getState().approvals.map((item) => item.approval_id)).toEqual(['a_local'])
    expect(store.getState().generation).toBe(before + 1)
  })
})

describe('where a message came from', () => {
  const telegram = {
    id: 'm1',
    role: 'user' as const,
    content: 'Busca el informe y mándamelo',
    createdAt: 1,
    origin: { kind: 'user' as const, via: { window: 'telegram' as const } },
  }

  it('says «desde Telegram» for a message from another window, not for one from this app', () => {
    const { rerender } = render(<I18nProvider lang="es"><MessageBubble message={telegram} /></I18nProvider>)
    expect(screen.getByTestId('user-message-via').textContent).toBe('desde Telegram')
    rerender(<I18nProvider lang="es"><MessageBubble message={{ ...telegram, origin: { kind: 'user', via: { window: 'desktop' } } }} /></I18nProvider>)
    expect(screen.queryByTestId('user-message-via')).toBeNull()
    rerender(<I18nProvider lang="en"><MessageBubble message={{ ...telegram, origin: { kind: 'user', via: { window: 'web', label: 'Rinari Web' } } }} /></I18nProvider>)
    expect(screen.getByTestId('user-message-via').textContent).toBe('from Rinari Web')
  })

  it('keeps the window in the history', () => {
    const row = (seq: number, via: 'telegram' | 'desktop'): HistoryMessage => ({
      id: `r${seq}`,
      seq,
      role: 'user',
      content: `m${seq}`,
      tool_calls: null,
      tool_call_id: null,
      name: null,
      created_at: '2026-11-29T10:00:00.000Z',
      origin: { kind: 'user', via: { window: via } },
    } as HistoryMessage)
    const [fromTelegram, fromHere] = historyToMessages([row(1, 'telegram'), row(2, 'desktop')])
    expect(fromTelegram.origin?.via?.window).toBe('telegram')
    expect(fromHere.origin).toBeUndefined()
  })
})

describe('Settings of one environment at a time', () => {
  it('appears with more than one environment and chooses whose settings are edited', async () => {
    useEnvironments.setState({
      environments: [
        { engine: 'local', name: null, machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: {} },
      ],
      settingsEngine: 'local',
    })
    const { rerender } = render(<I18nProvider lang="es"><SettingsEnvironmentPicker /></I18nProvider>)
    expect(screen.queryByTestId('settings-environment')).toBeNull()

    act(() => {
      useEnvironments.setState({
        environments: [
          { engine: 'local', name: null, machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: {} },
          { engine: 'srv', name: 'Mi servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', server: 'https://rinari.example.test', capabilities: {} },
        ],
      })
    })
    rerender(<I18nProvider lang="es"><SettingsEnvironmentPicker /></I18nProvider>)
    expect(screen.getByTestId('settings-environment').textContent).toContain('Este equipo')
    act(() => useEnvironments.getState().setSettingsEngine('srv'))
    expect(screen.getByTestId('settings-environment').textContent).toContain('Mi servidor')
  })
})
