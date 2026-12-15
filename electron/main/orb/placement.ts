/**
 * Dónde va el orbe (idea-orbe.md §3): sin Electron, para probar las reglas.
 *
 * - Recuerda su sitio en cada monitor, pegado a la esquina más cercana: si el
 *   monitor cambia de resolución, sigue en la misma esquina.
 * - Al soltarlo cerca de un borde, se pega a él.
 * - La burbuja se abre hacia el centro de la pantalla y el orbe no se mueve.
 */

import type { OrbAnchor } from '../../shared/orb'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

/** La ventana del orbe plegado: un poco más que la esfera, para sus ondas. */
export const ORB_SIZE = 80
/** La burbuja abierta, sin contar la fila del orbe. */
export const BUBBLE_WIDTH = 360
export const BUBBLE_HEIGHT = 440
/** Con una acción en curso, la píldora sale al lado del orbe, hacia el centro. */
export const PILL_SPACE = 250
/** Soltado a menos de esto de un borde, se pega. */
export const SNAP_DISTANCE = 24
/** Separación del borde al pegarse y en el sitio por defecto. */
export const EDGE_MARGIN = 12

/** Un sitio guardado: distancia a la esquina más cercana del área de trabajo. */
export interface SavedSpot {
  right: boolean
  bottom: boolean
  dx: number
  dy: number
}

/** Identifica un monitor por su geometría, que sobrevive a un reinicio mejor que su id. */
export function displayKey(bounds: Rect): string {
  return `${bounds.x},${bounds.y},${bounds.width}x${bounds.height}`
}

/** Abajo a la derecha, sobre la bandeja del sistema. */
export function defaultSpot(work: Rect): Point {
  return {
    x: work.x + work.width - ORB_SIZE - EDGE_MARGIN,
    y: work.y + work.height - ORB_SIZE - EDGE_MARGIN * 4,
  }
}

/** Dentro del área de trabajo, entero. */
export function clampSpot(spot: Point, work: Rect, size = ORB_SIZE): Point {
  return {
    x: Math.round(Math.min(Math.max(spot.x, work.x), work.x + work.width - size)),
    y: Math.round(Math.min(Math.max(spot.y, work.y), work.y + work.height - size)),
  }
}

/** Cerca de un borde, pegado a él; si no, donde quedó. */
export function snapSpot(spot: Point, work: Rect): Point {
  const inside = clampSpot(spot, work)
  const left = inside.x - work.x
  const right = work.x + work.width - (inside.x + ORB_SIZE)
  const top = inside.y - work.y
  const bottom = work.y + work.height - (inside.y + ORB_SIZE)
  let { x, y } = inside
  if (left <= SNAP_DISTANCE) x = work.x + EDGE_MARGIN
  else if (right <= SNAP_DISTANCE) x = work.x + work.width - ORB_SIZE - EDGE_MARGIN
  if (top <= SNAP_DISTANCE) y = work.y + EDGE_MARGIN
  else if (bottom <= SNAP_DISTANCE) y = work.y + work.height - ORB_SIZE - EDGE_MARGIN
  return { x, y }
}

export function toSaved(spot: Point, work: Rect): SavedSpot {
  const right = spot.x + ORB_SIZE / 2 > work.x + work.width / 2
  const bottom = spot.y + ORB_SIZE / 2 > work.y + work.height / 2
  return {
    right,
    bottom,
    dx: Math.max(0, Math.round(right ? work.x + work.width - (spot.x + ORB_SIZE) : spot.x - work.x)),
    dy: Math.max(0, Math.round(bottom ? work.y + work.height - (spot.y + ORB_SIZE) : spot.y - work.y)),
  }
}

export function fromSaved(saved: SavedSpot, work: Rect): Point {
  return clampSpot(
    {
      x: saved.right ? work.x + work.width - ORB_SIZE - saved.dx : work.x + saved.dx,
      y: saved.bottom ? work.y + work.height - ORB_SIZE - saved.dy : work.y + saved.dy,
    },
    work,
  )
}

/**
 * La ventana con la burbuja abierta. El orbe se queda en su sitio y la burbuja
 * crece hacia el centro de la pantalla: con el orbe abajo a la derecha, sale
 * hacia arriba y a la izquierda. `anchor` dice en qué esquina de la ventana
 * quedó el orbe, para que la página lo dibuje ahí.
 */
export function expandedBounds(spot: Point, work: Rect): { bounds: Rect; anchor: OrbAnchor } {
  const width = BUBBLE_WIDTH
  const height = BUBBLE_HEIGHT + ORB_SIZE
  const right = spot.x + ORB_SIZE / 2 > work.x + work.width / 2
  const bottom = spot.y + ORB_SIZE / 2 > work.y + work.height / 2
  const x = right ? spot.x + ORB_SIZE - width : spot.x
  const y = bottom ? spot.y + ORB_SIZE - height : spot.y
  const placed = clampRect({ x, y, width, height }, work)
  return {
    bounds: placed,
    anchor: `${bottom ? 'bottom' : 'top'}-${right ? 'right' : 'left'}` as OrbAnchor,
  }
}

/** El orbe plegado; con píldora, la ventana se ensancha hacia el centro de la pantalla. */
export function collapsedBounds(spot: Point, work: Rect, pill: boolean): { bounds: Rect; anchor: OrbAnchor } {
  const right = spot.x + ORB_SIZE / 2 > work.x + work.width / 2
  const bottom = spot.y + ORB_SIZE / 2 > work.y + work.height / 2
  const width = ORB_SIZE + (pill ? PILL_SPACE : 0)
  return {
    bounds: { x: right ? spot.x + ORB_SIZE - width : spot.x, y: spot.y, width, height: ORB_SIZE },
    anchor: `${bottom ? 'bottom' : 'top'}-${right ? 'right' : 'left'}` as OrbAnchor,
  }
}

function clampRect(rect: Rect, work: Rect): Rect {
  const width = Math.min(rect.width, work.width)
  const height = Math.min(rect.height, work.height)
  return {
    x: Math.round(Math.min(Math.max(rect.x, work.x), work.x + work.width - width)),
    y: Math.round(Math.min(Math.max(rect.y, work.y), work.y + work.height - height)),
    width,
    height,
  }
}

/** ¿Se cruzan? Para saber si la pantalla completa está en el monitor del orbe. */
export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}
