import { ArrowLeft, ChevronDown } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, MenuTick, Segmented, Tooltip, TooltipContent, TooltipTrigger, buttonVariants, cn } from '@openagt/ui/module'
import type { Board } from '../src/design.js'
import type { AloneSize } from './lib/states.js'

// The bar over a board shown alone, as claude.ai's canvas has it: the way back to all the boards,
// the board's title, which lists the others to switch to, and Fit or Fill: all of the board in the
// view, or as wide as the view, scrolled within. A design that is pages only has no canvas to go
// back to, and no arrow.

export function AloneBar({ boards, board, size, onBoard, onSize, onBack }: { boards: readonly Board[]; board: Board; size: AloneSize; onBoard: (file: string) => void; onSize: (size: AloneSize) => void; onBack?: () => void }) {
  return (
    <div data-canvas-tools role="toolbar" aria-label={`${board.title}: alone`} className="absolute top-2 left-1/2 flex max-w-[calc(100%-1rem)] -translate-x-1/2 cursor-default items-center gap-1 rounded-lg bg-card p-1 text-xs shadow-sm ring-1 ring-hairline">
      {onBack && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Back to all boards" onClick={onBack} />}>
            <ArrowLeft aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipContent>
            Back to all boards <kbd className="ml-1 font-sans text-muted-foreground">Esc</kbd>
          </TooltipContent>
        </Tooltip>
      )}
      {boards.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`Board: ${board.title}`} className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'min-w-0 gap-1 data-[popup-open]:bg-accent')}>
            <span className="truncate">{board.title}</span>
            <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup value={board.file} onValueChange={(to: string) => onBoard(to)}>
              {boards.map(each => (
                <DropdownMenuRadioItem key={each.file} value={each.file}>
                  <span className="min-w-0 flex-1 truncate">{each.title}</span>
                  <MenuTick on={each.file === board.file} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="truncate px-2 font-medium">{board.title}</span>
      )}
      <Segmented
        label="How the board is sized"
        size="sm"
        value={size}
        onChange={onSize}
        options={[
          { value: 'fit', label: 'Fit', description: 'All of the board in the view' },
          { value: 'fill', label: 'Fill', description: 'As wide as the view, scrolled within' },
        ]}
        className="flex-nowrap"
      />
    </div>
  )
}
