import { useEffect } from 'react'

/** Someone asked to be taken to a question: a new one each time, and it says when it got there. */
export interface AskedQuestion {
  requestId: string
  onShown: () => void
}

/**
 * Taken to a card on purpose («Responder», a notice): it opens and takes the
 * focus, also from the composer. On the next frame, because the pane that was
 * just brought up puts the cursor in its composer first.
 */
export function useAskedFocus(asked: AskedQuestion | null | undefined, target: () => HTMLElement | null, open?: () => void): void {
  useEffect(() => {
    if (!asked) return
    open?.()
    let tries = 0
    let frame = requestAnimationFrame(function go() {
      const card = target()
      // One that was minimized takes a moment to be drawn again.
      if (!card && ++tries < 30) {
        frame = requestAnimationFrame(go)
        return
      }
      card?.focus()
      asked.onShown()
    })
    return () => cancelAnimationFrame(frame)
  }, [asked])
}
