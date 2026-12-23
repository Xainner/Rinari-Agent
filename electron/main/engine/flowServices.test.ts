import { expect, it, vi } from 'vitest'
import { EngineRoutes } from './EnginePool'
import { flowServices } from './flowServices'

it('the flow of a project is asked where the project lives', async () => {
  const asked: string[] = []
  const engines = { get: (id: string) => ({ request: vi.fn(async () => asked.push(id)) }) }
  const routes = new EngineRoutes()
  routes.learnResult('srv', { projects: [{ id: 'proj_far' }], sessions: [{ id: 'ses_far' }] })
  const flow = flowServices(engines as never, routes)
  await flow.get({ project_id: 'proj_far' })
  await flow.get({ session_id: 'ses_far' })
  await flow.get({ project_id: 'proj_here' })
  expect(asked).toEqual(['srv', 'srv', 'local'])
})
