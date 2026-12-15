/**
 * Canales de la píldora de «Rinari está usando tu PC». Su propio registro de
 * emisor: solo la píldora puede pedir «Detener», y no puede usar nada más.
 */

import { ipcMain } from 'electron'

import { HANDS_CHANNEL } from '../../shared/hands'
import { guarded } from '../ipc/register'
import type { SenderRegistry } from '../ipc/validateSender'

export interface HandsPage {
  ready(): void
  stop(): void
}

export function registerHandsIpc(registry: SenderRegistry, page: HandsPage): () => void {
  const handlers: Array<[string, Parameters<typeof ipcMain.handle>[1]]> = [
    [HANDS_CHANNEL.ready, guarded(registry, () => page.ready())],
    [HANDS_CHANNEL.stop, guarded(registry, () => page.stop())],
  ]
  for (const [channel, handler] of handlers) ipcMain.handle(channel, handler)
  return () => {
    for (const [channel] of handlers) ipcMain.removeHandler(channel)
  }
}
