import type { PickedElement } from '../../src/bridge.js'
import { SHAPE_KINDS, type DashStyle, type Mark, type ShapeKind } from '../../src/thread.js'

// Where a board is on the screen, and what the person draws on it: a board's own pixels (its
// page's, scrolled or not) to the screen's and back, the marks a drag makes, and where a comment's
// pin goes. Apart from React, so it is tested alone.

/** A board as drawn now: where its top left is on the screen, at which scale, and how far its page is scrolled. */
export interface Placed {
  file: string
  left: number
  top: number
  w: number
  h: number
  scale: number
  scrollX: number
  scrollY: number
}

export type Point = [number, number]

/** A point of a board's page on the screen. */
export const toScreen = (placed: Placed, [x, y]: Point): Point => [placed.left + (x - placed.scrollX) * placed.scale, placed.top + (y - placed.scrollY) * placed.scale]

/** A point of the screen on a board's page. */
export const toBoard = (placed: Placed, [sx, sy]: Point): Point => [(sx - placed.left) / placed.scale + placed.scrollX, (sy - placed.top) / placed.scale + placed.scrollY]

/** A point of the screen in a board's window, as the board's own `elementFromPoint` takes it: its page less its scroll. */
export const toWindow = (placed: Placed, [sx, sy]: Point): Point => [(sx - placed.left) / placed.scale, (sy - placed.top) / placed.scale]

/** The board drawn under a point of the screen, the one drawn last first. */
export function boardAt(placed: readonly Placed[], [sx, sy]: Point): Placed | undefined {
  return [...placed].reverse().find(each => sx >= each.left && sx <= each.left + each.w * each.scale && sy >= each.top && sy <= each.top + each.h * each.scale)
}

/** The tools of the canvas's foot. */
export type Tool = 'select' | 'hand' | 'pen' | ShapeKind | 'sticky' | 'comment'

/** Whether a tool draws: the pen, or a shape. */
export const drawsWith = (tool: Tool): tool is 'pen' | ShapeKind => tool === 'pen' || (SHAPE_KINDS as readonly string[]).includes(tool)

/** The key each tool is picked by, as design tools have them. */
export const TOOL_KEYS: Record<string, Tool> = { v: 'select', h: 'hand', p: 'pen', r: 'box', o: 'circle', l: 'line', a: 'arrow', n: 'sticky', c: 'comment' }

/** A pen's stroke ends with a point no nearer the last than this, in the board's pixels: a stroke of a few hundred points, not thousands. */
const PEN_STEP = 2

/** A stroke of the pen with one more point, unless it is too near the last; `end`, the point the pointer was let go at, which it ends at however near. */
export function penTo(mark: Extract<Mark, { kind: 'pen' }>, point: Point, end = false): Extract<Mark, { kind: 'pen' }> {
  const last = mark.points.at(-1)
  const next: Point = [Math.round(point[0]), Math.round(point[1])]
  if (last && (end ? last[0] === next[0] && last[1] === next[1] : Math.hypot(point[0] - last[0], point[1] - last[1]) < PEN_STEP)) return mark
  return { ...mark, points: [...mark.points, next] }
}

/** A shape dragged from one point to another; none for a drag too short to be one. */
export function shapeOf(kind: ShapeKind, colour: string, from: Point, to: Point, width?: number, style?: DashStyle): Mark | undefined {
  if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 6) return undefined
  return { kind, colour, ...(width !== undefined ? { width } : {}), ...(style ? { style } : {}), from: [Math.round(from[0]), Math.round(from[1])], to: [Math.round(to[0]), Math.round(to[1])] }
}

/** What of a drawing is dragged: all of it, or one end or the bend of a line or an arrow. */
export type MarkPart = 'all' | 'from' | 'to' | 'bend'

/** Where a line's bend is: where it was bent to, else halfway along it. */
export const bendOf = (mark: Extract<Mark, { from: Point }>): Point => mark.bend ?? [Math.round((mark.from[0] + mark.to[0]) / 2), Math.round((mark.from[1] + mark.to[1]) / 2)]

/** A drawing with its part `part` dragged by `dx`, `dy` of the board's pixels. */
export function movedMark(mark: Mark, part: MarkPart, dx: number, dy: number): Mark {
  const by = ([x, y]: Point): Point => [Math.round(x + dx), Math.round(y + dy)]
  if (mark.kind === 'pen') return { ...mark, points: mark.points.map(by) }
  if (part === 'all') return { ...mark, from: by(mark.from), to: by(mark.to), ...(mark.bend ? { bend: by(mark.bend) } : {}) }
  if (part === 'bend') return { ...mark, bend: by(bendOf(mark)) }
  return { ...mark, [part]: by(mark[part]) }
}

/** A box in a board's pixels (or the canvas's): where a comment's box opens beside, a selection's bar stands over. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The box a point stands for: a point with no size. */
export const pointBox = ([x, y]: Point): Box => ({ x, y, w: 0, h: 0 })

/** The box a set of marks covers, in the board's pixels; none for no marks. */
export function marksBounds(marks: readonly Mark[]): { x: number; y: number; w: number; h: number } | undefined {
  const points = marks.flatMap(mark => (mark.kind === 'pen' ? mark.points : mark.bend ? [mark.from, mark.to, mark.bend] : [mark.from, mark.to]))
  if (points.length === 0) return undefined
  const xs = points.map(p => p[0])
  const ys = points.map(p => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/** Where a comment's pin goes: the picked element's top right corner, else the end of what was drawn, else where the person pressed. */
export function pinAt(element: PickedElement | undefined, marks: readonly Mark[], pressed: Point): Point {
  if (element) return [Math.round(element.rect.x + element.rect.w), Math.round(element.rect.y)]
  const last = marks.at(-1)
  if (last) return last.kind === 'pen' ? last.points.at(-1)! : last.to
  return [Math.round(pressed[0]), Math.round(pressed[1])]
}

/**
 * Where a card of `card`'s size stands beside a box on the screen, as claude.ai's canvas opens a
 * comment: clear of what it is about, so it never covers it. At the box's right; else its left;
 * else under it; else over it; and when none has room, under it, kept in the view. `view`: the room
 * there is, less what a panel covers at its right and the stack at its foot.
 */
export function besideBox(box: Box, card: { w: number; h: number }, view: { w: number; h: number }, gap = 12): { left: number; top: number } {
  const edge = 8
  const across = (top: number) => Math.min(Math.max(edge, top), Math.max(edge, view.h - card.h - edge))
  const along = (left: number) => Math.min(Math.max(edge, left), Math.max(edge, view.w - card.w - edge))
  if (box.x + box.w + gap + card.w <= view.w - edge) return { left: box.x + box.w + gap, top: across(box.y) }
  if (box.x - gap - card.w >= edge) return { left: box.x - gap - card.w, top: across(box.y) }
  if (box.y + box.h + gap + card.h <= view.h - edge) return { left: along(box.x + box.w - card.w), top: box.y + box.h + gap }
  if (box.y - gap - card.h >= edge) return { left: along(box.x + box.w - card.w), top: box.y - gap - card.h }
  return { left: along(box.x + box.w - card.w), top: across(box.y + box.h + gap) }
}

/** How tall a board's title row is on the screen, its icons with it. */
export const TITLE_H = 20

/**
 * Where a board's title row goes, above it: just above, so it never sits on the board; and never
 * on the board above it, which a small zoom leaves only a few pixels from it (the narrow session
 * tab): with no room for it there, none.
 */
export function titleTop(placed: Placed, all: readonly Placed[]): number | undefined {
  const top = placed.top - TITLE_H - 2
  const above = all
    .filter(other => other !== placed && other.left < placed.left + placed.w * placed.scale && other.left + other.w * other.scale > placed.left && other.top < placed.top)
    .map(other => other.top + other.h * other.scale)
    .filter(bottom => bottom <= placed.top)
  return above.some(bottom => bottom > top) ? undefined : top
}

/** A pin on the screen: whose, and where. */
export interface PinAt {
  id: string
  x: number
  y: number
}

/**
 * Pins near one another on the screen, as one: each group is the pins within `gap` of its first,
 * placed where its first is. A pin set apart (`alone`, the one open) is never in a group with others.
 */
export function pinGroups(pins: readonly PinAt[], gap: number, alone?: string): PinAt[][] {
  const groups: PinAt[][] = []
  for (const pin of pins) {
    const near = pin.id === alone ? undefined : groups.find(group => group[0]!.id !== alone && Math.hypot(group[0]!.x - pin.x, group[0]!.y - pin.y) < gap)
    if (near) near.push(pin)
    else groups.push([pin])
  }
  return groups
}
