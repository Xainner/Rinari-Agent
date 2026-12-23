import { platform, type NotificationReply, type NotificationTarget, type SystemNotification } from '../platform'
import type { NotificationDeliverySupport, SystemPermission } from './notificationPolicy'
import { ownSoundsEnabled } from './notificationSounds'
import { APP_NAME } from '../lib/channel'
import { LOCAL_ENGINE, engineOfSession, rememberSessionEngine } from '../platform/environments'
import { environmentOf, useEnvironments } from '../stores/environments'
import { notificationPrefs, useNotificationPrefs } from '../stores/notificationPrefs'

/**
 * Adaptador de notificaciones del sistema.
 *
 * Lo que el host puede hacer de verdad se pregunta al host. Electron usa su
 * canal nativo; un permiso ausente se muestra como no disponible, nunca como
 * éxito simulado (documento 02 §7).
 *
 * El soporte se consulta una vez al arrancar y se guarda en un objeto que se
 * **muta en sitio**: los consumidores lo leen en el momento de decidir, así
 * que ven el valor real sin tener que volverse asíncronos.
 */
export const notificationSupport: NotificationDeliverySupport = {
  canSend: false,
  canActivateTarget: false,
}

/** Se llama una vez al arrancar la app. Idempotente. */
export async function refreshNotificationSupport(): Promise<NotificationDeliverySupport> {
  try {
    const support = await platform().notifications.support()
    notificationSupport.canSend = support.canSend
    notificationSupport.canActivateTarget = support.canActivateTarget
  } catch {
    // Sin host utilizable no hay canal nativo; el ajuste lo muestra ausente.
    notificationSupport.canSend = false
    notificationSupport.canActivateTarget = false
  }
  return notificationSupport
}

/**
 * Tells the host the owner's switch, now and whenever it changes: what the
 * host says by itself (Rinari stays in the tray) follows it like the rest.
 */
export function followNoticeSwitch(): () => void {
  const tell = (enabled: boolean) => void platform().notifications.setEnabled(enabled).catch(() => undefined)
  tell(notificationPrefs().system)
  return useNotificationPrefs.subscribe((state, before) => { if (state.system !== before.system) tell(state.system) })
}

export async function querySystemPermission(): Promise<SystemPermission> {
  const support = await refreshNotificationSupport()
  return support.canSend ? 'granted' : 'unsupported'
}

/**
 * Solo se llama cuando el usuario activa la opción; nunca al arrancar.
 *
 * Electron no expone una petición de permiso separada: el sistema la resuelve
 * al mostrar la primera notificación. Por eso aquí se consulta el soporte en
 * vez de simular una concesión.
 */
export async function requestSystemPermission(): Promise<SystemPermission> {
  return querySystemPermission()
}

export interface NativeNotification {
  title: string
  body: string
  /**
   * The one line it says with «Mostrar el contenido en la notificación» off:
   * who and what kind, never the text. Without it, there is nothing to hide.
   */
  discreet?: string
  /** It waits for the owner: it also follows «Avisar cuando Rinari te necesita». */
  needsYou?: boolean
  /** What its click opens. One about several things names none: the bell has them. */
  target?: NotificationTarget
  actions?: SystemNotification['actions']
  reply?: SystemNotification['reply']
}

/**
 * The one way out for what Rinari says through the system. The owner's
 * switches are read here, so they rule whoever sends it: with
 * «Notificaciones del sistema» off none goes out. The bell and the badges do
 * not pass through here and keep working.
 *
 * `true` solo si el sistema dijo que la mostró: pedida no es mostrada, y lo
 * que avisa tiene que quedar también en la app.
 */
export async function sendSystemNotification(notification: NativeNotification): Promise<boolean> {
  const target: NotificationTarget = notification.target ?? { kind: 'bell' }
  // Its click may come after Rinari closed: it says by itself where it lives.
  const engine = target.engine ?? engineOfSession(target.sessionId) ?? undefined
  const prefs = notificationPrefs()
  if (!notificationSupport.canSend || !prefs.system) return false
  if (notification.needsYou && !prefs.needsYou) return false
  const discreet = prefs.showContent ? undefined : notification.discreet
  // «Enviar» sends the text of the notice: hidden, it is opened to be read
  // first, as the host does with one it had to cut.
  const actions = notification.actions?.filter((action) => discreet === undefined || action.id !== 'send-reply')
  const payload: SystemNotification = {
    title: discreet === undefined ? notification.title : APP_NAME,
    body: discreet ?? notification.body,
    target: engine ? { ...target, engine } : target,
    ...(actions?.length ? { actions } : {}),
    ...(notification.reply ? { reply: notification.reply } : {}),
    // Con los tonos de Rinari activos, ellos son el único sonido del aviso.
    silent: ownSoundsEnabled(),
  }
  try {
    return await platform().notifications.send(payload)
  } catch {
    return false
  }
}

/** A connection still being made: a click that started Rinari may come before its server answers. */
const CONNECTING = new Set(['stopped', 'starting', 'handshaking', 'restarting'])
/** Past it, what is opened says by itself that its server does not answer. */
const CONNECTING_MS = 8_000

/** Where a notice says it lives is known from now on, and waited for while it connects. */
function onceReachable({ engine, sessionId }: NotificationTarget, run: () => void): void {
  if (sessionId && engine && engineOfSession(sessionId) === null) rememberSessionEngine(sessionId, engine)
  // A PC behind a server is only known once that server connected: unknown is not gone until then.
  const behindServer = !environmentOf(engine) && useEnvironments.getState().environments
    .some((item) => item.kind === 'remote' && !item.via && CONNECTING.has(item.state))
  const connecting = () => {
    const environment = environmentOf(engine)
    return environment ? CONNECTING.has(environment.state) : behindServer
  }
  if (!engine || engine === LOCAL_ENGINE || !connecting()) return run()
  const go = () => {
    clearTimeout(limit)
    stop()
    run()
  }
  const limit = setTimeout(go, CONNECTING_MS)
  const stop = useEnvironments.subscribe(() => { if (!connecting()) go() })
}

/**
 * It opens a place of the app by itself (`onNoticePlace`). Also one about a
 * conversation, with nothing else, when who sent it was the window before.
 */
function opensPlace(target: NotificationTarget): boolean {
  return Boolean(target.kind || (target.earlier && target.sessionId && !target.turnId && !target.requestId && !target.proposalId))
}

/** «Responder» desde la notificación del sistema (#64). */
export function onNotificationReplied(callback: (reply: NotificationReply) => void): Promise<() => void> {
  return platform().notifications.onReplied((reply) => onceReachable(reply.target, () => callback(reply)))
}

/**
 * Clic del usuario en una notificación. Resuelve el destino y nada más: no
 * envía, no reanuda, no aprueba (documento 02 §7). The ones that open a place
 * of the app are not told here: only whoever sent these knows what to do.
 */
export function onNotificationActivated(
  callback: (target: NotificationTarget) => void,
): Promise<() => void> {
  return platform().notifications.onActivated((target) => {
    if (!opensPlace(target)) onceReachable(target, () => callback(target))
  })
}

/** A click on a notice that opens a place of the app: a task, a connector, the replies that wait, the bell. */
export function onNoticePlace(callback: (target: NotificationTarget) => void): Promise<() => void> {
  return platform().notifications.onActivated((target) => {
    if (opensPlace(target)) onceReachable(target, () => callback(target))
  })
}
