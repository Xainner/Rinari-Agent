/**
 * El puente de la página del orbe (`window.rinariOrb`, de `electron/preload/orb.ts`).
 *
 * Es otro renderer, no el principal: no tiene `platform()` ni habla con el
 * Engine. Recibe la vista que publica el renderer principal y devuelve lo que
 * el dueño hizo; main lo valida y se lo pasa al renderer principal.
 */

import type { OrbAction, OrbDrag, OrbLayout, OrbTranscript, OrbView } from '../../electron/shared/orb'

export interface OrbBridge {
  onView(callback: (view: OrbView) => void): () => void
  onLayout(callback: (layout: OrbLayout) => void): () => void
  onFocus(callback: () => void): () => void
  onTranscript(callback: (reply: OrbTranscript) => void): () => void
  ready(): Promise<void>
  toggle(): Promise<void>
  collapse(): Promise<void>
  /** Clic derecho sobre el orbe: main abre su menú («Ocultar por ahora», «Ajustes del orbe»). */
  menu(): Promise<void>
  drag(kind: OrbDrag): void
  /** Lo transparente deja pasar el mouse a lo que hay debajo; el orbe y la burbuja no. */
  passthrough(through: boolean): void
  act(action: OrbAction): Promise<void>
  pathFor(file: File): string | null
}

declare global {
  interface Window {
    rinariOrb?: OrbBridge
  }
}

export function orbBridge(): OrbBridge | null {
  return typeof window !== 'undefined' ? window.rinariOrb ?? null : null
}
