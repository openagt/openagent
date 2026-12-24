import type { ReactNode } from 'react'
import { ArrowUpRight, Circle, Hand, MessageCircle, MousePointer2, Pen, Slash, Sparkles, Square, StickyNote } from 'lucide-react'
import { Button, buttonVariants, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/util-ui-elements'
import type { ShapeKind } from '../src/thread.js'
import type { Tool } from './lib/annotate.js'

// The canvas's tools, at its foot beside the zoom (Suleiman's pick A): Select (a board, or an
// element in it), Hand, Pen, Shapes (a box, a circle, a line, an arrow), Sticky note, Comment (a
// click on an element, or a drag that draws, opens the comment box beside it: a comment in one
// move, as claude.ai's canvas has it), and Ask the agent. Each tool has its key, as a design tool's has. The pen's and the shapes' colour, width and
// line are in the bar over the toolbar while one of them is the tool (`MarkBars.tsx`). Shapes shows
// the last shape drawn with, as claude.ai's canvas does. While the boards are played, a press is
// the board's own: the toolbar is Ask the agent alone, as claude.ai's is.

const SHAPES = [
  { tool: 'box', label: 'Box', key: 'R', Icon: Square },
  { tool: 'circle', label: 'Circle', key: 'O', Icon: Circle },
  { tool: 'line', label: 'Line', key: 'L', Icon: Slash },
  { tool: 'arrow', label: 'Arrow', key: 'A', Icon: ArrowUpRight },
] as const

function ToolPress({ label, keyName, on, onClick, children }: { label: string; keyName: string; on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} aria-pressed={on} onClick={onClick} className={cn(on && 'bg-accent text-accent-foreground')} />}>{children}</TooltipTrigger>
      <TooltipContent>
        {label} <kbd className="ml-1 font-sans text-muted-foreground">{keyName}</kbd>
      </TooltipContent>
    </Tooltip>
  )
}

export function Toolbar({
  tool,
  lastShape,
  onTool,
  onAsk,
  asking,
  compact,
  pageView,
  play = false,
  zoom,
}: {
  tool: Tool
  /** The shape last drawn with: Shapes shows it. */
  lastShape: ShapeKind
  onTool: (tool: Tool) => void
  onAsk: () => void
  /** The bar it opens is open: it is pressed, and closes it. */
  asking: boolean
  /** Narrow, as in the session tab: Ask the agent is its mark alone. */
  compact: boolean
  /** A page board fills the view: the hand uses the page. */
  pageView: boolean
  /** The boards are played: no tool but Ask the agent. */
  play?: boolean
  /** The zoom's presses, after the tools. */
  zoom?: ReactNode
}) {
  const shape = SHAPES.find(each => each.tool === tool)
  const ShapeIcon = (shape ?? SHAPES.find(each => each.tool === lastShape) ?? SHAPES[0]).Icon
  const bar = 'absolute bottom-4 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline'
  const ask = compact ? (
    <Tooltip>
      <TooltipTrigger render={<Button size="icon-sm" aria-label="Ask the agent" aria-pressed={asking} onClick={onAsk} />}>
        <Sparkles aria-hidden className="size-4" />
      </TooltipTrigger>
      <TooltipContent>Ask the agent: describe a change, about what is selected or the whole design</TooltipContent>
    </Tooltip>
  ) : (
    <Button size="sm" aria-pressed={asking} onClick={onAsk}>
      <Sparkles aria-hidden className="size-3.5" />
      Ask the agent
    </Button>
  )
  if (play)
    return (
      <div data-canvas-tools role="toolbar" aria-label="Tools" className={bar}>
        {ask}
      </div>
    )
  return (
    <div data-canvas-tools role="toolbar" aria-label="Tools" className={bar}>
      <ToolPress label="Select" keyName="V" on={tool === 'select'} onClick={() => onTool('select')}>
        <MousePointer2 aria-hidden className="size-4" />
      </ToolPress>
      <ToolPress label={pageView ? 'Hand: use the page' : 'Hand'} keyName="H" on={tool === 'hand'} onClick={() => onTool('hand')}>
        <Hand aria-hidden className="size-4" />
      </ToolPress>
      <ToolPress label="Pen" keyName="P" on={tool === 'pen'} onClick={() => onTool('pen')}>
        <Pen aria-hidden className="size-4" />
      </ToolPress>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                aria-label="Shapes"
                aria-pressed={shape !== undefined}
                className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'relative data-[popup-open]:bg-accent', shape && 'bg-accent text-accent-foreground')}
              />
            }
          >
            <ShapeIcon aria-hidden className="size-4" />
            <span aria-hidden className="absolute right-1 bottom-1 size-0 border-b-[4px] border-l-[4px] border-b-faint-foreground border-l-transparent" />
          </TooltipTrigger>
          <TooltipContent>Shapes</TooltipContent>
        </Tooltip>
        <DropdownMenuContent side="top" align="center">
          {SHAPES.map(each => (
            <DropdownMenuItem key={each.tool} onClick={() => onTool(each.tool)}>
              <each.Icon aria-hidden className="size-4" />
              <span className="flex-1">{each.label}</span>
              <kbd className="font-sans text-xs text-muted-foreground">{each.key}</kbd>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <ToolPress label="Sticky note: for people, it wakes nobody" keyName="N" on={tool === 'sticky'} onClick={() => onTool('sticky')}>
        <StickyNote aria-hidden className="size-4" />
      </ToolPress>
      <ToolPress label="Comment: click an element, or drag to draw" keyName="C" on={tool === 'comment'} onClick={() => onTool('comment')}>
        <MessageCircle aria-hidden className="size-4" />
      </ToolPress>
      <span aria-hidden className="mx-1 h-5 w-px bg-hairline" />
      {ask}
      {zoom !== undefined && <span aria-hidden className="mx-1 h-5 w-px bg-hairline" />}
      {zoom}
    </div>
  )
}
