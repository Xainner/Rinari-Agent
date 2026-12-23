import type { HostServices } from '../ipc/register'
import { LOCAL_ENGINE, type EnginePool, type EngineRoutes } from './EnginePool'

/**
 * Flujos (`project_flow_v1`).
 *
 * El renderer manda un alcance; main lo traduce al método del Engine. No hay
 * forma de nombrar el método desde el otro lado: si la hubiera, `command()`
 * volvería a ser un `invoke` con otro nombre.
 */
export function flowServices(engines: Pick<EnginePool, 'get'>, routes: Pick<EngineRoutes, 'ownerOf'>): HostServices['flow'] {
  return {
    // A project of a server is only known there: the scope says which by its conversation or its project.
    get: (scope) =>
      engines.get(routes.ownerOf(scope) ?? LOCAL_ENGINE).request('flow.get', {
        project_id: scope.project_id ?? null,
        session_id: scope.session_id ?? null,
        ...(scope.before ? { before: scope.before } : {}),
      }),
  }
}
