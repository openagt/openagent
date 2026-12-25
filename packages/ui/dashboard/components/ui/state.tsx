import type { ReactNode } from 'react'
import { cn } from '../../lib/utils.js'

// What an agent's work is doing, drawn from the logo's hexagon: the one place the knot's hues
// appear in the frame, always beside words (a pill, a row's meta line, a heading), never alone.

/**
 * Where a piece of work stands. `waiting` waits on the person's answer; `unlanded` on their commit,
 * push or merge; `landed` is done with a pull request of it merged.
 */
export type WorkState = 'working' | 'waiting' | 'unlanded' | 'queued' | 'done' | 'landed' | 'failed' | 'stopped' | 'idle'

const HUE: Record<WorkState, string> = {
  working: 'text-info',
  waiting: 'text-warning',
  unlanded: 'text-success',
  done: 'text-faint-foreground',
  landed: 'text-faint-foreground',
  failed: 'text-danger',
  queued: 'text-faint-foreground',
  stopped: 'text-faint-foreground',
  idle: 'text-faint-foreground',
}

/** The six corners of a hexagon of radius `r` around the middle of a 16 box, pointing up. */
function hexagon(r: number): string {
  return [-90, -30, 30, 90, 150, 210].map(degrees => `${(8 + r * Math.cos((degrees * Math.PI) / 180)).toFixed(2)},${(8 + r * Math.sin((degrees * Math.PI) / 180)).toFixed(2)}`).join(' ')
}

/**
 * A state's mark. In a list of runs most are done, so colour and motion are kept for the few that
 * are alive or wrong (his pick, 2026-11-24). Working is blue, a line running around the edge of a
 * small cell; waiting and unlanded a solid cell that pulses, yellow and green, told apart by their
 * colour and by the word beside the mark (or its label). Failed is a solid cell crossed, in red. The
 * rest are gray: done an outline, landed a dim solid cell, stopped a square in done's outline, as a
 * stop button (his picks, #3161), queued a dashed outline, idle an outline a little smaller than
 * done's. 14 square; `className` sizes it.
 */
export function StateCell({ state, className }: { state: WorkState; className?: string | undefined }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cn('size-3.5 shrink-0 overflow-visible', HUE[state], (state === 'waiting' || state === 'unlanded') && 'motion-safe:animate-pulse', className)}>
      {SHAPE[state]}
    </svg>
  )
}

const CELL = <polygon points={hexagon(5.2)} fill="currentColor" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" />
const DONE = <polygon points={hexagon(6)} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" opacity={0.7} />

const SHAPE: Record<WorkState, ReactNode> = {
  working: (
    <>
      <polygon points={hexagon(6.4)} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" opacity={0.28} />
      {/* Its length is counted as 100, whatever its size: a dash of 26 goes once around as its offset goes to -100 (`animate-around`). */}
      <polygon points={hexagon(6.4)} pathLength={100} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" strokeDasharray="26 74" className="motion-safe:animate-around" />
      <polygon points={hexagon(2.7)} fill="currentColor" stroke="currentColor" strokeWidth={1} strokeLinejoin="round" />
    </>
  ),
  waiting: CELL,
  unlanded: CELL,
  done: DONE,
  landed: <g opacity={0.6}>{CELL}</g>,
  failed: (
    <>
      {CELL}
      <path d="M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2" className="stroke-card" strokeWidth={1.5} strokeLinecap="round" />
    </>
  ),
  stopped: (
    <>
      {DONE}
      <rect x={5.9} y={5.9} width={4.2} height={4.2} rx={0.4} fill="currentColor" />
    </>
  ),
  queued: <polygon points={hexagon(5.6)} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeDasharray="2 2" />,
  idle: <polygon points={hexagon(5.6)} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />,
}

/**
 * That an agent works somewhere, on the corner of what it works in (a project's square): a solid blue
 * cell that pulses. A session's own mark ({@link StateCell}), a line around its edge, is too fine to
 * read on a picture (his ask, #3163).
 */
export function WorkingBadge() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cn('size-3.5 shrink-0 overflow-visible motion-safe:animate-pulse', HUE.working)}>
      {CELL}
    </svg>
  )
}

const PILL: Record<WorkState, string> = {
  working: 'bg-info/10 text-info',
  waiting: 'bg-warning/15 text-warning',
  unlanded: 'bg-success/10 text-success',
  done: 'bg-accent text-muted-foreground',
  landed: 'bg-accent text-muted-foreground',
  failed: 'bg-danger/10 text-danger',
  queued: 'bg-accent text-muted-foreground',
  stopped: 'bg-accent text-muted-foreground',
  idle: 'bg-accent text-muted-foreground',
}

/** A state said in words on its own soft fill, its mark before them: "Working · 7m", "Needs you". */
export function StatePill({ state, children, className }: { state: WorkState; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded-full pr-2 pl-1.5 text-xs font-medium whitespace-nowrap', PILL[state], className)}>
      {/* In the pill's own colour. */}
      <StateCell state={state} className="size-2.5 text-current" />
      {children}
    </span>
  )
}

/** A priority as its short name, "P8": an outlined key, its edge stronger from 8, the urgent end of the scale. */
export function PriorityBadge({ priority, className }: { priority: number; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded-sm px-1 text-xs font-semibold ring-1 ring-inset',
        priority >= 8 ? 'text-foreground ring-input' : 'text-muted-foreground ring-hairline',
        className,
      )}
    >
      P{priority}
    </span>
  )
}
