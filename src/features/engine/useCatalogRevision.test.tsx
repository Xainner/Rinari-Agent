// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const host = installMockPlatform()
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as capabilities from './capabilities'
import { useCatalog } from './useCatalog'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('coming back to the window asks what changed since the list shown, and nothing is read again when nothing did', async () => {
  vi.spyOn(capabilities, 'capabilitiesOf').mockResolvedValue({ model_catalog_v1: true })
  const asked: unknown[] = []
  let providers = 0
  host.invoke.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
    if (name === 'provider_list') { providers += 1; return { providers: [] } }
    if (name !== 'model_list') return {}
    asked.push(args.known_revision)
    return args.known_revision === 4 ? { models: [], revision: 4, unchanged: true } : { models: [{ id: 'm', alias: 'a' }], revision: 4 }
  })
  const hook = renderHook(() => useCatalog())
  await act(() => hook.result.current.refreshCatalog(false))
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(asked).toEqual([undefined, 4])
  expect(providers).toBe(1)
  expect(hook.result.current.models).toHaveLength(1)
})
