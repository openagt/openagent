import type { MenuEntry } from '../lib/use-menu-entries.js'
import { FileText, Paperclip, Plus, X } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { IN_BOX } from '../lib/in-box.js'
import { buttonVariants } from './ui/button.js'
import { OptionLabel } from './ui/option-label.js'
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip.js'
import { pressed } from '../lib/shortcut.js'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from './ui/dropdown-menu.js'

// The visible face of what a project can be asked to do (#948, #1774): its commands, and the
// prompts a person saved, all entries the modules at `composer.menu` offer (#2394). Loading used to
// live only behind typing `/` in the editor, which gave a first-time user no sign that any exist.
// This button is the one surface that loads, saves, and deletes; the `/` menu stays as the fast
// path for those who know it.

/** The row of an entry that can be deleted, a saved prompt's: click loads it, the X or the Delete key deletes it. */
function RemovableRow({
  entry,
  busy,
  onLoad,
  onDelete,
}: {
  entry: MenuEntry
  busy: boolean
  onLoad: (text: string, label: string) => void
  onDelete: (entry: MenuEntry) => void
}) {
  return (
    <DropdownMenuItem
      disabled={busy || entry.waiting !== undefined}
      title={entry.description}
      onClick={() => onLoad(entry.text, entry.label)}
      onKeyDown={e => {
        if (!pressed(e, 'deletePrompt')) return
        e.preventDefault()
        onDelete(entry)
      }}
      aria-keyshortcuts="Delete"
      className="items-center gap-2"
    >
      <span className="flex-1 truncate">{entry.label}</span>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              disabled={busy}
              onClick={e => {
                // Delete, not load — keep the row's own click out of it.
                e.stopPropagation()
                onDelete(entry)
              }}
              aria-label={`Delete saved prompt ${entry.label}`}
              className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-danger"
            />
          }
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </TooltipTrigger>
        <TooltipContent>Delete &quot;{entry.label}&quot;</TooltipContent>
      </Tooltip>
    </DropdownMenuItem>
  )
}

/** The row of any other entry, a command's: click loads it. */
function EntryRow({ entry, busy, onLoad }: { entry: MenuEntry; busy: boolean; onLoad: (text: string, label: string) => void }) {
  // A skill written into the folder and not yet on the branch agents start from: an agent started now does not have its command.
  const itemProps = { disabled: busy || entry.waiting !== undefined, onClick: () => onLoad(entry.text, entry.label), className: 'items-start' }
  const label = <OptionLabel label={entry.label} {...(entry.waiting !== undefined ? { description: `waiting to reach ${entry.waiting}` } : {})} />
  if (!entry.description) return <DropdownMenuItem {...itemProps}>{label}</DropdownMenuItem>
  return (
    <Tooltip>
      <TooltipTrigger render={<DropdownMenuItem {...itemProps} />}>{label}</TooltipTrigger>
      <TooltipContent className="max-w-[22rem]">{entry.description}</TooltipContent>
    </Tooltip>
  )
}

/** What the entries that name no group are listed under. */
const COMMANDS = 'Commands'

/** The entries in groups, the commands (the ones that name no group) first, there with none too, then each group in the order the first of it comes. */
function grouped(entries: readonly MenuEntry[]): [string, MenuEntry[]][] {
  const groups = new Map<string, MenuEntry[]>([[COMMANDS, []]])
  for (const entry of entries) groups.set(entry.group ?? COMMANDS, [...(groups.get(entry.group ?? COMMANDS) ?? []), entry])
  return [...groups]
}

export function CommandsMenu({
  entries,
  busy,
  onLoad,
  onNew,
  onDelete,
  onAddFiles,
  onAddFile,
}: {
  /** What the box offers: the commands, and each group of the others, are a part of the menu each. */
  entries: readonly MenuEntry[]
  busy: boolean
  /** Load an entry's text into the editor, verbatim. */
  onLoad: (text: string, label: string) => void
  /** Open the panel that saves what the box holds; absent where none is there. */
  onNew?: (() => void) | undefined
  /** Delete an entry that can be. */
  onDelete: (entry: MenuEntry) => void
  /** Add files or photos from this computer, where the box takes images or any file. */
  onAddFiles?: (() => void) | undefined
  /** Point at a file of the project: the box's `#` menu, with the project's name. */
  onAddFile?: { project: string; add: () => void } | undefined
}) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              type="button"
              disabled={busy}
              aria-label="Commands"
              // Square, 5 in from the box's edges, its corner following the box's: its + stands where the rows' icons do.
              className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), IN_BOX, 'text-muted-foreground data-[popup-open]:bg-accent')}
            />
          }
        >
          <Plus className="h-4 w-4" aria-hidden />
        </TooltipTrigger>
        {/* Beside the box, not over the pickers above it. */}
        <TooltipContent side="left" className="max-w-[15rem]">{'Add files or photos, run a command or load a saved prompt. In the box: /\u00a0commands · @\u00a0projects · #\u00a0files'}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" className="min-w-[16rem] max-w-[20rem]">
        {/* What goes with the message, as Claude Code on the web's +: files or photos, and a file of the project. */}
        {(onAddFiles || onAddFile) && (
          <>
            <DropdownMenuGroup>
              {onAddFiles && (
                <DropdownMenuItem onClick={onAddFiles}>
                  <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  Add files or photos
                </DropdownMenuItem>
              )}
              {onAddFile && (
                <DropdownMenuItem onClick={onAddFile.add}>
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">File from {onAddFile.project}</span>
                  <span className="text-xs text-muted-foreground">#</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        {grouped(entries).map(([group, listed]) => (
          <DropdownMenuGroup key={group}>
            {group !== COMMANDS && <DropdownMenuSeparator />}
            <DropdownMenuLabel>{group}</DropdownMenuLabel>
            {listed.length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">This project has no commands.</div>}
            {listed.map(entry => {
              const key = `${entry.from} ${entry.id}`
              return entry.removable ? <RemovableRow key={key} entry={entry} busy={busy} onLoad={onLoad} onDelete={onDelete} /> : <EntryRow key={key} entry={entry} busy={busy} onLoad={onLoad} />
            })}
          </DropdownMenuGroup>
        ))}
        {onNew && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={busy} onClick={onNew}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Save prompt…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
