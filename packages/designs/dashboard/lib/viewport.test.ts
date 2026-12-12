import { describe, expect, test } from 'vitest'
import { dotGrid } from '../Dots.js'
import { clampScale, fitView, MAX_SCALE, MIN_SCALE, panBy, percent, wheelAsk, zoomAt } from './viewport.js'

const wheel = (deltaY: number, more: Partial<{ deltaX: number; deltaMode: number; ctrlKey: boolean; metaKey: boolean }> = {}) => ({ deltaX: 0, deltaY, deltaMode: 0, ctrlKey: false, metaKey: false, ...more })

describe('the canvas’s pan and zoom', () => {
  test('a zoom at the cursor keeps the canvas’s point under the cursor where it was', () => {
    const view = { x: 40, y: -20, scale: 0.5 }
    const zoomed = zoomAt(view, 300, 200, 2)
    expect(zoomed.scale).toBe(1)
    // The canvas's point under (300, 200) before: ((300 - 40) / 0.5, (200 + 20) / 0.5) = (520, 440).
    expect(520 * zoomed.scale + zoomed.x).toBeCloseTo(300)
    expect(440 * zoomed.scale + zoomed.y).toBeCloseTo(200)
  })

  test('the zoom stops at its bounds, and a pan moves the canvas by the screen’s pixels', () => {
    expect(zoomAt({ x: 0, y: 0, scale: 3 }, 0, 0, 10).scale).toBe(MAX_SCALE)
    expect(clampScale(0)).toBe(MIN_SCALE)
    expect(panBy({ x: 1, y: 2, scale: 1 }, 10, -5)).toEqual({ x: 11, y: -3, scale: 1 })
  })

  test('a fit shows every board in the middle, with room around, never bigger than its size', () => {
    const view = fitView({ x: 0, y: 0, w: 2680, h: 800 }, 1000, 600)
    expect(view.scale).toBeCloseTo((1000 - 96) / 2680)
    expect(view.x).toBeCloseTo(48)
    expect(view.y).toBeCloseTo((600 - 800 * view.scale) / 2)
    expect(fitView({ x: 100, y: 100, w: 200, h: 100 }, 1000, 600).scale).toBe(1)
    expect(fitView({ x: 100, y: 100, w: 200, h: 100 }, 1000, 600, 1, 0).x).toBe(300)
  })

  test('a pinch and a mouse’s wheel zoom; a trackpad’s two fingers pan', () => {
    expect('zoom' in wheelAsk(wheel(-10, { ctrlKey: true })) && (wheelAsk(wheel(-10, { ctrlKey: true })) as { zoom: number }).zoom).toBeGreaterThan(1)
    expect((wheelAsk(wheel(100)) as { zoom: number }).zoom).toBeLessThan(1)
    expect((wheelAsk(wheel(3, { deltaMode: 1 })) as { zoom: number }).zoom).toBeLessThan(1)
    expect(wheelAsk(wheel(12.5, { deltaX: 4 }))).toEqual({ pan: { dx: -4, dy: -12.5 } })
    expect(wheelAsk(wheel(30))).toEqual({ pan: { dx: -0, dy: -30 } })
  })

  test('the toolbar says the zoom in whole percents', () => {
    expect(percent(0.624)).toBe('62%')
  })
})

test("at 100% the dots are React Flow's, a 1px dot every 20; at 150% one of 1.5px every 30; at 200% the next level's, 1px every 20 again", () => {
  expect(dotGrid({ x: 0, y: 0, scale: 1 })).toEqual({ level: 20, gap: 20, between: 0, radius: 0.5, x: 0, y: 0 })
  expect(dotGrid({ x: 45, y: -20, scale: 1.5 })).toEqual({ level: 20, gap: 30, between: 0, radius: 0.75, x: 15, y: -20 })
  expect(dotGrid({ x: 45, y: 0, scale: 2 })).toEqual({ level: 10, gap: 20, between: 0, radius: 0.5, x: 5, y: 0 })
})

test('at every zoom the level drawn is 20 × 2^k pixels of the canvas, 20 to 40 apart on the screen, and moves with the pan', () => {
  for (let scale = 0.02; scale <= 4; scale *= 1.07) {
    const grid = dotGrid({ x: 1000, y: -1000, scale })
    expect(Number.isInteger(Math.log2(grid.level / 20))).toBe(true)
    expect(grid.gap).toBeCloseTo(grid.level * scale, 9)
    expect(grid.gap).toBeGreaterThanOrEqual(20 - 1e-9)
    expect(grid.gap).toBeLessThan(40)
    expect(grid.x).toBeCloseTo(1000 % grid.gap, 9)
  }
  // 23%, where a design sits fitted: the 160 level, 37px apart, the 80's dots most of the way in.
  const fitted = dotGrid({ x: 0, y: 0, scale: 0.23 })
  expect(fitted).toMatchObject({ level: 160 })
  expect(fitted.gap).toBeCloseTo(36.8)
  expect(fitted.between).toBeGreaterThan(0.5)
})

test("the next level's dots fade in from 30 pixels apart and are all in at 40, where it takes over: the dots never jump", () => {
  expect(dotGrid({ x: 0, y: 0, scale: 29 / 20 }).between).toBe(0)
  expect(dotGrid({ x: 0, y: 0, scale: 35 / 20 }).between).toBeCloseTo(0.5)
  // Just under 200%: the 20 level 40 apart with the 10's all in between is the 10 level 20 apart.
  const before = dotGrid({ x: 0, y: 0, scale: 1.99999 })
  const after = dotGrid({ x: 0, y: 0, scale: 2 })
  expect(before.between).toBeCloseTo(1, 3)
  expect(before.gap / 2).toBeCloseTo(after.gap, 3)
  expect(before.radius).toBeCloseTo(after.radius, 3)
  // And a dot's size goes smoothly with every zoom step, from 1px among dots 20 apart to 2px among dots 40 apart.
  let last = dotGrid({ x: 0, y: 0, scale: 0.02 }).radius
  for (let scale = 0.02; scale <= 4; scale *= 1.01) {
    const { radius } = dotGrid({ x: 0, y: 0, scale })
    expect(Math.abs(radius - last)).toBeLessThan(0.02)
    expect(radius).toBeGreaterThanOrEqual(0.5 - 1e-9)
    expect(radius).toBeLessThanOrEqual(1)
    last = radius
  }
})

test('a fit with a room of its own on each side centres the boards in what the room leaves', () => {
  // 1000 by 600, 68 above for the titles, 100 under for the toolbar: 432 high, from 68.
  const view = fitView({ x: 0, y: 0, w: 1000, h: 400 }, 1000, 600, 1, { top: 68, right: 48, bottom: 100, left: 48 })
  expect(view.scale).toBeCloseTo(0.904)
  const top = view.y
  const bottom = 600 - (400 * view.scale + view.y)
  expect(top - 68).toBeCloseTo(bottom - 100)
  expect(view.x - 48).toBeCloseTo(1000 - 48 - (1000 * view.scale + view.x))
})
