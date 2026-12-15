// @vitest-environment jsdom
// «Rinari está usando tu PC» desde el renderer principal: publica el marco y «Detener» detiene esos chats.
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { engineEventAction } from '../activity/turnTimelineReducer'
import { createRuntimeStore } from '../engine/runtimeStore'
import { useHandsFrame, type HandsSession } from './useHandsFrame'

let bridge: TestBridge
let restore: () => void

function Host({ value }: { value: HandsSession }) {
  useHandsFrame(value)
  return null
}

const event = (name: string, payload: Record<string, unknown>) => engineEventAction({ type: 'event', event: name, payload }, Date.now())!

beforeEach(() => {
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
})

afterEach(() => {
  cleanup()
  restore()
})

describe('useHandsFrame', () => {
  it('shows the frame while a chat acts in the apps, and «Detener» stops that chat', async () => {
    const value = { runtime: createRuntimeStore(), cancelTurnFor: vi.fn(async () => {}) }
    render(<Host value={value} />)
    await act(async () => {})
    // Nothing happened: nothing crosses IPC.
    expect(bridge.handsViews).toEqual([])
    const { dispatch } = value.runtime.getState()
    act(() => {
      dispatch(event('turn.started', { turn_id: 't1', session_id: 'A' }))
      dispatch({ type: 'busy/set', sessionId: 'A', busy: true })
      dispatch(event('tool.started', { turn_id: 't1', session_id: 'A', tool_call_id: 'c1', tool: 'desktop.click', activity_seq: 1, arguments: { ref: 5 } }))
    })
    await waitFor(() => expect(bridge.handsViews.at(-1)).toMatchObject({ active: true, chats: 1, label: 'Haciendo clic…' }))
    await act(async () => bridge.emitHandsStop())
    expect(value.cancelTurnFor).toHaveBeenCalledWith('A')
    act(() => {
      dispatch(event('turn.completed', { turn_id: 't1', session_id: 'A' }))
      dispatch({ type: 'busy/set', sessionId: 'A', busy: false })
    })
    await waitFor(() => expect(bridge.handsViews.at(-1)).toMatchObject({ active: false }))
  })
})
