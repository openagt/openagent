import type { CSSProperties, ReactNode } from 'react'
import { ChevronDown, MessageSquarePlus, Trash2 } from 'lucide-react'
import { Button, buttonVariants, cn, DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger, MenuTick, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/util-ui-elements'
import { MARK_COLOURS, type DashStyle } from '../src/thread.js'

// The small bars of the canvas's drawing, as claude.ai's canvas has them: over the toolbar while
// the pen or a shape is the tool, how it draws (its colour, its width, its line); and over a drawing
// selected, its colour, its stroke (its line and its width), the bubble that opens a comment on it,
// and delete. Over a board selected by its title, the bubble alone.

/** The colours' names, by their values. */
export const COLOUR_NAMES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(MARK_COLOURS).map(([name, value]) => [value, name]))

/** The widths a mark is drawn in, as wide on the screen as they say, whatever the zoom. */
export const WIDTHS = [1, 2, 4, 8] as const

/** The width a mark is drawn in unless another is picked: thin. */
export const WIDTH = 2

/** The lines a mark is drawn with: solid, said by no style. */
const LINES: readonly { style: DashStyle | undefined; label: string; dashes?: string }[] = [
  { style: undefined, label: 'Solid' },
  { style: 'dashed', label: 'Dashed', dashes: '4 3' },
  { style: 'dotted', label: 'Dotted', dashes: '0 3.5' },
]

const BAR = 'flex items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline'

/** How a mark is drawn, as a bar chooses it: its colour, its width in pixels on the screen, its line. */
export interface Look {
  colour: string
  width: number
  style: DashStyle | undefined
  onColour: (colour: string) => void
  onWidth: (width: number) => void
  onStyle: (style: DashStyle | undefined) => void
}

const Swatch = ({ colour }: { colour: string }) => <span aria-hidden className="size-3.5 shrink-0 rounded-full ring-1 ring-foreground/30" style={{ backgroundColor: colour }} />

const Line = ({ dashes, width = 2 }: { dashes?: string | undefined; width?: number }) => (
  <svg aria-hidden width="18" height="10" className="shrink-0">
    <line x1="2" y1="5" x2="16" y2="5" stroke="currentColor" strokeWidth={Math.min(width, 6)} strokeLinecap="round" strokeDasharray={dashes} />
  </svg>
)

/** A press that opens a list to choose from, its choice shown on it. */
function ListPress({ label, shown, side = 'top', children }: { label: string; shown: ReactNode; side?: 'top' | 'bottom' | undefined; children: ReactNode }) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger aria-label={label} className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'gap-1 px-1.5 data-[popup-open]:bg-accent')} />}>
          {shown}
          <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side={side} align="center" className="min-w-36">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The colour, from the named ones, the one drawn with ticked. */
function ColourPress({ colour, onColour, side }: Pick<Look, 'colour' | 'onColour'> & { side?: 'top' | 'bottom' }) {
  return (
    <ListPress label={`Colour: ${COLOUR_NAMES[colour] ?? colour}`} shown={<Swatch colour={colour} />} side={side}>
      <DropdownMenuRadioGroup value={colour} onValueChange={(to: string) => onColour(to)}>
        {Object.entries(MARK_COLOURS).map(([name, value]) => (
          <DropdownMenuRadioItem key={value} value={value}>
            <Swatch colour={value} />
            <span className="flex-1">{name}</span>
            <MenuTick on={value === colour} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </ListPress>
  )
}

const lineOf = (style: DashStyle | undefined) => LINES.find(each => each.style === style) ?? LINES[0]!

/** The line's look and its width, in one list. */
function StrokePress({ width, style, onWidth, onStyle, side }: Pick<Look, 'width' | 'style' | 'onWidth' | 'onStyle'> & { side?: 'top' | 'bottom' }) {
  return (
    <ListPress label={`Stroke: ${lineOf(style).label}, ${width} px`} shown={<Line dashes={lineOf(style).dashes} width={width} />} side={side}>
      <DropdownMenuGroup>
        <DropdownMenuLabel>Line</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={style ?? 'solid'} onValueChange={(to: string) => onStyle(to === 'solid' ? undefined : (to as DashStyle))}>
          {LINES.map(each => (
            <DropdownMenuRadioItem key={each.label} value={each.style ?? 'solid'}>
              <Line dashes={each.dashes} />
              <span className="flex-1">{each.label}</span>
              <MenuTick on={each.style === style} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>Width</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={String(width)} onValueChange={(to: string) => onWidth(Number(to))}>
          {WIDTHS.map(each => (
            <DropdownMenuRadioItem key={each} value={String(each)}>
              <Line width={each} />
              <span className="flex-1 tabular-nums">{each} px</span>
              <MenuTick on={each === width} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    </ListPress>
  )
}

const Divider = () => <span aria-hidden className="mx-0.5 h-5 w-px bg-hairline" />

/** The pen's or a shape's colour, width and line, just above the toolbar while it is the tool. */
export function ToolOptions({ colour, width, style, onColour, onWidth, onStyle }: Look) {
  return (
    <div data-canvas-tools role="toolbar" aria-label="Drawing" className={cn(BAR, 'absolute bottom-16 left-1/2 -translate-x-1/2 cursor-default')}>
      <ColourPress colour={colour} onColour={onColour} />
      <Divider />
      <div role="radiogroup" aria-label="Width" className="flex items-center gap-0.5">
        {WIDTHS.map(each => (
          <Tooltip key={each}>
            <TooltipTrigger render={<button type="button" role="radio" aria-checked={width === each} aria-label={`${each} px`} onClick={() => onWidth(each)} className={cn('focus-ring flex size-7 items-center justify-center rounded-md hover:bg-accent', width === each && 'bg-accent')} />}>
              <span aria-hidden className="w-4 rounded-full bg-foreground" style={{ height: each }} />
            </TooltipTrigger>
            <TooltipContent>{each} px</TooltipContent>
          </Tooltip>
        ))}
      </div>
      <Divider />
      <ListPress label={`Line: ${lineOf(style).label}`} shown={<Line dashes={lineOf(style).dashes} />}>
        <DropdownMenuRadioGroup value={style ?? 'solid'} onValueChange={(to: string) => onStyle(to === 'solid' ? undefined : (to as DashStyle))}>
          {LINES.map(each => (
            <DropdownMenuRadioItem key={each.label} value={each.style ?? 'solid'}>
              <Line dashes={each.dashes} />
              <span className="flex-1">{each.label}</span>
              <MenuTick on={each.style === style} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </ListPress>
    </div>
  )
}

/** The bar over a drawing selected: its colour, its stroke, the bubble, delete. Under the drawing (`below`), its lists open downward. */
export function DrawingBar({ style, below, look, onDelete, onComment }: { style: CSSProperties; below: boolean; look: Look; onDelete: () => void; onComment: () => void }) {
  const side = below ? 'bottom' : 'top'
  return (
    <div data-canvas-tools data-selection-bar role="toolbar" aria-label="Drawing: what to do" onPointerDown={event => event.stopPropagation()} className={cn(BAR, 'absolute z-10 -translate-x-1/2 cursor-default', !below && '-translate-y-full')} style={style}>
      <ColourPress colour={look.colour} onColour={look.onColour} side={side} />
      <StrokePress width={look.width} style={look.style} onWidth={look.onWidth} onStyle={look.onStyle} side={side} />
      <Divider />
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Comment" onClick={onComment} />}>
          <MessageSquarePlus aria-hidden className="size-4" />
        </TooltipTrigger>
        <TooltipContent>Comment, or ask the agent</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Delete" onClick={onDelete} />}>
          <Trash2 aria-hidden className="size-4" />
        </TooltipTrigger>
        <TooltipContent>
          Delete <kbd className="ml-1 font-sans text-muted-foreground">⌫</kbd>
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

/** The bar over a whole board, selected by its title: the bubble, which opens a comment on it. */
export function SelectionBar({ style, onComment, what }: { style: CSSProperties; onComment: () => void; what: string }) {
  return (
    <div data-canvas-tools data-selection-bar role="toolbar" aria-label={`${what}: what to do`} onPointerDown={event => event.stopPropagation()} className={cn(BAR, 'absolute z-10 -translate-x-1/2 -translate-y-full cursor-default')} style={style}>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Comment" onClick={onComment} />}>
          <MessageSquarePlus aria-hidden className="size-4" />
        </TooltipTrigger>
        <TooltipContent>Comment, or ask the agent</TooltipContent>
      </Tooltip>
    </div>
  )
}
