/**
 * Canales de la píldora de «Rinari está usando tu PC». Su propio registro de
 * emisor: solo la píldora puede pedir «Detener», y no puede usar nada más.
 */

import { ipcMain, type IpcMainEvent } from 'electron'

import { HANDS_CHANNEL } from '../../shared/hands'
import { guarded } from '../ipc/register'
import type { SenderRegistry } from '../ipc/validateSender'

export interface HandsPage {
  ready(): void
  stop(): void
  passthrough(through: boolean): void
}

export function registerHandsIpc(registry: SenderRegistry, page: HandsPage): () => void {
  const handlers: Array<[string, Parameters<typeof ipcMain.handle>[1]]> = [
    [HANDS_CHANNEL.ready, guarded(registry, () => page.ready())],
    [HANDS_CHANNEL.stop, guarded(registry, () => page.stop())],
  ]
  for (const [channel, handler] of handlers) ipcMain.handle(channel, handler)
  // El paso del mouse manda mensajes seguidos: sin respuesta, con la misma comprobación del emisor.
  const onPassthrough = (event: IpcMainEvent, through: unknown) => {
    const allowed = registry.check({
      id: event.sender.id,
      isMainFrame: event.senderFrame?.parent === null,
      url: event.senderFrame?.url ?? '',
    }).allowed
    if (allowed) page.passthrough(through === true)
  }
  ipcMain.on(HANDS_CHANNEL.passthrough, onPassthrough)
  return () => {
    for (const [channel] of handlers) ipcMain.removeHandler(channel)
    ipcMain.removeListener(HANDS_CHANNEL.passthrough, onPassthrough)
  }
}
