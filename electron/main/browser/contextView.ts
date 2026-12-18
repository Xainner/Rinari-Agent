/**
 * Lo que el panel pregunta por el navegador nativo de una conversación
 * (`browser.context.get`, al Engine de este equipo).
 *
 * El navegador nativo es de este equipo y solo sirve a sus conversaciones.
 * Por una que su Engine no tiene —la de un servidor (plan «Entornos»), una que
 * ya no existe— la respuesta honesta es «aquí no hay navegador para ella», no
 * su «Session not found»: es una consulta sin efectos, y ese error salía
 * encima del panel de la conversación de Presencia en un servidor (RC-17).
 */
import type { BrowserContextView, BrowserTargetView } from '../../shared/contracts'

/** Sin navegador nativo en este equipo para esa conversación. */
export function noNativeBrowser(sessionId: string): BrowserContextView {
  return {
    session_id: sessionId,
    supported: false,
    host_registered: false,
    context_state: 'absent',
    available: false,
    backend: null,
    targets: [],
    active_target_id: null,
  }
}

/**
 * El navegador que este equipo guarda para una conversación de otro entorno
 * (las bandejas de Presencia cuando vive en un servidor, plan 0.4.6 §11.2).
 * Lo describe el host, no un Engine: está listo en cuanto existe, y manda el
 * usuario porque aquí no hay agente que lo use.
 */
export function hostContextView(
  sessionId: string,
  targets: BrowserTargetView[],
  activeTargetId: string | null,
): BrowserContextView {
  return {
    session_id: sessionId,
    supported: true,
    host_registered: true,
    context_state: 'ready',
    available: true,
    backend: 'electron-native',
    control: 'user',
    control_state: 'user',
    control_revision: 0,
    active_target_id: activeTargetId,
    targets,
  }
}

function codeOf(error: unknown): unknown {
  return error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
}

/** `ask` es la consulta al Engine de aquí; una conversación que no tiene no es un error. */
export async function nativeContextView(sessionId: string, ask: () => Promise<unknown>): Promise<unknown> {
  try {
    return await ask()
  } catch (error) {
    if (codeOf(error) === 'NOT_FOUND') return noNativeBrowser(sessionId)
    throw error
  }
}
