import type { ReactNode } from 'react'
import { cn } from '../../lib/utils.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip.js'

// The look of what stands in the row under the message box, as in Claude Code's: plain
// words with an icon, no border, every one the same height and size, muted. A class
// for a word that is only said. min-w-0 and overflow-hidden: in a full row an item gives way, and its
// label is cut short. Narrow is the box's own width, its callers' `@container`, not the screen's. Each width's size is said for its own widths only: a module's stylesheet, loaded later,
// has its own copy of a plain class, which would win.
export const rowItemClass = 'inline-flex h-7 min-w-0 @xl:max-w-full items-center gap-1.5 overflow-hidden rounded-md px-2 text-sm font-normal text-muted-foreground'

/** The items under the box: a line 32 high, and as many more as they need, each full one going on in the next, against the right edge. */
export const rowClass = 'flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-1.5 gap-y-2 py-1'
/** Its left side, the one that gives way, each item cut short, but never to less than the box's button takes with a short name: past that, what stands at its right goes on in the next line. */
export const rowLeftClass = 'flex h-6 min-w-0 grow shrink basis-44 items-center gap-0.5'

/**
 * Words a session keeps from its start, in a row item's look, not a press: the keyboard stops on them
 * and their hover or focus says why they stay; a screen reader hears the words and the why together.
 */
export function RowSaid({ tip, children }: { tip: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} className={cn(rowItemClass, 'focus-ring')} />}>
        {children}
        <span className="sr-only">{`. ${tip}`}</span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  )
}
