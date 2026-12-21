import { platform } from '../../platform'
import { LOCAL_ENGINE } from '../../platform/environments'
import type { PresenceReply } from '../../services/engine'
import { useEnvironments } from '../../stores/environments'
import { usePresenceStore } from '../../stores/presence'

/** Dónde se ve si una respuesta salió: la página de su conversación. */
export interface ReplyPage {
  url: string
  targetId: string | null
}

const isPage = (value: unknown): value is string => typeof value === 'string' && /^https?:\/\//i.test(value)

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * La página a la que iba la respuesta, si este equipo la tiene en el navegador
 * de Rinari (`presence_reply_check_v1`). `null` cuando no hay nada que abrir
 * aquí: iba por un conector, o la página vive en otro equipo, donde está su
 * sesión iniciada.
 */
export function replyPage(reply: PresenceReply, engine: string, localEnvironment: string | null): ReplyPage | null {
  const place = reply.destination
  if (!place) return null
  const elsewhere = typeof place.environment === 'string' && place.environment ? place.environment !== localEnvironment : engine !== LOCAL_ENGINE
  if (elsewhere) return null
  const url = [place.url, place.origin].find(isPage)
  return url ? { url, targetId: typeof place.target_id === 'string' && place.target_id ? place.target_id : null } : null
}

/** El id de este equipo, como lo conoce el Engine donde vive Presencia. */
export const thisEnvironment = () =>
  useEnvironments.getState().environments.find((item) => item.engine === LOCAL_ENGINE)?.environmentId ?? null

/**
 * «Comprobar envío»: su navegador en esa pestaña; si ya no está, en otra del
 * mismo sitio, y si no hay ninguna, en una nueva. No navega sobre una pestaña
 * abierta: ahí puede haber otra bandeja.
 */
export async function openReplyPage(page: ReplyPage): Promise<void> {
  const sessionId = usePresenceStore.getState().sessionId
  if (!sessionId) return
  window.dispatchEvent(new CustomEvent('rinari-action', { detail: 'presence-browser' }))
  const { browser } = platform()
  const tabs = (await browser.context(sessionId))?.targets ?? []
  const site = originOf(page.url)
  const tab = tabs.find((item) => item.target_id === page.targetId) ?? tabs.find((item) => site !== null && originOf(item.url) === site)
  if (tab) await browser.selectTarget(sessionId, tab.target_id)
  else if (tabs.length > 0) await browser.newTab(sessionId, page.url)
  else await browser.navigate(sessionId, page.url)
}
