import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './ui/dropdown-menu.js'
import { SavedMark, useSaved, type SaveOutcome } from './ui/saved.js'

/** What the box's caller adds to its menu's "This session", after the modules' lines. */
export interface SessionSetup {
  /** Its lines: a {@link SetupLine}, a {@link SetupSaid} or a {@link SetupPress} each. */
  lines: ReactNode
  /** What the lines say with the menu shut, for the menu button's hover. */
  said: string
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

/** The saves of a form whose picks are stored as they are made ({@link SetupRows}). */
export interface RowSaves {
  /** Takes the save of a pick as it goes: once it is stored, the row the pick was made in says so. */
  confirm: <T extends SaveOutcome>(save: Promise<T>) => Promise<T>
  /** The row whose pick was just saved, by its label, after its group's ({@link SetupGroup}). */
  saved: string | undefined
  /** A row was pressed, or a choice in its list. */
  onUse: (row: string) => void
}

const Saves = createContext<RowSaves | undefined>(undefined)

/** A form's saves, for its {@link SetupRows}: a pick reaches the form without its row, which is the one last pressed. */
export function useRowSaves(): RowSaves {
  const used = useRef<string>(undefined)
  const [row, setRow] = useState<string>()
  const { saved, confirm } = useSaved()
  return {
    confirm: save => {
      const at = used.current
      return confirm(
        save.then(outcome => {
          setRow(at)
          return outcome
        }),
      )
    },
    saved: saved ? row : undefined,
    onUse: label => {
      used.current = label
    },
  }
}

/**
 * The lines as the rows of a form (a profile's editor, his pick A of three, 2026-11-26): each what
 * it sets at the left and its pick at the right, which opens the line's own list; on a phone the
 * pick stands under its name. The same lines as the box's menu, so a module that draws its pick as
 * a line has its row here without a word of its own. `saves`, where its picks are stored as they
 * are made: each is confirmed in its row.
 */
export function SetupRows({ saves, children, className }: { saves?: RowSaves; children: ReactNode; className?: string }) {
  return (
    <Look.Provider value="form">
      <Saves.Provider value={saves}>
        <div className={cn('rounded-lg border border-border', className)}>{children}</div>
      </Saves.Provider>
    </Look.Provider>
  )
}

const Group = createContext<string | undefined>(undefined)

/** Rows of a form that go together, set in under what they are about: a coding agent's in a profile's editor. */
export function SetupGroup({ icon, label, children }: { icon?: ReactNode; label: string; children: ReactNode }) {
  return (
    <Group.Provider value={label}>
      <section aria-label={label} className="border-t border-hairline first:border-t-0">
        <h4 className="flex items-center gap-2 px-3 py-2 text-sm font-medium">
          {icon && <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>}
          {label}
        </h4>
        {children}
      </section>
    </Group.Provider>
  )
}

/**
 * A row of the box's menu or of {@link SetupRows}: what it sets at the left, `children` at the right;
 * on a phone, under it. Its words read "Label: value" to a screen reader. `note`: one grey line
 * under its picks, of what they leave out (an account offered fewer models than its agent has).
 * `loading`: its picks are still being read ({@link SetupLoading}).
 */
export function SetupRow({ icon, label, children, note, className, loading }: { icon?: ReactNode; label: string; children: ReactNode; note?: ReactNode; className?: string; loading?: boolean }) {
  const saves = useContext(Saves)
  const group = useContext(Group)
  const row = group === undefined ? label : `${group}: ${label}`
  if (useContext(Look) === 'menu')
    return (
      <div data-setup-line={label} aria-busy={loading} className={cn('grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3 px-4 py-1.5 max-md:grid-cols-1 max-md:gap-1.5 max-md:py-2', note !== undefined ? 'gap-y-1' : 'gap-y-3', className)}>
        <span className="text-sm text-muted-foreground">
          {label}
          <span className="sr-only">: </span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</span>
        {note !== undefined && <span className="text-xs text-muted-foreground md:col-start-2">{note}</span>}
      </div>
    )
  return (
    // A press in the row's own list reaches it too: React hands it to the row the list was opened from.
    <div data-setup-line={label} aria-busy={loading} onClickCapture={() => saves?.onUse(row)} className={cn('flex flex-wrap items-center gap-x-3 border-t border-hairline px-3 py-2 first:border-t-0 max-md:flex-col max-md:items-start max-md:gap-1.5 max-md:py-3', note !== undefined ? 'gap-y-1' : 'gap-y-3', group !== undefined && 'pl-9', className)}>
      <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        {icon && <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-4">{icon}</span>}
        {label}
        {/* Beside the pick; on a phone, where the pick stands under it, beside the name. */}
        {saves?.saved === row && <SavedMark className="ml-auto" />}
      </span>
      <span className="flex min-w-0 max-w-full shrink-0 items-center">{children}</span>
      {note !== undefined && <span className="w-full text-end text-xs text-muted-foreground max-md:text-start">{note}</span>}
    </div>
  )
}

/** The loading icon of the menu: not drawn for the first 200ms of a wait, as a skeleton is not, so a menu read at once draws no flash. */
export function LoadingIcon({ className }: { className?: string }) {
  return (
    <span className={cn('flex animate-skeleton-still items-center text-muted-foreground', className)}>
      <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      <span className="sr-only">Loading…</span>
    </span>
  )
}

/**
 * A row whose picks are still being read (Rom's pick B, #3147): its name in its place, and a loading
 * icon where its picks will stand, as tall as they are on one line, so no row moves as they come in.
 */
export function SetupLoading({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <SetupRow icon={icon} label={label} loading>
      <LoadingIcon className="h-7 max-md:h-10" />
    </SetupRow>
  )
}

/** A row's pick that opens its list: its value and a chevron, as a select. A module's own pick in a row ({@link SetupRow}) takes it too. */
export const PICK_CLASS = 'focus-ring flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm transition-colors hover:bg-accent data-[popup-open]:bg-accent disabled:opacity-50 max-md:h-11'

/** The pick's look where the row stands: a step smaller in the box's menu. */
export function usePickClass(): string {
  return useContext(Look) === 'menu' ? cn(PICK_CLASS, 'h-7 px-3 text-sm') : PICK_CLASS
}

/**
 * A row whose pick opens its list: `children`, a menu's items, under the pick; `lead` before the pick,
 * `trail` after it; `note` under it, as {@link SetupRow}'s.
 */
export function SetupLine({ icon, label, value, lead, trail, note, className, disabled, children }: { icon: ReactNode; label: string; value: ReactNode; /** What the row holds before its pick: picks of one press each (a plugin's chip). */ lead?: ReactNode; /** What the row holds after its pick: a way to where what it picks from is edited. */ trail?: ReactNode; note?: ReactNode; /** The list's own width. */ className?: string; /** Off while its list is not read yet. */ disabled?: boolean; children: ReactNode }) {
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
      {trail}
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
