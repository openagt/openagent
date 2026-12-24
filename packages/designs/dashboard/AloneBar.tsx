import { ArrowLeft, ChevronDown, Play, RotateCcw } from 'lucide-react'
import { Button, buttonVariants, cn, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, MenuTick, Segmented, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/util-ui-elements'
import type { Board } from '../src/design.js'
import { ALONE_BAR_H } from './lib/play.js'
import type { AloneSize } from './lib/states.js'

// The bar over a board shown alone, as claude.ai's canvas has it, a strip of its own across the
// view's top, the board under it and never under the bar: the way back to all the boards,
// the board's title, which lists the others to switch to, and Fit or Fill: all of the board in the
// view, or as wide as the view, scrolled within. A design that is pages only has no canvas to go
// back to, and no arrow. Play has the boards clicked through as a prototype (`lib/play.ts`): the
// title follows the board a link went to, and Restart goes back to the one it started on.

export function AloneBar({
  boards,
  board,
  size,
  playing,
  onBoard,
  onSize,
  onPlay,
  onRestart,
  onBack,
}: {
  boards: readonly Board[]
  board: Board
  size: AloneSize
  /** The boards are played: the board's presses are its own. */
  playing: boolean
  onBoard: (file: string) => void
  onSize: (size: AloneSize) => void
  /** Play, or stop playing. */
  onPlay: () => void
  /** Back to the board played first. */
  onRestart: () => void
  onBack?: () => void
}) {
  return (
    <div data-canvas-tools role="toolbar" aria-label={`${board.title}: alone`} className="absolute inset-x-0 top-0 z-10 flex cursor-default items-center justify-center gap-1 border-b border-hairline bg-card px-2 text-xs" style={{ height: ALONE_BAR_H }}>
      {onBack && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Back to all boards" onClick={onBack} />}>
            <ArrowLeft aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipContent>
            Back to all boards {!playing && <kbd className="ml-1 font-sans text-muted-foreground">Esc</kbd>}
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
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Play" aria-pressed={playing} onClick={onPlay} className={cn(playing && 'bg-accent text-accent-foreground')} />}>
          <Play aria-hidden className="size-4" />
        </TooltipTrigger>
        <TooltipContent>
          {playing ? (
            <>
              Stop playing <kbd className="ml-1 font-sans text-muted-foreground">Esc</kbd>
            </>
          ) : (
            'Play: click through the boards, as the real thing'
          )}
        </TooltipContent>
      </Tooltip>
      {playing && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Restart" onClick={onRestart} />}>
            <RotateCcw aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipContent>Restart: back to the first board played</TooltipContent>
        </Tooltip>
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
