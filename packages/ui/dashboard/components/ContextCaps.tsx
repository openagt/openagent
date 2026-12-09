import { ChevronDown } from 'lucide-react'
import { DEFAULT_CONTEXT_CAP, capWords, capsUnder, holdsFullWindow, type ContextPick } from '@openagt/hooks'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, MenuTick } from './ui/dropdown-menu.js'
import { tokenWords } from './ContextCircle.js'
import { buttonVariants } from './ui/button.js'
import { cn } from '../lib/utils.js'

// How much conversation a session holds (#2598): the caps a person picks among, the same in the
// launcher's and the session's Context row (agent-driver's) and on a session's Context meter.

/** The words of the model's full window as a pick. */
export const FULL_WINDOW = 'Full window'

/** What a cap at or under what the session holds now does, said on its hover: offered all the same. */
export const COMPACTS_NEXT = 'Less than the session holds now: the agent compacts the conversation at its next turn'

/** The model's full window in words, with its size where it is known. */
export function fullWindowWords(window: number | undefined): string {
  return window !== undefined ? `The model's whole window, ${capWords(window)} tokens` : "The model's whole window"
}

/**
 * The caps of a Context menu, each ticked while it is the one in force (`pick`), the default
 * named. One at or under `used`, what the session holds now, says on its hover what it does.
 */
export function CapItems({ caps, pick, used, onPick }: { caps: readonly number[]; pick: ContextPick | undefined; used?: number | undefined; onPick: (cap: number) => void }) {
  return (
    <>
      {caps.map(cap => (
        <DropdownMenuItem key={cap} onClick={() => onPick(cap)} {...(used !== undefined && cap <= used ? { title: COMPACTS_NEXT } : {})}>
          <span className="flex-1">{capWords(cap)}</span>
          {cap === DEFAULT_CONTEXT_CAP && <span className="text-xs text-muted-foreground">Default</span>}
          <MenuTick on={cap === pick} />
        </DropdownMenuItem>
      ))}
    </>
  )
}

/** A session's Context as its meter offers it: the pick its record keeps, the one its next message goes with, the model's window. */
export interface ContextChoice {
  /** The pick the session's record keeps: `full` for a run from before sessions were capped. */
  pick: ContextPick
  /** The pick the next message goes with, where one was made. */
  pending?: ContextPick | undefined
  /** How much the session's model holds, where its agent said. */
  window?: number | undefined
  /** Pick for the next message. */
  onPick: (pick: ContextPick) => void
}

/** A pick in words, as the model holds it: a cap it cannot hold is its full window. */
export function pickWords(pick: ContextPick, window: number | undefined): string {
  return holdsFullWindow(pick, window) ? FULL_WINDOW : capWords(pick as number)
}

/**
 * The size on a session's Context meter as the press that changes it (#2598): its menu the caps
 * under the model's window and its full window, the one in force ticked, the one the next message
 * goes with where there is one. It is drawn as a small press (#2624), sized to the meter's line.
 */
export function ContextSize({ size, used, choice }: { size: number; used: number; choice: ContextChoice }) {
  const { window, onPick } = choice
  const pick = choice.pending ?? choice.pick
  const full = holdsFullWindow(pick, window)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger type="button" aria-label={`Context size: ${tokenWords(size)}`} className={cn(buttonVariants({ variant: 'secondary' }), '-my-1 h-6 gap-0.5 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground data-[popup-open]:bg-accent data-[popup-open]:text-foreground')}>
        {tokenWords(size)}
        <ChevronDown className="size-3 shrink-0" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[14rem]">
        <CapItems caps={capsUnder(window)} pick={full ? undefined : pick} used={used} onPick={onPick} />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onPick('full')}>
          <span className="flex-1">{FULL_WINDOW}</span>
          {window !== undefined && <span className="text-xs text-muted-foreground">{capWords(window)}</span>}
          <MenuTick on={full} />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
