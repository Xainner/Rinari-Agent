// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../services/desktop', () => ({
  desktopApi: { questions: vi.fn(async () => ({ questions: [] })), readFile: vi.fn(), answer: vi.fn() },
}))

import { BoardHarness, engineFixture, gitStatusFixture, sessionFixture } from '../board/testUtils'
import { resetPendingQuestionsForTests } from '../questions/usePendingQuestions'
import SingleSessionView from './SingleSessionView'

beforeEach(() => {
  window.localStorage.clear()
  resetPendingQuestionsForTests()
})
afterEach(cleanup)

it('una conversación hija con su copia del proyecto habla de los cambios de esa copia, no de los del proyecto', () => {
  const root = '/repo/proj_a'
  const copy = `${root}/.rinari-worktrees/rinari/idea`
  const view = (inProject: number, inCopy: number) => {
    const engine = engineFixture({
      sessions: [sessionFixture('ses_c', 'Idea', 'proj_a', { current_cwd: copy, work_root: copy })],
      activeSession: 'ses_c',
      projectStatusByRoot: { [root]: gitStatusFixture(root, 'main', inProject), [copy]: gitStatusFixture(copy, 'rinari/idea', inCopy) },
    })
    return <BoardHarness engine={engine}><SingleSessionView onOpenProviders={() => {}} /></BoardHarness>
  }
  const { rerender } = render(view(3, 0))
  expect(screen.queryByText('Revisar cambios')).toBeNull()
  rerender(view(0, 3))
  expect(screen.getByText('Revisar cambios')).toBeTruthy()
})
