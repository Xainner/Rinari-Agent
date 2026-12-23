import { platform } from '../../platform'
import { LOCAL_ENGINE } from '../../platform/environments'
import { environmentOf, useEnvironments } from '../../stores/environments'
import { useOptionalEngineData } from './EngineContext'

export type Capabilities = Record<string, boolean>

const NONE: Capabilities = {}

/** What a server says that it can do. `undefined`: it is this computer, or it has not said. */
function saidBy(engine: string | null | undefined): Capabilities | undefined {
  const capabilities = engine && engine !== LOCAL_ENGINE ? environmentOf(engine)?.capabilities : undefined
  return capabilities && Object.keys(capabilities).length > 0 ? capabilities : undefined
}

/**
 * What the Rinari of the environment `engine` can do; `here`, what this
 * computer's said. A server may have another version, and work while this one
 * is still starting. Until it has said, it is taken for one of the same
 * version. `null` (nobody knows where a conversation lives): this computer's.
 */
export function knownCapabilities(engine: string | null | undefined, here: Capabilities | undefined): Capabilities {
  return saidBy(engine) ?? here ?? NONE
}

export function useCapabilities(engine: string | null | undefined): Capabilities {
  const here = useOptionalEngineData()?.status?.capabilities
  return useEnvironments(() => knownCapabilities(engine, here))
}

/** The same, for who asks it once. */
export async function capabilitiesOf(engine: string | null | undefined): Promise<Capabilities> {
  return saidBy(engine) ?? knownCapabilities(engine, (await platform().engine.status()).capabilities)
}
