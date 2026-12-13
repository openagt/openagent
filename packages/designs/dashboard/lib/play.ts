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

/** How tall the bar over a board alone is: a strip of its own, the board under it. */
export const ALONE_BAR_H = 40

/**
 * Whether a board shown alone, or played, fills the view's width by itself, before Fit or Fill is
 * picked: a page does, and so does a screen as wide as a desktop's and taller than wide (a landing
 * page drawn at its size), which fitted whole would be too small to read. Any other fits.
 */
export const fillsByItself = (board: Pick<Board, 'page' | 'w' | 'h'>): boolean => board.page === true || (board.w >= 768 && board.h > board.w)

/**
 * Where a board played stands when it fills the view: from under its bar's strip to the view's foot, edge
 * to edge, its page scrolled within. A page is laid out at the view's width, as its site would be
 * in a window that wide. A board of a fixed size keeps its own width and is drawn bigger or smaller
 * to fill the view's: its frame is as tall as what the view shows of it.
 */
export function filledPlace(board: Board, view: { w: number; h: number }, scroll: Point): Placed {
  const scale = board.page ? 1 : view.w / board.w
  return { file: board.file, left: 0, top: ALONE_BAR_H, w: view.w / scale, h: Math.max(1, view.h - ALONE_BAR_H) / scale, scale, scrollX: scroll[0], scrollY: scroll[1] }
}
