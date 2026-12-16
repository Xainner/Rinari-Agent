// «Rinari está usando tu PC» (idea-orbe.md §4.5): el marco dice la verdad del Engine.
import { describe, expect, it } from 'vitest'

import type { ToolTimelineItem, TurnTimeline } from '../activity/types'
import { buildHandsView, HANDS_LINGER_MS, type HandsInput } from './handsView'

const NOW = 1_000_000

function tool(name: string, partial: Partial<ToolTimelineItem> = {}): ToolTimelineItem {
  return { id: name, type: 'tool', activitySeq: 1, occurredAt: NOW - 1_000, toolCallId: name, tool: name, status: 'completed', arguments: '{}', ...partial }
}

function timeline(sessionId: string, items: ToolTimelineItem[], partial: Partial<TurnTimeline> = {}): TurnTimeline {
  return { turnId: `turn-${sessionId}`, sessionId, status: 'running', startedAt: 1, userMessage: 'manda el correo', items, ...partial }
}

function input(timelines: TurnTimeline[], busy: string[], partial: Partial<HandsInput> = {}): HandsInput {
  return {
    timelines: Object.fromEntries(timelines.map((entry) => [entry.turnId, entry])),
    busySessions: new Set(busy),
    lang: 'es',
    calm: false,
    now: NOW,
    ...partial,
  }
}

describe('buildHandsView', () => {
  it('shows the frame while a running turn acts in the owner’s apps, with what it did', () => {
    const click = tool('desktop.click', { presentation: { kind: 'tool', data: { did: 'invoke', via: 'control', control: '«Enviar» (button)' } } })
    const built = buildHandsView(input([timeline('s1', [tool('desktop.snapshot'), click])], ['s1']))
    expect(built.sessions).toEqual(['s1'])
    expect(built.view).toEqual({ active: true, label: 'Hizo clic en «Enviar»', chats: 1, paused: false, lang: 'es', calm: false })
  })

  it('has no frame for other tools, a finished turn or a turn waiting on an approval', () => {
    expect(buildHandsView(input([timeline('s1', [tool('desktop.open')])], ['s1'])).view.active).toBe(false)
    expect(buildHandsView(input([timeline('s1', [tool('desktop.clipboard')])], ['s1'])).view.active).toBe(false)
    expect(buildHandsView(input([timeline('s1', [tool('desktop.click')], { status: 'completed' })], [])).view.active).toBe(false)
    expect(buildHandsView(input([timeline('s1', [tool('desktop.click')], { status: 'approval' })], ['s1'])).view.active).toBe(false)
  })

  it('goes away 30 s after the last action even if the turn goes on with something else', () => {
    const old = tool('desktop.type', { occurredAt: NOW - HANDS_LINGER_MS - 1 })
    expect(buildHandsView(input([timeline('s1', [old])], ['s1'])).view.active).toBe(false)
    const running = tool('desktop.type', { occurredAt: NOW - HANDS_LINGER_MS - 1, status: 'running' })
    expect(buildHandsView(input([timeline('s1', [running])], ['s1'])).view).toMatchObject({ active: true, label: 'Escribiendo…' })
  })

  it('says she waits for the owner to let go of the mouse, without the paused look', () => {
    const waiting = tool('desktop.click', { status: 'running', occurredAt: NOW - 10, presentation: { kind: 'tool', live: 'Waiting for the owner to let go of the mouse…' } })
    expect(buildHandsView(input([timeline('s1', [waiting])], ['s1'])).view).toMatchObject({ active: true, paused: false, label: 'Esperando a que sueltes el mouse…' })
    const moved = tool('desktop.click', { status: 'failed', occurredAt: NOW - 10, presentation: { kind: 'tool', data: { reason: 'moved' } } })
    expect(buildHandsView(input([timeline('s1', [moved])], ['s1'])).view).toMatchObject({ active: true, paused: false, label: 'Esperó a que soltaras el mouse; vuelve a mirar' })
  })

  it('counts every chat «Detener» will stop and says when the owner’s touch paused her', () => {
    const paused = tool('desktop.click', { status: 'failed', occurredAt: NOW - 10, presentation: { kind: 'tool', data: { reason: 'paused' } } })
    const built = buildHandsView(input([timeline('s1', [tool('desktop.key')]), timeline('s2', [paused])], ['s1', 's2'], { lang: 'en', calm: true }))
    expect(built.sessions.sort()).toEqual(['s1', 's2'])
    expect(built.view).toMatchObject({ active: true, chats: 2, paused: true, lang: 'en', calm: true, label: 'Stopped: you touched the mouse or keyboard' })
  })
})
