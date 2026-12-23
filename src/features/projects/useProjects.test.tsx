// @vitest-environment jsdom
// A folder is asked for where it is, and the same path of two servers is two folders.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const toast = vi.hoisted(() => ({ info: vi.fn(), warning: vi.fn(), success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { rememberSessionEngine, resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'
import { gitStatusFixture, projectFixture, sessionFixture } from '../board/testUtils'
import { useProjectOffersCheck } from '../connectors/connectorStore'
import { useProjects } from './useProjects'
import { folderKey } from './workRoot'

let bridge: TestBridge
let restore: () => void
beforeEach(() => {
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  for (const fn of Object.values(toast)) fn.mockReset()
})
afterEach(() => { cleanup(); restore(); resetEnvironmentsForTests() })

const asked = (name: string) => bridge.calls.filter((call) => call.name === name).map((call) => call.engine)
const mount = () => renderHook(() => useProjects({ engineReady: false }))

it('the same path of two servers keeps the branch of each one', async () => {
  bridge.mockCommand('project_status', ({ path }, engine) => gitStatusFixture(String(path), engine === 'srv_1' ? 'main' : 'dev'))
  const { result } = mount()
  // Both at once: neither waits for the other nor answers for it.
  await act(async () => { await Promise.all([result.current.loadStatus('/srv/app', false, 'srv_1'), result.current.loadStatus('/srv/app', false, 'srv_2')]) })
  expect(asked('project_status')).toEqual(['srv_1', 'srv_2'])
  const branch = (engine: string) => result.current.statusByRoot[folderKey('/srv/app', engine)]?.status.branch
  expect([branch('srv_1'), branch('srv_2')]).toEqual(['main', 'dev'])
  // An error of one is not an error of the other.
  bridge.mockCommand('project_status', () => { throw { code: 'NOT_FOUND', message: 'no such folder' } })
  await act(async () => { await result.current.loadStatus('/srv/app', true, 'srv_2') })
  expect(Object.keys(result.current.statusErrorByRoot)).toEqual([folderKey('/srv/app', 'srv_2')])
})

it('the page of a project asks and trusts where the project is, whatever is open in Normal', async () => {
  rememberSessionEngine('/srv/app', 'srv_1')
  const intel = { instructions: { trusted: true } }
  bridge.mockCommand('project_status', ({ path }) => gitStatusFixture(String(path)))
  bridge.mockCommand('project_intelligence', () => intel)
  bridge.mockCommand('project_trust', () => ({}))
  const { result } = mount()
  await act(async () => {
    await result.current.loadStatus('/srv/app')
    await result.current.loadIntelligence('/srv/app')
    await result.current.trustProject('/srv/app')
  })
  expect(new Set(bridge.calls.map((call) => call.engine))).toEqual(new Set(['srv_1']))
  expect(result.current.intelByRoot[folderKey('/srv/app')]).toEqual(intel)
  expect(result.current.statusByRoot[folderKey('/srv/app')]?.status.branch).toBe('main')
  // The servers it brings are asked for there too.
  expect(useProjectOffersCheck.getState()).toMatchObject({ root: '/srv/app', engine: 'srv_1' })
})

it('the page of a project of this computer is not sent to who listed the folder last', async () => {
  rememberSessionEngine('/srv/app', 'srv_1')
  bridge.mockCommand('project_intelligence', () => ({ instructions: { trusted: true } }))
  bridge.mockCommand('project_trust', () => ({}))
  const { result } = mount()
  await act(async () => {
    await result.current.loadIntelligence('/srv/app', 'local')
    await result.current.trustProject('/srv/app', 'local')
  })
  expect(new Set(bridge.calls.map((call) => call.engine))).toEqual(new Set(['local']))
  expect(result.current.intelByRoot[folderKey('/srv/app', 'local')]).toBeTruthy()
})

it('a folder given to the command of this computer is opened in this computer', async () => {
  setContextEngine('srv_1')
  bridge.mockCommand('project_add', () => ({ project: projectFixture('proj_a', 'Aqui'), created: false }))
  bridge.mockCommand('project_open', () => ({ project: projectFixture('proj_a', 'Aqui'), session: sessionFixture('ses_a', 'Aqui', 'proj_a'), created: false }))
  const { result } = mount()
  await act(async () => { await result.current.openProject('C:/app') })
  expect([asked('project_add'), asked('project_open')]).toEqual([['local'], ['local']])
})
