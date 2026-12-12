import type { CSSProperties, ReactNode } from 'react'
import { Check, ChevronDown, MessageSquarePlus, Trash2 } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, Tooltip, TooltipContent, TooltipTrigger, buttonVariants, cn } from '@openagt/ui/module'
import { MARK_COLOURS, type DashStyle } from '../src/thread.js'

// The small bars of the canvas's drawing, as claude.ai's canvas has them: over the toolbar while
// the pen or a shape is the tool, how it draws (its colour, width and line); and over what is
// selected, what to do with it: a drawing's colour, width and line, delete it, and the bubble that
// opens a comment on it; an element or a board, the bubble alone.

export const COLOUR_NAMES: Record<string, string> = {
  '#e5484d': 'Red',
  '#f76b15': 'Orange',
  '#f59e0b': 'Amber',
  '#30a46c': 'Green',
  '#3b82f6': 'Blue',
  '#8e4ec6': 'Violet',
  '#d6409f': 'Pink',
  '#18181b': 'Ink',
}

/** The widths a mark is drawn in, as wide on the screen as they say whatever the zoom: the board keeps them in its own pixels. */
export const WIDTHS = [
  { label: 'Thin', px: 2 },
  { label: 'Medium', px: 4 },
  { label: 'Thick', px: 8 },
] as const

/** The lines a mark is drawn with: solid, said by no style. */
const LINES: readonly { style: DashStyle | undefined; label: string; dashes?: string }[] = [
  { style: undefined, label: 'Solid' },
  { style: 'dashed', label: 'Dashed', dashes: '4 3' },
  { style: 'dotted', label: 'Dotted', dashes: '0 3.5' },
]

const BAR = 'flex items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline'

/** How a mark is drawn, as a bar chooses it: its colour, its width (by its place in WIDTHS), its line. */
export interface Look {
  colour: string
  width: number
  style: DashStyle | undefined
  onColour: (colour: string) => void
  onWidth: (width: number) => void
  onStyle: (style: DashStyle | undefined) => void
}

const Swatch = ({ colour }: { colour: string }) => <span aria-hidden className="size-3.5 shrink-0 rounded-full ring-1 ring-black/10" style={{ backgroundColor: colour }} />

const Line = ({ dashes }: { dashes?: string | undefined }) => (
  <svg aria-hidden width="18" height="4" className="shrink-0">
    <line x1="2" y1="2" x2="16" y2="2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={dashes} />
  </svg>
)

/** A press that opens a list to choose from, its choice shown on it. */
function ListPress({ label, shown, children }: { label: string; shown: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger aria-label={label} className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'gap-1 px-1.5 data-[popup-open]:bg-accent')} />}>
          {shown}
          <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="center" className="min-w-36">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Looks({ colour, width, style, onColour, onWidth, onStyle }: Look) {
  return (
    <>
      <ListPress label={`Colour: ${COLOUR_NAMES[colour] ?? colour}`} shown={<Swatch colour={colour} />}>
        <DropdownMenuRadioGroup value={colour} onValueChange={(to: string) => onColour(to)}>
          {MARK_COLOURS.map(each => (
            <DropdownMenuRadioItem key={each} value={each}>
              <Swatch colour={each} />
              <span className="flex-1">{COLOUR_NAMES[each]}</span>
              {each === colour && <Check aria-hidden className="size-3.5" />}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </ListPress>
      <span aria-hidden className="mx-0.5 h-5 w-px bg-hairline" />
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
      <span aria-hidden className="mx-0.5 h-5 w-px bg-hairline" />
      <ListPress label={`Line: ${LINES.find(each => each.style === style)?.label ?? 'Solid'}`} shown={<Line dashes={LINES.find(each => each.style === style)?.dashes} />}>
        <DropdownMenuRadioGroup value={style ?? 'solid'} onValueChange={(to: string) => onStyle(to === 'solid' ? undefined : (to as DashStyle))}>
          {LINES.map(each => (
            <DropdownMenuRadioItem key={each.label} value={each.style ?? 'solid'}>
              <Line dashes={each.dashes} />
              <span className="flex-1">{each.label}</span>
              {each.style === style && <Check aria-hidden className="size-3.5" />}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </ListPress>
    </>
  )
}

/** The pen's or a shape's colour, width and line, just above the toolbar while it is the tool. */
export function ToolOptions(look: Look) {
  return (
    <div data-canvas-tools role="toolbar" aria-label="Drawing" className={cn(BAR, 'absolute bottom-16 left-1/2 -translate-x-1/2 cursor-default')}>
      <Looks {...look} />
    </div>
  )
}

/** The width in WIDTHS nearest to `width` of a board's pixels, drawn at `scale`. */
export function nearestWidth(width: number, scale: number): number {
  const shown = width * scale
  let best = 0
  WIDTHS.forEach((each, at) => {
    if (Math.abs(each.px - shown) < Math.abs(WIDTHS[best]!.px - shown)) best = at
  })
  return best
}

/**
 * The bar over what is selected: a drawing's colour, width and line and its delete, then the
 * bubble, which opens a comment on it; an element or a board has the bubble alone.
 */
export function SelectionBar({ style, look, onDelete, onComment, what }: { style: CSSProperties; look?: Look | undefined; onDelete?: () => void; onComment: () => void; what: string }) {
  return (
    <div data-canvas-tools data-selection-bar role="toolbar" aria-label={`${what}: what to do`} onPointerDown={event => event.stopPropagation()} className={cn(BAR, 'absolute z-10 -translate-x-1/2 -translate-y-full cursor-default')} style={style}>
      {look && (
        <>
          <Looks {...look} />
          <span aria-hidden className="mx-0.5 h-5 w-px bg-hairline" />
        </>
      )}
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
