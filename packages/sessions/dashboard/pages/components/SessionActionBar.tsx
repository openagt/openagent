import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { SessionActionsMenu } from './SessionActionsMenu.js'
import { AgentErrorCount } from './AgentErrorCount.js'
import { PaneToggles } from './Panes.js'
import { Button, capitalized, StatePill } from '@openagt/ui/module'
import { ShowSidebarButton, TopBar, useNow } from '@openagt/ui/module/sessions'
import { inBackground, sessionCell } from '@openagt/sessions/parts'

// One agent's top bar: on a phone a back arrow first, which goes to the page shown before; its name with a small ⌄, which is the session's menu (SessionActionsMenu), and
// its state in a word on the state's soft fill; and at the end the count of what it could not get
// past, and the icons of the page's panes (Panes), the icons where the "New agent session" page has
// them. The project's menu is not here: beside the session's name it read as the session's, and it
// is the project's name at the head of the sidebar's column. It says nothing of its tree: its project is the button under the message box, and where it runs, its
// branch, what the branch holds and the next step in its Activity panel (ActivityPanel). One bar for
// the session whether running or finished (SessionView), so the controls stay put when an agent
// reaches Done.
export function SessionActionBar({
  projectId,
  sessionId,
  events,
  live = false,
  retainedWorktree = false,
  inFolder = false,
  onDeleted,
  label,
  naming,
  expanded = false,
  onToggle,
  ready = true,
  stands,
  since,
  onBack,
  resumeCommand,
  activity,
}: {
  projectId: string
  /** Which session Stop addresses (#749). */
  sessionId: string
  events: SessionEvent[]
  /** The session works, as its page knows it: its menu offers Stop. */
  live?: boolean
  /** The session's name: it leads the bar, and is the button of the session's menu. */
  label?: string | undefined
  /** The command that picks the session's agent session back up in a terminal, as its coding agent says it: the session's menu copies it. */
  resumeCommand?: string | undefined
  /** The press that shows the session's Activity panel, before the side panel's icon. */
  activity?: ReactNode
  /** The name is still being made: see SessionActionsMenu. */
  naming?: boolean | undefined
  /** True when this finished agent still has a worktree on disk (#737): its menu opens that folder. */
  retainedWorktree?: boolean
  /** It works in the project's own folder: see `SessionMenuOf.inFolder`. */
  inFolder?: boolean
  /** Told after this session is deleted, so the caller can leave it (#1032). Given only for a
   * finished session: absent, no delete is offered. */
  onDeleted?: (() => void) | undefined
  /** Whether the details strip the caller renders under this bar is shown. */
  expanded?: boolean
  /** Given, the session's menu shows and hides that strip. */
  onToggle?: (() => void) | undefined
  /**
   * Whether this session's own reads have answered. Until they have, the bar names the session and shows
   * none of its facts: shown one by one as each read landed, the bar filled in over several steps,
   * and a fact still on screen from the session before read as this one's.
   */
  ready?: boolean
  /** How the session stands, as every list says it (`sessionState`), once it is known. */
  stands?: { state: string; word: string } | undefined
  /** In the background, since when its agent's turn ended on the commands it waits on there: the pill counts it, "In background · 19m". */
  since?: string | undefined
  /** Given, a phone's bar starts with a back arrow that calls it: a phone's session page has no bar of pages. */
  onBack?: (() => void) | undefined
}) {
  return (
    // The row is as tall as the "New agent session" page's (NewSessionBar) and as an
    // open pane's header, so the three stand level; unlike a pane's, it has no line under it.
    <TopBar>
      <div className="flex h-11 shrink-0 items-center gap-2 overflow-hidden pr-2 pl-4">
        {/* The arrow's glyph on the bar's 16 inset, the press pulled out by its padding (spacing.md 4). */}
        {onBack && (
          <Button variant="ghost" size="icon-bar" className="-ml-1.5 text-muted-foreground md:hidden" aria-label="Back" onClick={onBack}>
            <ArrowLeft className="size-4" aria-hidden />
          </Button>
        )}
        <ShowSidebarButton />
        {/* Which session this is: its name, which is the button of its menu and the one part that
            gives up width. */}
        <SessionActionsMenu
          projectId={projectId}
          sessionId={sessionId}
          events={events}
          live={live}
          label={label}
          {...(naming ? { naming } : {})}
          retainedWorktree={retainedWorktree}
          inFolder={inFolder}
          onDeleted={onDeleted}
          {...(onToggle ? { details: { open: expanded, onToggle } } : {})}
          resumeCommand={resumeCommand}
        />
        {/* The session's state after its name on a desktop; a phone's bar keeps its width for the name, and
            the first screenful shows the state (the failed end, the commits and their press, the question): a screen reader still hears it here,
            and is told as it changes, so a person who waits on the agent hears it end or ask. */}
        {stands !== undefined && (
          <span role="status" aria-label="State" className="flex shrink-0 max-md:sr-only">
            <StatePill state={sessionCell(stands.state)}>
              {/* How long it has waited there counts on: never told. */}
              {since !== undefined ? <span aria-live="off"><WaitedWords since={since} /></span> : capitalized(stands.word)}
            </StatePill>
          </span>
        )}
        {/* The spacer grows but never shrinks (#1030), so a tight row takes its width from the name. */}
        <div className="grow shrink-0" />
        {/* What the agent could not get past (#1500): the log scrolls, this row does not. It sits
            at the end rather than beside the name, which gives up width as the row fills: a
            count is only useful if it is whole. */}
        {ready && <AgentErrorCount events={events} />}
        <PaneToggles before={activity} />
      </div>
    </TopBar>
  )
}

/** A word as a label starts it: "Working". */

/** How long the session has waited in the background, counted on as it waits: "In background · 19m". */
function WaitedWords({ since }: { since: string }) {
  const now = useNow(true)
  return <>{capitalized(inBackground(since, now))}</>
}
