import type { ReactNode } from 'react'
import { cn } from '../../lib/utils.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip.js'

// The look of what stands in the row under the message box, as in Claude Code's: plain
// words with an icon, no border, every one the same height and size, muted. A class
// for a word that is only said. min-w-0 and overflow-hidden: in a full row an item gives way, and its
// label is cut short. Narrow is the box's own width, its callers' `@container`, not the screen's. Each width's size is said for its own widths only: a module's stylesheet, loaded later,
// has its own copy of a plain class, which would win.
export const rowItemClass = 'inline-flex h-7 min-w-0 @xl:max-w-full items-center gap-1.5 overflow-hidden rounded-md px-2 text-sm font-normal text-muted-foreground'

/** A row of items under the box: one line of a fixed height, no wrap. */
export const rowClass = 'flex h-8 items-center gap-2'
/** Its left side, the one that gives way: each item cut short. */
export const rowLeftClass = 'flex min-w-0 flex-1 items-center gap-0.5'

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
