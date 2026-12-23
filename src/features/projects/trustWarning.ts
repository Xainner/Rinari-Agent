import { toast } from 'sonner'
import { translate } from '../../i18n'
import { commandMessage, engineApi, type TrustState } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import { useProjectOffersCheck } from '../connectors/connectorStore'
import { folderEngine } from './workRoot'

/**
 * Aviso de un proyecto sin confianza vigente, con la acción para confiar.
 *
 * «Nunca confiado» y «la identidad cambió desde que confiaste» son cosas
 * distintas: un remoto Git nuevo o un repositorio re-creado invalidan la
 * confianza a propósito, y decir «no confiado» a quien acaba de confiar
 * parecía un fallo. El botón es la decisión explícita del usuario, y vale para
 * la carpeta del entorno `engine`: la misma ruta puede ser otra carpeta aquí.
 */
export function warnUntrusted(root: string | null | undefined, state: TrustState | null | undefined, id: string, engine?: string | null): void {
  const lang = useUIStore.getState().lang
  const changed = state === 'revalidation-required'
  toast.warning(translate(lang, changed ? 'project.trustChanged' : 'project.untrustedWarning'), {
    id,
    description: changed ? translate(lang, 'project.trustChangedDetail') : undefined,
    action: root
      ? { label: translate(lang, changed ? 'project.trustAgain' : 'project.trust'), onClick: () => void trustFromWarning(root, folderEngine(root, engine)) }
      : undefined,
  })
}

/** Proyectos (y estado) ya avisados al abrir una conversación en esta ejecución. */
const warnedOnOpen = new Set<string>()

/**
 * El aviso al abrir una conversación sale una vez por proyecto y ejecución
 * (H-16): abrir otra conversación del mismo proyecto no lo repite. Si el
 * estado cambia (de «sin confiar» a «la identidad cambió»), sí se avisa.
 * Devuelve si avisó.
 */
export function warnUntrustedOnce(key: string, root: string | null | undefined, state: TrustState | null | undefined, id: string, engine?: string | null): boolean {
  const seen = `${key}\u0000${state ?? ''}`
  if (warnedOnOpen.has(seen)) return false
  warnedOnOpen.add(seen)
  warnUntrusted(root, state, id, engine)
  return true
}

/** Solo para pruebas. */
export function resetTrustWarningsForTest(): void {
  warnedOnOpen.clear()
}

async function trustFromWarning(root: string, engine: string | undefined): Promise<void> {
  try {
    await engineApi.projectTrust(root, engine)
    toast.success(translate(useUIStore.getState().lang, 'project.trusted'))
    useProjectOffersCheck.getState().check(root, engine)
  } catch (err) {
    toast.error(commandMessage(err))
  }
}

/**
 * Un turno cambió la identidad de una carpeta del proyecto (`project.trust.changed`, #38).
 *
 * Antes la app solo se enteraba al volver a abrir la conversación. Un
 * `git init` sin remotos conserva la confianza y solo se informa; cualquier
 * otro cambio pide volver a confiar en ese momento. `engine`: el entorno que lo dice.
 */
export function applyTrustChangedEvent(payload: Record<string, unknown> | undefined, engine?: string): void {
  const path = typeof payload?.path === 'string' ? payload.path : null
  const state = typeof payload?.state === 'string' ? (payload.state as TrustState) : null
  if (!path || !state) return
  const id = `project-trust-${typeof payload?.project_id === 'string' ? payload.project_id : path}`
  if (state === 'trusted') {
    if (payload?.reason === 'git-init') toast.info(translate(useUIStore.getState().lang, 'project.nowGitRepo'), { id })
    return
  }
  warnUntrusted(path, state, id, engine)
}
