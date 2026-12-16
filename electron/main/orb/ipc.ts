/**
 * Canales de la página del orbe. Tienen su propio registro de emisor: la
 * página del orbe no puede usar los del renderer principal (Engine, archivos,
 * ventanas), y el renderer principal no puede hacerse pasar por ella.
 */

import { ipcMain, type IpcMainEvent } from 'electron'

import { ORB_CHANNEL, assertOrbAction, assertOrbDrag } from '../../shared/orb'
import { guarded } from '../ipc/register'
import type { SenderRegistry } from '../ipc/validateSender'
import type { OrbController } from './orbWindow'

type OrbPage = Pick<OrbController, 'ready' | 'toggle' | 'collapse' | 'drag' | 'passthrough' | 'act' | 'menu'>

export function registerOrbIpc(registry: SenderRegistry, orb: OrbPage): () => void {
  const handlers: Array<[string, Parameters<typeof ipcMain.handle>[1]]> = [
    [ORB_CHANNEL.ready, guarded(registry, () => orb.ready())],
    [ORB_CHANNEL.toggle, guarded(registry, () => orb.toggle())],
    [ORB_CHANNEL.collapse, guarded(registry, () => orb.collapse())],
    [ORB_CHANNEL.menu, guarded(registry, () => orb.menu())],
    [ORB_CHANNEL.action, guarded(registry, (_event, action) => orb.act(assertOrbAction(action)))],
  ]
  for (const [channel, handler] of handlers) ipcMain.handle(channel, handler)

  // Arrastrar y el paso del mouse mandan muchos mensajes seguidos: van sin
  // respuesta, con la misma comprobación del emisor.
  const allowed = (event: IpcMainEvent) =>
    registry.check({
      id: event.sender.id,
      isMainFrame: event.senderFrame?.parent === null,
      url: event.senderFrame?.url ?? '',
    }).allowed
  const onDrag = (event: IpcMainEvent, kind: unknown) => {
    if (!allowed(event)) return
    try {
      orb.drag(assertOrbDrag(kind))
    } catch {
      // Un valor raro no mueve nada.
    }
  }
  const onPassthrough = (event: IpcMainEvent, through: unknown) => {
    if (allowed(event)) orb.passthrough(through === true)
  }
  ipcMain.on(ORB_CHANNEL.drag, onDrag)
  ipcMain.on(ORB_CHANNEL.passthrough, onPassthrough)

  return () => {
    for (const [channel] of handlers) ipcMain.removeHandler(channel)
    ipcMain.removeListener(ORB_CHANNEL.drag, onDrag)
    ipcMain.removeListener(ORB_CHANNEL.passthrough, onPassthrough)
  }
}
