import { useEffect, useRef, type ReactNode } from 'react'
import { useWindowAttention } from '../../hooks/useWindowAttention'
import { isResultBodyVisible, RESULT_READ_DWELL_MS } from '../board/useResultVisibility'

/**
 * A row of a task's history. It says it was shown (`onShown`) once it has been
 * on screen for a moment with the window in front, as a result of a chat is
 * read: what was only loaded, or is below the fold, was not looked at.
 */
export default function RunRow({ unseen, onShown, className, children }: {
  unseen: boolean
  onShown: () => void
  className: string
  children: ReactNode
}) {
  const ref = useRef<HTMLLIElement>(null)
  const { attended } = useWindowAttention()
  const shown = useRef(onShown)
  shown.current = onShown

  useEffect(() => {
    const element = ref.current
    if (!unseen || !attended || !element || typeof IntersectionObserver === 'undefined') return
    let timer: number | undefined
    const clear = () => {
      window.clearTimeout(timer)
      timer = undefined
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry || !isResultBodyVisible(entry)) return clear()
      timer ??= window.setTimeout(() => {
        if (!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) shown.current()
      }, RESULT_READ_DWELL_MS)
    }, { threshold: [0, 0.25, 0.5, 0.75, 1] })
    observer.observe(element)
    return () => {
      observer.disconnect()
      clear()
    }
  }, [unseen, attended])

  return <li ref={ref} className={className}>{children}</li>
}
