// @vitest-environment jsdom
// What a notice names opens in its own environment; what is gone is said, on
// the place closest to it.
import { installMockPlatform } from '../../test/mockPlatform'
const platform = installMockPlatform()
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn() } }))

import { toast } from 'sonner'
import { engineOfSession, resetEnvironmentsForTests, setContextEngine } from '../../platform/environments'
import { engineApi, type SessionSummary } from '../../services/engine'
import { useAgencyStore } from '../../stores/agency'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'
import { pendingReveal, settleReveal } from '../board/boardCommands'
import { useProfileStore } from '../profiles/profileStore'
import { AGENCY_REVIEW_RULES_EVENT } from '../schedules/ScheduleNotifier'
import { openTarget } from './openTarget'
import { resetSessionDirectoryForTests } from './sessionDirectory'

const environment = (engine: string) => ({ engine, name: engine, machineName: null, kind: engine === 'local' ? 'local' : 'remote', state: 'ready', environmentId: null, capabilities: {} }) as EnvironmentView
const row = (id: string, profile: string) => ({ id, rinari_profile_id: profile, state: 'idle' }) as unknown as SessionSummary
const select = vi.fn()
const choose = vi.fn()
const use = vi.fn((engine: string) => setContextEngine(engine))
const activate = vi.fn(async () => undefined)
const open = async (target: Parameters<typeof openTarget>[0]) => {
  openTarget(target, { active: 'ses_open', listed: { ses_here: row('ses_here', 'work') }, select, choose, use })
  await new Promise((resolve) => setTimeout(resolve, 0))
}
const told = () => vi.mocked(toast.info).mock.calls.map(([text]) => text)
const at = () => {
  const { view, settingsSection, scheduleFocus, connectorFocus } = useUIStore.getState()
  return { view, section: view === 'settings' ? settingsSection : null, scheduleFocus, connectorFocus, engine: useEnvironments.getState().settingsEngine }
}

beforeEach(() => {
  useEnvironments.setState({ environments: [environment('local'), environment('srv')] })
  useProfileStore.setState({ activeId: 'home', activate: activate as never })
  useUIStore.setState({ lang: 'es', scheduleFocus: null, connectorFocus: null })
  useUIStore.getState().goChat()
  platform.invoke.mockReset()
})
afterEach(() => {
  resetEnvironmentsForTests()
  resetSessionDirectoryForTests()
  useEnvironments.setState({ environments: [environment('local')] })
  useAgencyStore.setState({ space: 'rinari', agentSessions: {}, postSessions: {} } as never)
  vi.clearAllMocks()
})

it('a conversation opens in its environment and its profile, listed or not', async () => {
  await open({ kind: 'session', sessionId: 'ses_here' })
  expect(activate).toHaveBeenLastCalledWith('work', 'local')
  expect(choose).toHaveBeenLastCalledWith('ses_here')

  // A run of a task that no list has: it is asked where it lives, not taken for the default profile.
  platform.invoke.mockResolvedValue({ session: row('ses_run', 'studio') })
  await open({ kind: 'session', sessionId: 'ses_run', engine: 'srv' })
  expect(engineOfSession('ses_run')).toBe('srv')
  expect(activate).toHaveBeenLastCalledWith('studio', 'srv')
  expect(choose).toHaveBeenLastCalledWith('ses_run')
  expect(told()).toEqual([])
})

it('the notice of a request goes to that request', async () => {
  await open({ kind: 'session', sessionId: 'ses_here', turnId: 't1', requestId: 'apr_1' })
  expect(pendingReveal('ses_here')).toEqual({ sessionId: 'ses_here', turnId: 't1', requestId: 'apr_1' })
  settleReveal('ses_here')
})

it('a conversation that is gone says so where the others are, and opens nothing', async () => {
  platform.invoke.mockRejectedValue({ code: 'SESSION_NOT_FOUND', message: 'no such session' })
  useUIStore.getState().goSettings('providers')
  await open({ kind: 'session', sessionId: 'ses_gone', engine: 'srv' })
  expect(told()).toEqual(['Ya no existe: puede que se haya borrado o cerrado.'])
  expect(at().view).toBe('chat')
  expect(choose).not.toHaveBeenCalled()
  expect(activate).not.toHaveBeenCalled()
})

it('without an answer nobody knows whether it is gone: it is opened, and the profile stays', async () => {
  platform.invoke.mockRejectedValue({ code: 'ENGINE_DOWN', message: 'engine is not running' })
  await open({ kind: 'session', sessionId: 'ses_far', engine: 'srv' })
  expect(choose).toHaveBeenCalledWith('ses_far')
  expect(activate).not.toHaveBeenCalled()
  expect(told()).toEqual([])
})

it('one of the Agency opens inside it', async () => {
  useAgencyStore.setState({ agentSessions: { ses_here: 'agent_1' } } as never)
  await open({ kind: 'session', sessionId: 'ses_here' })
  expect(select).toHaveBeenCalledWith('ses_here')
  expect(choose).not.toHaveBeenCalled()
  expect(useAgencyStore.getState().space).toBe('agency')
})

it('a task and a connector open on their screens, in the environment they are in', async () => {
  await open({ kind: 'schedules', taskId: 'sch_1', engine: 'srv' })
  expect(at()).toEqual({ view: 'schedules', section: null, scheduleFocus: 'sch_1', connectorFocus: null, engine: 'srv' })
  await open({ kind: 'connector', name: 'gmail', engine: 'local' })
  expect(at()).toMatchObject({ view: 'settings', section: 'mcp', connectorFocus: 'gmail', engine: 'local' })
  // A row from before the notices said where: the one in use.
  await open({ kind: 'schedules' })
  expect(at()).toMatchObject({ view: 'schedules', scheduleFocus: null, engine: null })
  expect(told()).toEqual([])
})

it('of a server no longer paired it says that, on the closest place there is', async () => {
  const gone = 'Este equipo ya no está emparejado con el servidor. Vuelve a emparejarlo en Ajustes → Servidor.'
  await open({ kind: 'schedules', taskId: 'sch_1', engine: 'old' })
  expect(at()).toMatchObject({ view: 'schedules', scheduleFocus: null, engine: null })
  await open({ kind: 'connector', name: 'gmail', engine: 'old' })
  expect(at()).toMatchObject({ view: 'settings', section: 'mcp', connectorFocus: null, engine: null })
  await open({ kind: 'session', sessionId: 'ses_old', engine: 'old' })
  expect(at().view).toBe('chat')
  expect(choose).not.toHaveBeenCalled()
  expect(told()).toEqual([gone, gone, gone])
})

it('a PC behind a server that is not connected is not called unpaired', async () => {
  useEnvironments.setState({ environments: [environment('local'), { ...environment('srv'), state: 'failed' } as EnvironmentView] })
  await open({ kind: 'session', sessionId: 'ses_pc', engine: 'pc_1' })
  expect(told()).toEqual(['No se puede abrir todavía: el servidor no está conectado. Vuelve a intentarlo cuando se conecte.'])
  expect(choose).not.toHaveBeenCalled()
})

it('an office opens in the environment of its team, and Rinari knows which conversation was open', async () => {
  await open({ kind: 'agency-office', teamId: 'team_1', engine: 'srv' })
  expect(use).toHaveBeenLastCalledWith('srv')
  expect(useAgencyStore.getState()).toMatchObject({ space: 'agency', page: { kind: 'office', teamId: 'team_1' }, returnTo: 'ses_open' })

  // Already in use, or an old notice that says none: what is open stays.
  use.mockClear()
  await open({ kind: 'agency-office', teamId: 'team_2', engine: 'srv' })
  await open({ kind: 'agency-office', teamId: 'team_3' })
  expect(use).not.toHaveBeenCalled()
  expect(useAgencyStore.getState().page).toMatchObject({ kind: 'office', teamId: 'team_3' })
})

it('leaving the Agency gives the composer back the environment an office took', async () => {
  const chosen = () => useEnvironments.getState().draftEngine
  use.mockImplementation((engine: string) => {
    setContextEngine(engine)
    useEnvironments.getState().setDraftEngine(engine)
  })
  useEnvironments.getState().setDraftEngine(null)
  await open({ kind: 'agency-office', teamId: 'team_1', engine: 'srv' })
  // A second office, of this computer: what was there first is still the one to give back.
  await open({ kind: 'agency-office', teamId: 'team_2', engine: 'local' })
  useAgencyStore.getState().leave()
  expect(chosen()).toBeNull()

  // What the owner chose afterwards is theirs.
  await open({ kind: 'agency-office', teamId: 'team_1', engine: 'srv' })
  useEnvironments.getState().setDraftEngine('local')
  useAgencyStore.getState().leave()
  expect(chosen()).toBe('local')
  use.mockImplementation((engine: string) => setContextEngine(engine))
})

it('from a server\'s Settings its office opens on that server, not on the computer behind', async () => {
  useUIStore.getState().goSettings('providers', 'srv')
  setContextEngine('srv')
  await open({ kind: 'agency-office', teamId: 'team_1', engine: 'srv' })
  expect(use).toHaveBeenLastCalledWith('srv')
})

it('an answer that comes late does not take the screen from a later click', async () => {
  let answer: (value: unknown) => void = () => {}
  platform.invoke.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
  await open({ kind: 'session', sessionId: 'ses_slow', engine: 'srv' })
  await open({ kind: 'session', sessionId: 'ses_here' })
  answer({ session: row('ses_slow', 'studio') })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(choose.mock.calls).toEqual([['ses_here']])
  expect(activate.mock.calls.map((call: unknown[]) => call[0])).toEqual(['work'])

  // The same for an office that answers late.
  platform.invoke.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
  await open({ kind: 'agency-office', teamId: 'team_slow', engine: 'srv' })
  await open({ kind: 'providers' })
  answer({})
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(at().view).toBe('settings')
})

it('a team that is gone says so, and no empty office opens', async () => {
  platform.invoke.mockRejectedValue({ code: 'NOT_FOUND', message: 'unknown team' })
  await open({ kind: 'agency-office', teamId: 'team_gone', engine: 'srv' })
  expect(told()).toEqual(['Ya no existe: puede que se haya borrado o cerrado.'])
  expect(useAgencyStore.getState().space).toBe('rinari')
  expect(use).not.toHaveBeenCalled()
})

it('the rules of an agent are asked where it lives', async () => {
  const asked = vi.fn()
  const listener = (event: Event) => asked((event as CustomEvent).detail)
  window.addEventListener(AGENCY_REVIEW_RULES_EVENT, listener)
  await open({ kind: 'agency-rules', agentId: 'agent_1', engine: 'srv' })
  window.removeEventListener(AGENCY_REVIEW_RULES_EVENT, listener)
  expect(asked).toHaveBeenCalledWith({ agentId: 'agent_1', engine: 'srv' })
})

it('a team of a server that is no longer paired says so, and opens no other office', async () => {
  await open({ kind: 'agency-office', teamId: 'team_1', engine: 'gone' })
  expect(told()).toHaveLength(1)
  expect(useAgencyStore.getState().space).toBe('rinari')
  expect(at().view).toBe('chat')
  expect(use).not.toHaveBeenCalled()
})

it('opening a run from its system notice counts as seen; a conversation alone says nothing', async () => {
  const seen = vi.spyOn(engineApi, 'scheduleSeen').mockResolvedValue(undefined as never)
  await open({ kind: 'session', sessionId: 'ses_here' })
  expect(seen).not.toHaveBeenCalled()
  await open({ kind: 'session', sessionId: 'ses_here', engine: 'local', runId: 'r1' })
  expect(seen).toHaveBeenCalledWith('r1', 'local')
})
