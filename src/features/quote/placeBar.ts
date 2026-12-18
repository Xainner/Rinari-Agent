export interface BarRect { top: number; bottom: number; left: number; right: number }
export type BarSide = 'above' | 'below' | 'inside'

/** Space between the selection and the bar, and between the bar and the edges. */
export const BAR_GAP = 8
export const BAR_EDGE = 6

/**
 * Where the selection bar goes: above the first visible line of the
 * selection, or below the last one when there is no room above, so it never
 * covers the selected text. Only a selection taller than the visible area
 * leaves no room on either side; then it sits at the top edge (`inside`).
 * `null` when the selection is out of sight.
 */
export function placeBar(input: {
  /** The selection's line boxes, in viewport coordinates. */
  lines: BarRect[]
  /** The visible part of the transcript. */
  bounds: { top: number; bottom: number }
  size: { width: number; height: number }
  viewportWidth: number
}): { x: number; y: number; side: BarSide } | null {
  const { bounds, size, viewportWidth } = input
  const lines = input.lines.filter((line) => line.bottom > bounds.top && line.top < bounds.bottom)
  if (lines.length === 0) return null
  const first = lines.reduce((best, line) => (line.top < best.top ? line : best))
  const last = lines.reduce((best, line) => (line.bottom > best.bottom ? line : best))
  const top = Math.max(first.top, bounds.top)
  const bottom = Math.min(last.bottom, bounds.bottom)
  let y: number
  let side: BarSide
  let anchor: BarRect
  if (top - BAR_GAP - size.height >= bounds.top + BAR_EDGE) {
    y = top - BAR_GAP - size.height
    side = 'above'
    anchor = first
  } else if (bottom + BAR_GAP + size.height <= bounds.bottom - BAR_EDGE) {
    y = bottom + BAR_GAP
    side = 'below'
    anchor = last
  } else {
    y = bounds.top + BAR_EDGE
    side = 'inside'
    anchor = first
  }
  const center = (anchor.left + anchor.right) / 2
  const x = Math.min(Math.max(center - size.width / 2, BAR_EDGE), Math.max(BAR_EDGE, viewportWidth - size.width - BAR_EDGE))
  return { x: Math.round(x), y: Math.round(y), side }
}
