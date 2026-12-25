import { useRef, useState } from 'react'
import type { RunEvent } from '@openagt/hooks'
import { sessionInfo } from '../../src/client.js'
import { RevealedTitle } from './RevealedTitle.js'
import { ChevronDown, Info } from 'lucide-react'
import { buttonVariants } from './ui/button.js'
import { cn } from '../lib/utils.js'
import { useSessionMenu } from './SessionMenu.js'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './ui/dropdown-menu.js'

// A session's menu, in its page's top bar: the session's name is its button, the name with a small ⌄,
// opening to the session's details, which only its page has, then what its menu holds everywhere
// (`useSessionMenu`). The project's own menu is its name at the head of the sidebar's column
// (AgentHistory), not here: a second one in the bar, beside the session's name, read as the session's.
export function AgentActionsMenu({
  projectId,
  agentId,
  events,
  live = false,
  label,
  naming = false,
  retainedWorktree = false,
  inFolder = false,
  onDeleted,
  details,
  resumeCommand,
}: {
  projectId: string
  agentId: string
  events: RunEvent[]
  /** The run works, as its page knows it: before its feed shows the leg a message continued it with, too. */
  live?: boolean
  /** The session's name: what the session's menu reads. Not known yet, a grey bar holds its place. */
  label?: string | undefined
  /** The session's name is still coming (a run just started): when it arrives it comes in letter by letter. A name that was only slow to load comes in plain. */
  naming?: boolean
  retainedWorktree?: boolean
  /** It works in the project's own folder: see {@link SessionMenuOf.inFolder}. */
  inFolder?: boolean
  onDeleted?: (() => void) | undefined
  /** The session's details strip under the bar (its coding agent, its spend): the session's menu shows and hides it. */
  details?: { open: boolean; onToggle: () => void } | undefined
  /** The command that picks the session's agent session back up in a terminal, as its coding agent says it (#1195); none where it has none. */
  resumeCommand?: string | undefined
}) {
  // A name the run was being given comes in letter by letter, as the session's row in the list does.
  // Per session: the next one opened has a name of its own, and was not waited for because this one's was.
  const waited = useRef<{ agent: string; naming: boolean }>({ agent: agentId, naming: false })
  if (waited.current.agent !== agentId) waited.current = { agent: agentId, naming: false }
  if (naming) waited.current.naming = true
  const name = label?.trim() || agentId
  const [open, setOpen] = useState(false)
  const menu = useSessionMenu({ projectId, agentId, live, name, session: sessionInfo(events), resumeCommand, ownFolder: retainedWorktree, inFolder, onDeleted }, open)

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        {/* The session's name is the menu's button: the name, cut short when the bar is tight, and a
            small ⌄. A name not known yet is a grey bar in its place, so the bar is laid out the
            same from the first frame. */}
        <DropdownMenuTrigger
          type="button"
          aria-label={label ? `${label}, session actions` : 'Session actions'}
          title={label}
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'min-w-0 shrink justify-start gap-1 text-left data-[popup-open]:bg-accent')}
        >
          {label ? (
            <span className="min-w-0 truncate text-foreground">
              <RevealedTitle key={label} text={label} start={waited.current.naming} />
            </span>
          ) : <span data-testid="title-placeholder" className="h-3 w-40 max-w-full rounded-sm bg-muted" />}
          <ChevronDown className="size-3 shrink-0 text-faint-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-[14rem]">
          {details && (
            <DropdownMenuItem onClick={details.onToggle}>
              <Info className="h-3.5 w-3.5 shrink-0" /> {details.open ? 'Hide details' : 'Show details'}
            </DropdownMenuItem>
          )}
          {menu.items}
        </DropdownMenuContent>
      </DropdownMenu>

      {menu.overlay}
    </>
  )
}
