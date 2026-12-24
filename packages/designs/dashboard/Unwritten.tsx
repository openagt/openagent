import type { CSSProperties } from 'react'
import { cn } from '@openagt/util-ui-elements'
import type { Board } from '../src/design.js'
import { GROUND } from './Dots.js'

// What stands where a design is not written yet, as claude.ai's canvas shows a page being made: a
// calm grey board at once, saying what is coming, its words moving while the agent is at work on it.

/** The smallest its words are on the screen, in pixels. */
const SMALL_PRINT = 11

/**
 * A board its design lists and nobody wrote yet: a grey board of its size (or the size it is given),
 * "Writing <title>…" while its design's session works, the words alive; else "Not written yet".
 * Its words are in the board's own pixels, bigger on a bigger board, and never smaller on the
 * screen than small print, however small the canvas draws the board (`scale`).
 */
export function Unwritten({
  board,
  working,
  scale = 1,
  style,
  className,
}: {
  board: Pick<Board, 'title' | 'w' | 'h'>
  /** Its design's session is at work: the board is being written. */
  working: boolean
  /** How big the board is drawn on the screen, of its own size. */
  scale?: number
  style?: CSSProperties
  className?: string
}) {
  return (
    <div data-unwritten={working ? 'writing' : 'waiting'} style={{ fontSize: Math.max(14, board.w / 40, SMALL_PRINT / scale), ...(style ?? { width: board.w, height: board.h }) }} className={cn('flex items-center justify-center bg-muted px-[4%] text-center text-muted-foreground', className)}>
      {working ? (
        <span role="status" className="text-shimmer">
          Writing {board.title}…
        </span>
      ) : (
        'Not written yet'
      )}
    </div>
  )
}

/**
 * A session's Designs tab while its agent works and has put no design yet: the canvas's ground and
 * one grey board on it, saying a design shows here as it is written.
 */
export function NoDesignYet() {
  return (
    <div data-no-design-yet style={GROUND} className="flex min-h-0 flex-1 items-center justify-center self-stretch p-6">
      <div className="flex aspect-[16/10] w-full max-w-md flex-col items-center justify-center gap-1.5 bg-muted px-6 text-center shadow-sm ring-1 ring-hairline">
        <span role="status" className="text-shimmer text-sm">
          Waiting for a design…
        </span>
        <span className="max-w-xs text-xs text-muted-foreground">No design from this session yet. One shows here board by board, as its agent writes it.</span>
      </div>
    </div>
  )
}
