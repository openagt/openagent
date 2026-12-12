import type { CSSProperties } from 'react'
import { MessageSquarePlus, Trash2 } from 'lucide-react'
import { Button, Tooltip, TooltipContent, TooltipTrigger, cn } from '@openagt/ui/module'
import { MARK_COLOURS } from '../src/thread.js'

// The small bars of the canvas's drawing, as claude.ai's canvas has them: over the toolbar while
// the pen or a shape is the tool, the colour and the width it draws with; and over what is
// selected (a mark just drawn, an element picked), what to do with it: its colour, delete it, and
// the bubble that opens a comment on it.

export const COLOUR_NAMES: Record<string, string> = { '#e5484d': 'Red', '#f59e0b': 'Amber', '#3b82f6': 'Blue', '#18181b': 'Ink' }

/** The widths a mark is drawn in, as wide on the screen as they say whatever the zoom: the board keeps them in its own pixels. */
export const WIDTHS = [
  { label: 'Thin', px: 2 },
  { label: 'Medium', px: 4 },
  { label: 'Thick', px: 8 },
] as const

const BAR = 'flex items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline'

function Swatches({ colour, onColour }: { colour: string | undefined; onColour: (colour: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Colour" className="flex items-center gap-1.5 px-1.5">
      {MARK_COLOURS.map(each => (
        <button
          key={each}
          type="button"
          role="radio"
          aria-checked={colour === each}
          aria-label={COLOUR_NAMES[each]}
          onClick={() => onColour(each)}
          className={cn('focus-ring size-4 rounded-full', colour === each && 'ring-2 ring-offset-2 ring-offset-card')}
          style={{ backgroundColor: each, ['--tw-ring-color' as string]: each }}
        />
      ))}
    </div>
  )
}

/** The pen's or a shape's colour and width, just above the toolbar while it is the tool. */
export function ToolOptions({ colour, onColour, width, onWidth }: { colour: string; onColour: (colour: string) => void; width: number; onWidth: (width: number) => void }) {
  return (
    <div data-canvas-tools role="toolbar" aria-label="Drawing" className={cn(BAR, 'absolute bottom-16 left-1/2 -translate-x-1/2 cursor-default')}>
      <Swatches colour={colour} onColour={onColour} />
      <span aria-hidden className="mx-1 h-5 w-px bg-hairline" />
      <div role="radiogroup" aria-label="Width" className="flex items-center gap-0.5">
        {WIDTHS.map((each, at) => (
          <Tooltip key={each.label}>
            <TooltipTrigger
              render={<button type="button" role="radio" aria-checked={width === at} aria-label={each.label} onClick={() => onWidth(at)} className={cn('focus-ring flex size-7 items-center justify-center rounded-md hover:bg-accent', width === at && 'bg-accent')} />}
            >
              <span aria-hidden className="w-4 rounded-full bg-foreground" style={{ height: each.px }} />
            </TooltipTrigger>
            <TooltipContent>{each.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
    </div>
  )
}

/**
 * The bar over what is selected: a mark's colour and its delete, then the bubble, which opens a
 * comment on it; an element or a board has the bubble alone.
 */
export function SelectionBar({ style, colour, onColour, onDelete, onComment, what }: { style: CSSProperties; colour?: string | undefined; onColour?: (colour: string) => void; onDelete?: () => void; onComment: () => void; what: string }) {
  return (
    <div data-canvas-tools data-selection-bar role="toolbar" aria-label={`${what}: what to do`} onPointerDown={event => event.stopPropagation()} className={cn(BAR, 'absolute z-10 -translate-x-1/2 -translate-y-full cursor-default')} style={style}>
      {onColour && <Swatches colour={colour} onColour={onColour} />}
      {onDelete && (
        <>
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Delete" onClick={onDelete} />}>
              <Trash2 aria-hidden className="size-4" />
            </TooltipTrigger>
            <TooltipContent>
              Delete <kbd className="ml-1 font-sans text-muted-foreground">⌫</kbd>
            </TooltipContent>
          </Tooltip>
          <span aria-hidden className="mx-0.5 h-5 w-px bg-hairline" />
        </>
      )}
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Comment" onClick={onComment} />}>
          <MessageSquarePlus aria-hidden className="size-4" />
        </TooltipTrigger>
        <TooltipContent>Comment, or ask the agent</TooltipContent>
      </Tooltip>
    </div>
  )
}
