// Dónde va el orbe (idea-orbe.md §3): sitio por monitor, pegarse al borde y la burbuja hacia el centro.
import { describe, expect, it } from 'vitest'

import {
  BUBBLE_HEIGHT,
  BUBBLE_WIDTH,
  EDGE_MARGIN,
  ORB_SIZE,
  PILL_SPACE,
  SNAP_DISTANCE,
  clampSpot,
  collapsedBounds,
  defaultSpot,
  displayKey,
  expandedBounds,
  fromSaved,
  intersects,
  snapSpot,
  toSaved,
} from './placement'

const WORK = { x: 0, y: 0, width: 1920, height: 1040 }
const SECOND = { x: 1920, y: 0, width: 2560, height: 1400 }

describe('placement', () => {
  it('starts above the system tray, bottom right', () => {
    const spot = defaultSpot(WORK)
    expect(spot.x).toBe(1920 - ORB_SIZE - EDGE_MARGIN)
    expect(spot.y + ORB_SIZE).toBeLessThan(WORK.height)
  })

  it('never leaves the work area', () => {
    expect(clampSpot({ x: -50, y: 5000 }, WORK)).toEqual({ x: 0, y: 1040 - ORB_SIZE })
  })

  it('sticks to an edge when dropped near it, and stays where it fell otherwise', () => {
    expect(snapSpot({ x: SNAP_DISTANCE - 2, y: 400 }, WORK)).toEqual({ x: EDGE_MARGIN, y: 400 })
    expect(snapSpot({ x: 1920 - ORB_SIZE - 5, y: 3 }, WORK)).toEqual({ x: 1920 - ORB_SIZE - EDGE_MARGIN, y: EDGE_MARGIN })
    expect(snapSpot({ x: 900, y: 500 }, WORK)).toEqual({ x: 900, y: 500 })
  })

  it('remembers the nearest corner, so a new resolution keeps it there', () => {
    const spot = { x: 1920 - ORB_SIZE - 12, y: 1040 - ORB_SIZE - 48 }
    const saved = toSaved(spot, WORK)
    expect(saved).toEqual({ right: true, bottom: true, dx: 12, dy: 48 })
    expect(fromSaved(saved, { x: 0, y: 0, width: 1280, height: 680 })).toEqual({ x: 1280 - ORB_SIZE - 12, y: 680 - ORB_SIZE - 48 })
    const left = toSaved({ x: 30, y: 100 }, WORK)
    expect(left).toEqual({ right: false, bottom: false, dx: 30, dy: 100 })
    expect(fromSaved(left, SECOND)).toEqual({ x: 1950, y: 100 })
  })

  it('opens the bubble toward the centre of the screen and keeps the orb in place', () => {
    const corner = { x: 1920 - ORB_SIZE - 12, y: 1040 - ORB_SIZE - 12 }
    const open = expandedBounds(corner, WORK)
    expect(open.anchor).toBe('bottom-right')
    expect(open.bounds.width).toBe(BUBBLE_WIDTH)
    expect(open.bounds.height).toBe(BUBBLE_HEIGHT + ORB_SIZE)
    // La esquina del orbe dentro de la ventana es su sitio de siempre.
    expect(open.bounds.x + open.bounds.width).toBe(corner.x + ORB_SIZE)
    expect(open.bounds.y + open.bounds.height).toBe(corner.y + ORB_SIZE)
    const top = expandedBounds({ x: 40, y: 20 }, WORK)
    expect(top.anchor).toBe('top-left')
    expect(top.bounds).toMatchObject({ x: 40, y: 20 })
  })

  it('widens the folded window toward the centre only while there is a pill', () => {
    const corner = { x: 1800, y: 900 }
    expect(collapsedBounds(corner, WORK, false).bounds).toEqual({ x: 1800, y: 900, width: ORB_SIZE, height: ORB_SIZE })
    const withPill = collapsedBounds(corner, WORK, true).bounds
    expect(withPill.width).toBe(ORB_SIZE + PILL_SPACE)
    expect(withPill.x + withPill.width).toBe(corner.x + ORB_SIZE)
    expect(collapsedBounds({ x: 20, y: 20 }, WORK, true).bounds.x).toBe(20)
  })

  it('tells monitors apart and whether a full screen covers the orb', () => {
    expect(displayKey(SECOND)).toBe('1920,0,2560x1400')
    expect(intersects(SECOND, { x: 2000, y: 100, width: ORB_SIZE, height: ORB_SIZE })).toBe(true)
    expect(intersects(WORK, { x: 2000, y: 100, width: ORB_SIZE, height: ORB_SIZE })).toBe(false)
  })
})
