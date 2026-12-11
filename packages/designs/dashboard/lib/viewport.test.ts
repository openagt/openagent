import { describe, expect, test } from 'vitest'
import { dotPattern } from '../Dots.js'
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

test("the dots are React Flow's between 50% and 200%: a 1px dot every 16 of the canvas, both times the zoom, moved by the pan", () => {
  expect(dotPattern({ x: 0, y: 0, scale: 1 })).toEqual({ gap: 16, radius: 0.5, x: 0, y: 0 })
  expect(dotPattern({ x: 45, y: -30, scale: 2 })).toEqual({ gap: 32, radius: 1, x: 13, y: -30 })
  expect(dotPattern({ x: 21, y: 3, scale: 0.5 })).toEqual({ gap: 8, radius: 0.25, x: 5, y: 3 })
  const at94 = dotPattern({ x: 0, y: 0, scale: 0.94 })
  expect(at94.gap).toBeCloseTo(15.04)
  expect(at94.radius).toBeCloseTo(0.47)
})

test('past 50% and 200% the dots keep the look they have there, and still move with the pan', () => {
  expect(dotPattern({ x: 21, y: -3, scale: 0.2 })).toEqual({ gap: 8, radius: 0.25, x: 5, y: -3 })
  expect(dotPattern({ x: 0, y: 0, scale: 0.02 })).toMatchObject({ gap: 8, radius: 0.25 })
  expect(dotPattern({ x: 70, y: 0, scale: 4 })).toEqual({ gap: 32, radius: 1, x: 6, y: 0 })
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
