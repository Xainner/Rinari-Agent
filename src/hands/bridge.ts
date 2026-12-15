/**
 * El puente de las ventanas de las manos (`window.rinariHands`, de
 * `electron/preload/hands.ts`). Otro renderer: sin `platform()` ni Engine.
 */

import type { HandsView } from '../../electron/shared/hands'

export interface HandsBridge {
  onView(callback: (view: HandsView) => void): () => void
  ready(): Promise<void>
  stop(): Promise<void>
}

declare global {
  interface Window {
    rinariHands?: HandsBridge
  }
}

export function handsBridge(): HandsBridge | null {
  return typeof window !== 'undefined' ? window.rinariHands ?? null : null
}
