import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {}, screen: {} }))

const { PILL_SIZE, pillBounds } = await import('./handsFrame')

describe('the hands pill sits at the top center of the work area', () => {
  it('centers it below the top edge', () => {
    expect(pillBounds({ x: 0, y: 0, width: 1920, height: 1040 })).toEqual({ x: 740, y: 14, width: PILL_SIZE.width, height: PILL_SIZE.height })
  })

  it('follows a screen to the left or above the main one and shrinks on a narrow one', () => {
    expect(pillBounds({ x: -1280, y: 40, width: 1280, height: 984 })).toMatchObject({ x: -1280 + 420, y: 54 })
    expect(pillBounds({ x: 0, y: 0, width: 300, height: 600 })).toMatchObject({ width: 272, x: 14 })
  })
})
