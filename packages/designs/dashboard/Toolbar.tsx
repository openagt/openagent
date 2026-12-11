import type { ReactNode } from 'react'
import { ArrowUpRight, Circle, Hand, MousePointer2, Pen, Shapes, Sparkles, Square, StickyNote } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Tooltip, TooltipContent, TooltipTrigger, buttonVariants, cn } from '@openagt/ui/module'
import { MARK_COLOURS } from '../src/thread.js'
import type { Tool } from './lib/annotate.js'

// The canvas's tools, at its foot beside the zoom (Suleiman's pick A): Select (a board, or an
// element in it), Hand, Pen, Shapes (an arrow, a box, a circle, and the colour they and the pen
// draw in), Sticky note, and Ask the agent. Each tool has its key, as a design tool's has.

const SHAPES = [
  { tool: 'arrow', label: 'Arrow', key: 'A', Icon: ArrowUpRight },
  { tool: 'box', label: 'Box', key: 'R', Icon: Square },
  { tool: 'circle', label: 'Circle', key: 'O', Icon: Circle },
] as const

const COLOUR_NAMES: Record<string, string> = { '#e5484d': 'Red', '#f59e0b': 'Amber', '#3b82f6': 'Blue', '#18181b': 'Ink' }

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
  onTool,
  colour,
  onColour,
  onAsk,
  compact,
  pageView,
  zoom,
}: {
  tool: Tool
  onTool: (tool: Tool) => void
  colour: string
  onColour: (colour: string) => void
  onAsk: () => void
  /** Narrow, as in the session tab: Ask the agent is its mark alone. */
  compact: boolean
  /** A page board fills the view: the hand uses the page. */
  pageView: boolean
  /** The zoom's presses, after the tools. */
  zoom?: ReactNode
}) {
  const shape = SHAPES.find(each => each.tool === tool)
  const ShapeIcon = shape?.Icon ?? Shapes
  return (
    <div data-canvas-tools role="toolbar" aria-label="Tools" className="absolute bottom-4 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline">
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
          <div role="radiogroup" aria-label="Colour" className="flex gap-2 border-t border-border px-2 pt-2 pb-1">
            {MARK_COLOURS.map(each => (
              <button
                key={each}
                type="button"
                role="radio"
                aria-checked={colour === each}
                aria-label={COLOUR_NAMES[each]}
                onClick={() => onColour(each)}
                className={cn('focus-ring size-4.5 rounded-full', colour === each && 'ring-2 ring-offset-2 ring-offset-card')}
                style={{ backgroundColor: each, ['--tw-ring-color' as string]: each }}
              />
            ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <ToolPress label="Sticky note: for people, it wakes nobody" keyName="N" on={tool === 'sticky'} onClick={() => onTool('sticky')}>
        <StickyNote aria-hidden className="size-4" />
      </ToolPress>
      <span aria-hidden className="mx-1 h-5 w-px bg-hairline" />
      {compact ? (
        <Tooltip>
          <TooltipTrigger render={<Button size="icon-sm" aria-label="Ask the agent" onClick={onAsk} />}>
            <Sparkles aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipContent>Ask the agent: about what is picked, with what is drawn</TooltipContent>
        </Tooltip>
      ) : (
        <Button size="sm" onClick={onAsk}>
          <Sparkles aria-hidden className="size-3.5" />
          Ask the agent
        </Button>
      )}
      {zoom !== undefined && <span aria-hidden className="mx-1 h-5 w-px bg-hairline" />}
      {zoom}
    </div>
  )
}
