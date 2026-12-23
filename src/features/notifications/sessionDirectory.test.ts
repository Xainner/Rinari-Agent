// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const platform = installMockPlatform()
import { beforeEach, expect, it } from 'vitest'
import { lookupSession, onDirectoryEvent, resetSessionDirectoryForTests } from './sessionDirectory'

const answer = (profile: string) => ({ session: { id: 'ses_1', rinari_profile_id: profile, state: 'idle' } })

beforeEach(() => {
  resetSessionDirectoryForTests()
  platform.invoke.mockReset()
})

it('a conversation that was not found is asked again', async () => {
  platform.invoke.mockRejectedValueOnce({ code: 'SESSION_NOT_FOUND', message: 'no such session' })
  expect(await lookupSession('ses_1')).toMatchObject({ exists: false })
  platform.invoke.mockResolvedValue(answer('work'))
  expect(await lookupSession('ses_1')).toMatchObject({ exists: true, profileId: 'work' })
})

it('one that was moved is asked again, also while an older answer is on its way', async () => {
  platform.invoke.mockResolvedValue(answer('old'))
  await lookupSession('ses_1')
  platform.invoke.mockResolvedValue(answer('new'))
  onDirectoryEvent('session.moved', { session_id: 'ses_1' })
  expect(await lookupSession('ses_1')).toMatchObject({ profileId: 'new' })

  let late: (value: unknown) => void = () => {}
  platform.invoke.mockImplementationOnce(() => new Promise((resolve) => { late = resolve }))
  onDirectoryEvent('project.moved', {})
  const asked = lookupSession('ses_1')
  onDirectoryEvent('session.moved', { session_id: 'ses_1' })
  late(answer('old'))
  await asked
  expect(await lookupSession('ses_1')).toMatchObject({ profileId: 'new' })
})

it('the same id in two environments is two conversations', async () => {
  platform.invoke.mockResolvedValueOnce(answer('here')).mockResolvedValueOnce(answer('there'))
  expect(await lookupSession('ses_1', 'local')).toMatchObject({ profileId: 'here' })
  expect(await lookupSession('ses_1', 'srv')).toMatchObject({ profileId: 'there' })
})
