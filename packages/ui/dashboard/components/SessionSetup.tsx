import { createContext, useContext, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { UiSaidEntry } from '@openagt/hooks/ui'
import { cn } from '../lib/utils.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './ui/dropdown-menu.js'

/** What the box's caller adds to its menu's "This session", after the modules' lines. */
export interface SessionSetup {
  /** Its lines: a {@link SetupLine}, a {@link SetupSaid} or a {@link SetupPress} each. */
  lines: ReactNode
  /** What the lines say with the menu shut, for the menu button's hover. */
  said: string
  /** What they say on the menu button itself, after the modules' entries: "Open PR". */
  short?: UiSaidEntry | undefined
  /** One of its lines needs a press before a run can do its work: the menu button's gear is in the warning's colour. */
  warn?: boolean | undefined
}

/**
 * How the lines are drawn: as the rows of the box's one menu (`menu`, the default: what it sets in a
 * quiet column at the left, its pick at the right), or as the rows of a form with a hairline between
 * them (`form`: a profile's editor, his pick A, 2026-11-26).
 */
type RowsLook = 'menu' | 'form'

const Look = createContext<RowsLook>('menu')

/**
 * The lines as the rows of a form (a profile's editor, his pick A of three, 2026-11-26): each what
 * it sets at the left and its pick at the right, which opens the line's own list; on a phone the
 * pick stands under its name. The same lines as the box's menu, so a module that draws its pick as
 * a line has its row here without a word of its own.
 */
export function SetupRows({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Look.Provider value="form">
      <div className={cn('rounded-lg border border-border', className)}>{children}</div>
    </Look.Provider>
  )
}

/**
 * A row of the box's menu or of {@link SetupRows}: what it sets at the left, `children` at the right;
 * on a phone, under it. Its words read "Label: value" to a screen reader. `note`: one grey line
 * under its picks, of what they leave out (an account offered fewer models than its agent has).
 */
export function SetupRow({ icon, label, children, note, className }: { icon?: ReactNode; label: string; children: ReactNode; note?: ReactNode; className?: string }) {
  if (useContext(Look) === 'menu')
    return (
      <div data-setup-line={label} className={cn('grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3 px-4 py-1.5 max-md:grid-cols-1 max-md:gap-1.5 max-md:py-2', note !== undefined ? 'gap-y-1' : 'gap-y-3', className)}>
        <span className="text-sm text-muted-foreground">
          {label}
          <span className="sr-only">: </span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</span>
        {note !== undefined && <span className="text-xs text-muted-foreground md:col-start-2">{note}</span>}
      </div>
    )
  return (
    <div data-setup-line={label} className={cn('flex flex-wrap items-center gap-x-3 border-t border-hairline px-3 py-2 first:border-t-0 max-md:flex-col max-md:items-start max-md:gap-1.5 max-md:py-3', note !== undefined ? 'gap-y-1' : 'gap-y-3', className)}>
      <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        {icon && <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-4">{icon}</span>}
        {label}
      </span>
      <span className="flex min-w-0 max-w-full shrink-0 items-center">{children}</span>
      {note !== undefined && <span className="w-full text-end text-xs text-muted-foreground max-md:text-start">{note}</span>}
    </div>
  )
}

/** A row's pick that opens its list: its value and a chevron, as a select. A module's own pick in a row ({@link SetupRow}) takes it too. */
export const PICK_CLASS = 'focus-ring flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm transition-colors hover:bg-accent data-[popup-open]:bg-accent disabled:opacity-50 max-md:h-11'

/** The pick's look where the row stands: a step smaller in the box's menu. */
export function usePickClass(): string {
  return useContext(Look) === 'menu' ? cn(PICK_CLASS, 'h-7 px-3 text-sm') : PICK_CLASS
}

/**
 * A row whose pick opens its list: `children`, a menu's items, under the pick; `lead` before the pick;
 * `note` under it, as {@link SetupRow}'s.
 */
export function SetupLine({ icon, label, value, lead, note, className, disabled, children }: { icon: ReactNode; label: string; value: ReactNode; /** What the row holds before its pick: picks of one press each (a plugin's chip). */ lead?: ReactNode; note?: ReactNode; /** The list's own width. */ className?: string; /** Off while its list is not read yet. */ disabled?: boolean; children: ReactNode }) {
  const pick = usePickClass()
  // Its list opens from the pick's own edge: the left in the menu, where the pick starts its cell; the right in a form, where it ends the row.
  const align = useContext(Look) === 'menu' ? 'start' : 'end'
  return (
    <SetupRow icon={icon} label={label} {...(note !== undefined ? { note } : {})}>
      {lead}
      <DropdownMenu>
        <DropdownMenuTrigger type="button" disabled={disabled} aria-label={label} className={pick}>
          <span className="flex min-w-0 items-center gap-1.5 truncate">{value}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className={className}>
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </SetupRow>
  )
}

/** A pick of one press in a row, on or off, as a chip: a plugin a run goes with or without. */
export function SetupChip({ on, disabled, onClick, children }: { on: boolean; disabled?: boolean | undefined; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'focus-ring inline-flex h-6 items-center rounded-full border px-3 text-xs transition-colors disabled:opacity-50 max-md:h-9',
        on ? 'border-transparent bg-accent text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

/** A row that is one press, with no list: what is missing, which the press adds, in the warning's colour. */
export function SetupPress({ icon, label, value, onClick }: { icon: ReactNode; label: string; value: ReactNode; onClick: () => void }) {
  const pick = usePickClass()
  return (
    <SetupRow icon={icon} label={label}>
      <button type="button" onClick={onClick} className={cn(pick, 'text-warning')}>
        {value}
      </button>
    </SetupRow>
  )
}

/**
 * A row a session keeps from its start, said and not offered: no list opens from it, and its
 * hover, or the keyboard's stop on it, says why it stays.
 */
export function SetupSaid({ icon, label, value, tip }: { icon: ReactNode; label: string; value: ReactNode; tip: string }) {
  if (useContext(Look) === 'form')
    return (
      <SetupRow icon={icon} label={label}>
        <span title={tip} className="truncate text-sm text-muted-foreground">
          {value}
        </span>
      </SetupRow>
    )
  return (
    <SetupRow icon={icon} label={label}>
      <Tooltip>
        <TooltipTrigger render={<span tabIndex={0} className="focus-ring min-w-0 truncate rounded-sm text-sm" />}>
          {value}
          <span className="sr-only">{`. ${tip}`}</span>
        </TooltipTrigger>
        <TooltipContent>{tip}</TooltipContent>
      </Tooltip>
    </SetupRow>
  )
}
