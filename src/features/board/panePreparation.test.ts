// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { defaultBoard, useBoardStore } from '../../stores/board'
import { useBoardStatusStore } from '../../stores/boardStatus'
import type { PaneStatus } from '../engine/sessionSelectors'
import type { PrepareSessionResult } from '../engine/useSessionList'
import { SLOW_PREPARATION_MS, prepareAgain, resetPanePreparationForTests, usePanePreparation, wantPrepared } from './panePreparation'

/** Each call stays open until it is answered by hand. */
const calls: Array<{ sessionId: string; answer: (result: PrepareSessionResult) => void }> = []
const prepare = vi.fn((sessionId: string) => new Promise<PrepareSessionResult>((answer) => calls.push({ sessionId, answer })))
const ok = { ok: true, session: {} } as unknown as PrepareSessionResult
const asked = () => calls.map((call) => call.sessionId)
const state = (sessionId: string) => usePanePreparation.getState().bySession[sessionId]?.state
const settle = () => vi.advanceTimersByTimeAsync(0)
const answer = async (sessionId: string, result = ok) => {
  calls.filter((call) => call.sessionId === sessionId).at(-1)!.answer(result)
  await settle()
}
const want = (...ids: string[]) => ids.map((id) => wantPrepared(id, prepare, 1))
const board = (...panes: Array<{ sessionId: string; collapsed?: boolean }>) =>
  useBoardStore.getState().hydrate({ ...defaultBoard(), panes: panes.map((pane) => ({ paneId: `p_${pane.sessionId}`, ...pane })) })

beforeEach(() => {
  vi.useFakeTimers()
  calls.length = 0
  prepare.mockClear()
  resetPanePreparationForTests()
  resetEnvironmentsForTests()
  useBoardStatusStore.setState({ byPane: {} })
  board()
})
afterEach(() => vi.useRealTimers())

it('one that never answers does not hold the others', async () => {
  board({ sessionId: 'stuck' }, { sessionId: 'b' }, { sessionId: 'c' }, { sessionId: 'd' })
  want('stuck', 'b', 'c', 'd')
  await settle()
  await answer('b')
  await answer('c')
  await answer('d')
  expect(asked()).toEqual(['stuck', 'b', 'c', 'd'])
  expect(['stuck', 'b', 'c', 'd'].map(state)).toEqual(['loading', 'ready', 'ready', 'ready'])
})

it('when every place is taken by one that takes long, the next ones go on after a while', async () => {
  board({ sessionId: 'slow1' }, { sessionId: 'slow2' }, { sessionId: 'c' })
  want('slow1', 'slow2', 'c')
  await settle()
  expect(asked()).toEqual(['slow1', 'slow2'])
  await vi.advanceTimersByTimeAsync(SLOW_PREPARATION_MS)
  expect(asked()).toEqual(['slow1', 'slow2', 'c'])
  // They keep loading, and their answer still counts.
  expect(state('slow1')).toBe('loading')
  await answer('slow1')
  expect(state('slow1')).toBe('ready')
})

it('a removed pane does not start what it was waiting for', async () => {
  board({ sessionId: 'a' }, { sessionId: 'b' }, { sessionId: 'gone' }, { sessionId: 'd' })
  const [, , remove] = want('a', 'b', 'gone', 'd')
  await settle()
  remove()
  await answer('a')
  expect(asked()).toEqual(['a', 'b', 'd'])
  expect(state('gone')).toBeUndefined()
})

it('removing the one that is loading gives its place to the next', async () => {
  board({ sessionId: 'a' }, { sessionId: 'b' }, { sessionId: 'c' })
  const [remove] = want('a', 'b', 'c')
  await settle()
  remove()
  await settle()
  expect(asked()).toEqual(['a', 'b', 'c'])
  // What it answers later is nobody's.
  await answer('a')
  expect(state('a')).toBeUndefined()
})

it('an environment does not wait for another one', async () => {
  for (const id of ['far1', 'far2', 'far3']) rememberSessionEngine(id, 'srv_1')
  board({ sessionId: 'far1' }, { sessionId: 'far2' }, { sessionId: 'far3' }, { sessionId: 'here' })
  want('far1', 'far2', 'far3', 'here')
  await settle()
  expect(asked()).toEqual(['far1', 'far2', 'here'])
  await answer('here')
  expect(state('here')).toBe('ready')
})

it('the focused one goes first, then the ones that need you, the open ones and the folded ones', async () => {
  board({ sessionId: 'folded', collapsed: true }, { sessionId: 'open' }, { sessionId: 'asks', collapsed: true }, { sessionId: 'focused' })
  useBoardStore.getState().focusPane('p_focused')
  useBoardStatusStore.setState({ byPane: { p_asks: { kind: 'needs_you' } as PaneStatus } })
  // Whoever mounts first does not decide.
  want('folded', 'open', 'asks', 'focused')
  await settle()
  await answer('focused')
  await answer('asks')
  expect(asked()).toEqual(['focused', 'asks', 'open', 'folded'])
})

it('the same conversation in two places is asked once, and stays while one of them shows it', async () => {
  const [first, second] = want('a', 'a')
  await settle()
  expect(asked()).toEqual(['a'])
  first()
  await answer('a')
  expect(state('a')).toBe('ready')
  second()
})

it('what was ready stays so while it is checked again; a new Engine starts over', async () => {
  const [leave] = want('a')
  await settle()
  await answer('a')
  // Settings and back: it is asked again without going through «loading».
  leave()
  expect(state('a')).toBe('ready')
  const [leaveAgain] = want('a')
  await settle()
  expect(asked()).toEqual(['a', 'a'])
  expect(state('a')).toBe('ready')
  await answer('a', { ok: false, reason: 'missing', message: 'gone' })
  expect(usePanePreparation.getState().bySession.a).toEqual({ state: 'missing', message: 'gone' })

  leaveAgain()
  wantPrepared('a', prepare, 2)
  expect(state('a')).toBe('loading')
})

it('this computer starting again says nothing of what lives in a server', async () => {
  for (const id of ['far', 'slow']) rememberSessionEngine(id, 'srv_1')
  wantPrepared('here', prepare, 1)
  for (const id of ['far', 'slow']) wantPrepared(id, prepare)
  await settle()
  await answer('here')
  await answer('far')
  wantPrepared('here', prepare, 2)
  expect(state('here')).toBe('loading')
  expect(state('far')).toBe('ready')
  // The one that was on its way is not asked again: its answer is good.
  await answer('slow')
  expect(state('slow')).toBe('ready')
  expect(asked()).toEqual(['here', 'far', 'slow', 'here'])
})

it('«Reintentar» starts over: the answer of before does not count', async () => {
  want('a')
  await settle()
  prepareAgain('a')
  await settle()
  expect(asked()).toEqual(['a', 'a'])
  calls[0].answer({ ok: false, reason: 'unavailable', message: 'old' })
  await settle()
  expect(state('a')).toBe('loading')
  await answer('a')
  expect(state('a')).toBe('ready')
})
