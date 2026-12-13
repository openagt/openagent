import type { Board } from '../../src/design.js'
import type { Placed, Point } from './annotate.js'

// A design played, as a prototype is clicked through (claude.ai's canvas has Play): one board is
// shown alone and is the page itself, every press and key its own, and a link to another board
// shows that one in its place. Nothing is picked, drawn or commented meanwhile: the toolbar is Ask
// the agent alone. Restart goes back to the board it started on; Escape leaves.

/** The boards being played: the one it started on, which Restart goes back to; and where it was started from, which Escape goes back to. */
export interface Playing {
  first: string
  from: 'canvas' | 'alone'
}

/** The room over a board played that fills the view: its bar's. */
const BAR_ROOM = 48

/**
 * Where a board played stands when it fills the view: from under its bar to the view's foot, edge
 * to edge, its page scrolled within. A page is laid out at the view's width, as its site would be
 * in a window that wide. A board of a fixed size keeps its own width and is drawn bigger or smaller
 * to fill the view's: its frame is as tall as what the view shows of it.
 */
export function filledPlace(board: Board, view: { w: number; h: number }, scroll: Point): Placed {
  const scale = board.page ? 1 : view.w / board.w
  return { file: board.file, left: 0, top: BAR_ROOM, w: view.w / scale, h: Math.max(1, view.h - BAR_ROOM) / scale, scale, scrollX: scroll[0], scrollY: scroll[1] }
}
