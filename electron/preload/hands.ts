/**
 * Preload de las ventanas de «Rinari está usando tu PC» (idea-orbe.md §4.5).
 *
 * Lo más estrecho posible: reciben la vista que publica el renderer principal
 * y la píldora puede pedir «Detener». Nada de Engine, archivos ni ventanas.
 *
 * Se empaqueta a CommonJS: con `sandbox: true` el preload no admite ESM.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

import type { BridgeResult } from '../shared/contracts'
import { HANDS_CHANNEL, HANDS_PUSH, type HandsView } from '../shared/hands'

async function call(channel: string): Promise<void> {
  const result = (await ipcRenderer.invoke(channel)) as BridgeResult<void>
  if (!result || typeof result !== 'object' || !('ok' in result)) throw new Error(`malformed reply from ${channel}`)
  if (!result.ok) throw new Error(result.error.message)
}

const api = {
  onView: (callback: (view: HandsView) => void) => {
    const listener = (_event: IpcRendererEvent, payload: unknown) => callback(payload as HandsView)
    ipcRenderer.on(HANDS_PUSH.view, listener)
    let removed = false
    return () => {
      if (removed) return
      removed = true
      ipcRenderer.removeListener(HANDS_PUSH.view, listener)
    }
  },
  ready: () => call(HANDS_CHANNEL.ready),
  stop: () => call(HANDS_CHANNEL.stop),
  passthrough: (through: boolean) => ipcRenderer.send(HANDS_CHANNEL.passthrough, through === true),
}

export type HandsBridgeApi = typeof api

contextBridge.exposeInMainWorld('rinariHands', api)
