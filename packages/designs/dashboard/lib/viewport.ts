// The canvas's pan and zoom, as numbers: where the canvas's point (0, 0) is on the screen and how
// big it is drawn there. Written here, not taken from a library (infinite-viewer and moveable have
// had no release since 2023), and kept apart from React so it is tested alone.

/** How the canvas is seen: a point of the canvas at (cx, cy) is drawn at (cx · scale + x, cy · scale + y). */
export interface View {
  x: number
  y: number
  scale: number
}

/** A box on the canvas. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The farthest out and in the canvas zooms: 2% (a wall of boards) to 400%. */
export const MIN_SCALE = 0.02
export const MAX_SCALE = 4

/** How much one press of − or + zooms. */
export const ZOOM_STEP = 1.25

/** The room a fit leaves around the boards, in screen pixels. */
export const FIT_PADDING = 48

export const clampScale = (scale: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

/** The view zoomed by `factor`, the canvas's point under the screen's (sx, sy) staying under it: zoom at the cursor. */
export function zoomAt(view: View, sx: number, sy: number, factor: number): View {
  const scale = clampScale(view.scale * factor)
  const cx = (sx - view.x) / view.scale
  const cy = (sy - view.y) / view.scale
  return { x: sx - cx * scale, y: sy - cy * scale, scale }
}

/** The view moved by (dx, dy) screen pixels: a drag, or a trackpad's two fingers. */
export function panBy(view: View, dx: number, dy: number): View {
  return { ...view, x: view.x + dx, y: view.y + dy }
}

/** The room a fit leaves on each side, in screen pixels: one number for all four, or each its own. */
export type FitRoom = number | { top: number; right: number; bottom: number; left: number }

/**
 * The view that shows the whole box, centred in what a screen `width` by `height` leaves inside
 * `room`: never drawn bigger than `most` (a lone small board stays its size).
 */
export function fitView(box: Box, width: number, height: number, most = 1, room: FitRoom = FIT_PADDING): View {
  const { top, right, bottom, left } = typeof room === 'number' ? { top: room, right: room, bottom: room, left: room } : room
  const inner = { w: Math.max(1, width - left - right), h: Math.max(1, height - top - bottom) }
  const scale = clampScale(Math.min(inner.w / Math.max(1, box.w), inner.h / Math.max(1, box.h), most))
  return { x: left + (inner.w - box.w * scale) / 2 - box.x * scale, y: top + (inner.h - box.h * scale) / 2 - box.y * scale, scale }
}

/** What a turn of the wheel or a trackpad's gesture asks: a zoom by `factor`, or a pan by (dx, dy). */
export type WheelAsk = { zoom: number } | { pan: { dx: number; dy: number } }

/** A wheel event, as much of it as {@link wheelAsk} reads. */
export interface WheelLike {
  deltaX: number
  deltaY: number
  /** 0: pixels; 1: lines; 2: pages. */
  deltaMode: number
  /** A trackpad's pinch comes as a wheel with the control key down, in every browser but Safari, which sends gestures. */
  ctrlKey: boolean
  metaKey: boolean
}

/**
 * What a wheel event asks of the canvas: a pinch (the control key, as browsers send one) or a
 * mouse's wheel (whole notches, in lines or of 50 pixels or more, straight up or down) zooms at the
 * cursor; a trackpad's two fingers (small steps, in pixels, often sideways too) pan.
 */
export function wheelAsk(event: WheelLike): WheelAsk {
  if (event.ctrlKey || event.metaKey) return { zoom: Math.exp(-event.deltaY * 0.01) }
  const notched = event.deltaMode !== 0 || (event.deltaX === 0 && Math.abs(event.deltaY) >= 50 && Number.isInteger(event.deltaY))
  if (notched) {
    const pixels = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaMode === 2 ? event.deltaY * 800 : event.deltaY
    return { zoom: Math.exp(-pixels * 0.002) }
  }
  return { pan: { dx: -event.deltaX, dy: -event.deltaY } }
}

/** A scale as the toolbar says it: "62%". */
export function percent(scale: number): string {
  return `${Math.round(scale * 100)}%`
}
