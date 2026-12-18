import { platform } from '../../platform'
import { livesHere } from '../../platform/environments'
import { useSessionDockStore } from '../../stores/sessionDock'

/**
 * Abre `url` en el navegador del panel de la conversación, o fuera
 * (`outside`) si no puede.
 *
 * El del panel es el navegador de este equipo: una conversación de otro
 * entorno (un servidor) no lo tiene. Antes se le abría el panel igual, con el
 * «Session not found» del Engine de aquí encima, y la página acababa fuera.
 */
export function openInConversationBrowser(sessionId: string | null | undefined, url: string, outside: () => unknown): void {
  if (!sessionId || !livesHere(sessionId)) {
    void outside()
    return
  }
  try {
    useSessionDockStore.getState().openView(sessionId, 'browser')
    void platform().browser.navigate(sessionId, url).catch(() => outside())
  } catch {
    // Un host sin navegador en el panel: el del sistema.
    void outside()
  }
}
