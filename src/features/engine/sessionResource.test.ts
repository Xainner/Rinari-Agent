// @vitest-environment jsdom
// What a conversation is only asked for must not be lost when the first ask
// fails, or goes to the wrong Rinari because the environment is learnt later.
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { beforeEach, expect, it, vi } from 'vitest'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import { sessionResource } from './sessionResource'

beforeEach(() => resetEnvironmentsForTests())

it('asks again for who arrives after an ask that failed', async () => {
  const ask = vi.fn().mockRejectedValueOnce(new Error('not yet')).mockResolvedValue('answer')
  const resource = sessionResource<string>({ ask, touchedBy: () => false })
  const first = resource.subscribe('ses_a', () => {})
  await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
  await Promise.resolve()
  const second = resource.subscribe('ses_a', () => {})
  await vi.waitFor(() => expect(resource.get('ses_a')).toBe('answer'))
  // With an answer, or one on its way, nobody asks twice.
  const third = resource.subscribe('ses_a', () => {})
  expect(ask).toHaveBeenCalledTimes(2)
  for (const stop of [first, second, third]) stop()
  resource.resetForTests()
})

it('asks again where a conversation lives when that is learnt later', async () => {
  useEnvironments.setState({ environments: [{ engine: 'srv_1', state: 'ready' } as never] })
  const ask = vi.fn().mockRejectedValueOnce(new Error('no such session')).mockResolvedValue('answer')
  const resource = sessionResource<string>({ ask, touchedBy: () => false })
  const listener = vi.fn()
  const stop = resource.subscribe('ses_far', listener)
  await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
  rememberSessionEngine('ses_far', 'srv_1')
  await vi.waitFor(() => expect(resource.get('ses_far')).toBe('answer'))
  expect(listener).toHaveBeenCalled()
  stop()
  resource.resetForTests()
})
