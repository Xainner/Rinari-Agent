/**
 * Preload de la página del orbe (idea-orbe.md §3).
 *
 * Mucho más estrecho que el del renderer principal: la página del orbe no
 * habla con el Engine ni con el sistema de archivos. Recibe la vista que
 * publica el renderer principal y devuelve lo que el dueño hizo. Las mismas
 * reglas que el otro preload: nada de `ipcRenderer` expuesto, las bajas son
 * idempotentes y al callback solo le llega la carga.
 *
 * Se empaqueta a CommonJS: con `sandbox: true` el preload no admite ESM.
 */

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'

import type { BridgeResult } from '../shared/contracts'
import {
  ORB_CHANNEL,
  ORB_PUSH,
  type OrbAction,
  type OrbDrag,
  type OrbLayout,
  type OrbTranscript,
  type OrbView,
} from '../shared/orb'

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as BridgeResult<T>
  if (!result || typeof result !== 'object' || !('ok' in result)) throw new Error(`malformed reply from ${channel}`)
  if (result.ok) return result.value
  throw new Error(result.error.message)
}

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: unknown) => callback(payload as T)
  ipcRenderer.on(channel, listener)
  let removed = false
  return () => {
    if (removed) return
    removed = true
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  onView: (callback: (view: OrbView) => void) => subscribe<OrbView>(ORB_PUSH.view, callback),
  onLayout: (callback: (layout: OrbLayout) => void) => subscribe<OrbLayout>(ORB_PUSH.layout, callback),
  onFocus: (callback: () => void) => subscribe<null>(ORB_PUSH.focus, () => callback()),
  onTranscript: (callback: (reply: OrbTranscript) => void) => subscribe<OrbTranscript>(ORB_PUSH.transcript, callback),
  /** La página montó: main le manda la vista y la muestra. */
  ready: () => call<void>(ORB_CHANNEL.ready),
  toggle: () => call<void>(ORB_CHANNEL.toggle),
  collapse: () => call<void>(ORB_CHANNEL.collapse),
  /** Clic derecho sobre el orbe: main abre su menú. */
  menu: () => call<void>(ORB_CHANNEL.menu),
  drag: (kind: OrbDrag) => ipcRenderer.send(ORB_CHANNEL.drag, kind),
  passthrough: (through: boolean) => ipcRenderer.send(ORB_CHANNEL.passthrough, through === true),
  act: (action: OrbAction) => call<void>(ORB_CHANNEL.action, action),
  /** Ruta real de un archivo arrastrado; `null` si no tiene (una imagen pegada). */
  pathFor: (file: File): string | null => {
    try {
      return webUtils.getPathForFile(file) || null
    } catch {
      return null
    }
  },
}

export type OrbBridgeApi = typeof api

contextBridge.exposeInMainWorld('rinariOrb', api)
