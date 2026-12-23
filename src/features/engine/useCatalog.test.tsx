// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { setPlatformForTests } from '../../platform'
import { resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { useCatalog } from './useCatalog'

let bridge: TestBridge
let restore: () => void
/** What each environment answers; one that is missing fails. */
let answers: Record<string, string[] | Promise<string[]>>

const names = (items: Array<{ alias: string }>) => items.map((item) => item.alias)

beforeEach(() => {
  toast.mockClear()
  toast.error.mockClear()
  bridge = createTestBridge()
  answers = { local: ['openai'], srv: ['openai-srv'] }
  const listed = async (engine: string) => {
    if (!answers[engine]) throw { code: 'ENGINE_UNAVAILABLE', message: 'no answer' }
    return answers[engine]
  }
  bridge.mockCommand('provider_list', async (_args, engine) => ({ providers: (await listed(engine)).map((alias) => ({ id: alias, alias, enabled: true })) }))
  bridge.mockCommand('model_list', async (_args, engine) => ({ models: (await listed(engine)).map((alias) => ({ id: `m-${alias}`, alias: `m-${alias}`, provider_id: alias })) }))
  bridge.mockCommand('model_discovery_start', () => ({}))
  restore = setPlatformForTests(bridge)
})
afterEach(() => {
  cleanup()
  resetEnvironmentsForTests()
  restore()
})

it('a late answer of the environment before does not replace the one in use', async () => {
  let late: (value: string[]) => void = () => {}
  answers.local = new Promise((resolve) => { late = resolve })
  const { result } = renderHook(() => useCatalog())
  act(() => { void result.current.refreshCatalog(false) })
  setContextEngine('srv')
  await act(async () => { await result.current.refreshCatalog(false) })
  expect(names(result.current.providers)).toEqual(['openai-srv'])
  await act(async () => { late(['openai']) })
  expect(names(result.current.providers)).toEqual(['openai-srv'])
  expect(names(result.current.models)).toEqual(['m-openai-srv'])
  expect(result.current.catalogEngine).toBe('srv')
})

it('without its list, another environment does not keep the providers of the one before', async () => {
  const { result } = renderHook(() => useCatalog())
  await act(async () => { await result.current.refreshCatalog(false) })
  expect(result.current).toMatchObject({ catalogEngine: 'local', catalogError: null })
  // The same environment failing keeps what is on screen, as always.
  delete answers.local
  await act(async () => { await result.current.refreshCatalog(false) })
  expect(names(result.current.providers)).toEqual(['openai'])
  expect(result.current).toMatchObject({ catalogEngine: 'local', catalogError: 'no answer' })
  // Another one: its models could not be picked there.
  delete answers.srv
  setContextEngine('srv')
  await act(async () => { await result.current.refreshCatalog(false) })
  expect(result.current).toMatchObject({ providers: [], models: [], catalogEngine: null, catalogError: 'no answer' })
  answers.srv = ['openai-srv']
  await act(async () => { await result.current.refreshCatalog(false) })
  expect(names(result.current.providers)).toEqual(['openai-srv'])
  expect(result.current).toMatchObject({ catalogEngine: 'srv', catalogError: null })
})

it('what happens to the providers of another environment is not told as if it were here', async () => {
  const { result } = renderHook(() => useCatalog())
  await act(async () => { await result.current.refreshCatalog(false) })
  const asked = () => bridge.calls.filter((call) => call.name === 'provider_list').length
  const before = asked()
  // Both have an «openai»: the one that failed is the server's.
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'model.discovery.failed', engine: 'srv', payload: { provider: 'openai', error: { message: 'HTTP 401' } } }))
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'model.discovery.completed', engine: 'srv', payload: { added: { openai: ['gpt-9'] } } }))
  expect(result.current.catalogError).toBeNull()
  expect(toast).not.toHaveBeenCalled()
  expect(asked()).toBe(before)
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'model.discovery.failed', engine: 'local', payload: { provider: 'openai', error: { message: 'HTTP 401' } } }))
  expect(result.current.catalogError).toBe('HTTP 401')
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'models.changed', engine: 'local', payload: {} }))
  await waitFor(() => expect(asked()).toBe(before + 1))
})
