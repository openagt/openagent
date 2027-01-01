import { useEffect, useState, type ReactNode } from 'react'
import { Button, cn, formatResetMoment, HoverDetails, Popover, PopoverContent, PopoverTrigger, usageLeft, Tooltip, TooltipContent, TooltipTrigger, useIsMobile } from '@openagt/ui/module'
import { ActivityPart as Part, ChatParts, EnvironmentRow, repoPath, type UiChatPartProps } from '@openagt/sessions/parts'
import { Sheet, SheetContent, SheetTitle, useNow } from '@openagt/ui/module/sessions'
import { setActivityShown, useActivityAsked, useActivityShown } from '../lib/panes.js'
import { Bot, Folder, GitBranch, Laptop, List as ListIcon, SquareTerminal } from 'lucide-react'
import type { BackgroundTask } from '@openagt/agent-driver/browser'
import { limitWindowWords } from '../../../src/browser.js'
import { lasted } from './BackgroundTasksPane.js'
import { ChangesRows } from './ChangesRows.js'
import { StopTask } from './StopTask.js'
import { contextPart, NEARLY_FULL, tokenWords, WHEN_FULL } from './ContextCircle.js'
import { ContextSize, pickWords, type ContextChoice } from './ContextCaps.js'
import { usePanesShown } from './Panes.js'

// A session's Activity panel, as Claude Code on the web has its details: where the session runs
// and with what (its Environment: the computer, the project, the copied repos, the branch), how full
// its context is, what it does in the background while it does, the modules' parts (`chat.part` at `activity`:
// what it owes on GitHub), and its changes, a row per repo
// with its next step (the modules' rows, `chat.part` at `work`). It stands beside the chat while the side
// panel is closed; with the side panel open it is a pop-over from the top bar's list icon, and on a
// phone a sheet (SessionView).

/** A subagent working now, as the panel lists it. */
export interface WorkingSubagent {
  key: string
  name: string
  since?: string
  /** What its ■ stops it by; none where it cannot be stopped alone. */
  task?: string
}

export function ActivityPanel({
  runsOn,
  project,
  branch,
  context,
  contextChoice,
  usageLimit,
  background,
  finished = 0,
  subagents,
  onOpenSubagent,
  session,
  className,
}: {
  /** The computer the session runs on. */
  runsOn: string
  /** The session's project, by its name and its repository's address; none for a session with no project. */
  project?: { name: string; address?: string | undefined } | undefined
  /** The branch the session works on. */
  branch?: string | undefined
  /** How full the session's context is, as of its agent's newest model call, while it works too; none when nobody can measure it. */
  context?: { used: number; size: number } | undefined
  /** How much conversation the session holds, as a pick for its next message (#2598): none where it takes no message from here. */
  contextChoice?: ContextChoice | undefined
  /** The account's usage limit as the newest reading of the session says it: what the chat says once, when it changes. */
  usageLimit?: { window: string; status: string; percentUsed?: number; resetsAt: number } | undefined
  /** What the agent waits on in the background now. */
  background: readonly BackgroundTask[]
  /** How many of the commands it ran in the background have finished meanwhile. */
  finished?: number
  /** Its subagents working now. */
  subagents: readonly WorkingSubagent[]
  onOpenSubagent?: ((key: string) => void) | undefined
  /** The session's run, as the modules' parts of its page are told it. */
  session: UiChatPartProps
  className?: string
}) {
  const now = useNow(background.length > 0 || subagents.length > 0)
  const full = context && context.size > 0 ? contextPart(context.used, context.size) : undefined
  const part = full?.part
  return (
    <div aria-label="Activity" className={cn('flex flex-col gap-4 text-sm', className)}>
      <Part name="Environment">
        <EnvironmentRow icon={Laptop} title="Where the session runs">
          {runsOn}
        </EnvironmentRow>
        {project && (
          <EnvironmentRow icon={Folder} title={project.address ? `Project\n${project.address}` : 'Project'}>
            {project.address ? repoPath(project.address) : project.name}
          </EnvironmentRow>
        )}
        <ChatParts at="environment" session={session} />
        {branch && (
          <EnvironmentRow icon={GitBranch} title={`Branch\n${branch}`}>
            {branch}
          </EnvironmentRow>
        )}
      </Part>
      {context && part !== undefined && (
        <Part name="Context">
          <div className="flex items-baseline justify-between">
            <span>{`${Math.round(part * 100)}% used`}</span>
            <span className="text-xs text-muted-foreground">
              {contextChoice ? (
                <>
                  {`${tokenWords(full?.used ?? 0)} / `}
                  <ContextSize size={context.size} used={context.used} choice={contextChoice} />
                </>
              ) : (
                `${tokenWords(full?.used ?? 0)} / ${tokenWords(context.size)}`
              )}
            </span>
          </div>
          <div className="mt-1.5 mb-1 h-1 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${Math.round(part * 100)}% of the context used`}>
            <div className={cn('h-full rounded-full', part >= NEARLY_FULL ? 'bg-danger' : part >= 0.75 ? 'bg-warning' : 'bg-primary')} style={{ width: `${part * 100}%` }} />
          </div>
          {/* Nearly full, what happens next: the agent does not stop, it summarizes and goes on. While it works, the reading follows it. */}
          <p className="text-xs text-muted-foreground">{part >= NEARLY_FULL ? WHEN_FULL : session.working ? 'Updates as the agent works.' : 'As of the last turn.'}</p>
          {/* A pick made for the next message: the session holds the one its record keeps until then. */}
          {contextChoice?.pending !== undefined && contextChoice.pending !== contextChoice.pick && (
            <p className="text-xs text-muted-foreground">{`${pickWords(contextChoice.pending, contextChoice.window)} from your next message`}</p>
          )}
        </Part>
      )}
      {usageLimit && (usageLimit.status !== 'allowed' || usageLimit.percentUsed !== undefined) && (
        <Part name="Usage limit">
          <p className={cn(usageLimit.status === 'rejected' && 'text-danger')}>{usageLimitWords(usageLimit)}</p>
          <p className="text-xs text-muted-foreground">{`Resets ${formatResetMoment(usageLimit.resetsAt)}.`}</p>
        </Part>
      )}
      {(background.length > 0 || subagents.length > 0 || finished > 0) && (
        <Part name="Background tasks">
          {subagents.map(one => (
            <EnvironmentRow
              key={one.key}
              icon={Bot}
              end={
                <>
                  {one.since !== undefined && <span className="shrink-0 text-xs text-muted-foreground">{lasted(now - Date.parse(one.since))}</span>}
                  {one.task !== undefined && <StopTask projectId={session.projectId} sessionId={session.sessionId} task={one.task} name={one.name} />}
                </>
              }
            >
              <button type="button" className="block w-full truncate text-start" onClick={() => onOpenSubagent?.(one.key)}>
                {one.name}
              </button>
            </EnvironmentRow>
          ))}
          {background.map(task => {
            const name = task.description ?? task.command ?? 'A background task'
            return (
              <EnvironmentRow
                key={task.id}
                icon={SquareTerminal}
                {...(task.command !== undefined ? { details: <HoverDetails command={task.command} /> } : {})}
                end={
                  <>
                    <span className="shrink-0 text-xs text-muted-foreground">{lasted(now - Date.parse(task.since))}</span>
                    <StopTask projectId={session.projectId} sessionId={session.sessionId} task={task.id} name={name} />
                  </>
                }
              >
                {name}
              </EnvironmentRow>
            )
          })}
          {finished > 0 && <p className="text-xs text-muted-foreground">{`${finished} finished`}</p>}
        </Part>
      )}
      <ChatParts at="activity" session={session} />
      <Part name="Changes">
        <ChangesRows session={session} />
        {/* No row says anything, and none is still to be read: the session has no work to hand off. */}
        <p className="hidden text-xs text-muted-foreground [section:not(:has([data-work-row],[data-work-unread]))>&]:block">No changes yet.</p>
        <p className="hidden text-xs text-muted-foreground [section:has([data-work-unread]):not(:has([data-work-row]))>&]:block">Loading changes…</p>
      </Part>
    </div>
  )
}

/** Whether the window is wide enough for the Activity panel beside the chat: on a narrower one it is a pop-over. */
function useWideWindow(): boolean {
  const narrow = '(width < 64rem)'
  const [wide, setWide] = useState(() => typeof window === 'undefined' || typeof window.matchMedia !== 'function' || !window.matchMedia(narrow).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(narrow)
    const changed = () => setWide(!media.matches)
    media.addEventListener?.('change', changed)
    return () => media.removeEventListener?.('change', changed)
  }, [])
  return wide
}

/**
 * Where the Activity panel stands on this page: beside the chat (`column`), as Claude Code's
 * details are, while the side panel is closed on a wide window and the person has not put it away;
 * else it is a pop-over from the list icon, or on a phone a sheet.
 */
export function useActivityPlace(): { column: boolean; asColumn: boolean } {
  const panes = usePanesShown()
  const isMobile = useIsMobile()
  const wide = useWideWindow()
  const shown = useActivityShown()
  const asColumn = !isMobile && !panes && wide
  return { column: asColumn && shown, asColumn }
}

/**
 * The top bar's list icon: it puts the Activity panel beside the chat or away; where the panel
 * cannot stand there it opens it as a pop-over under the icon, or on a phone as a sheet.
 */
export function ActivityButton({ children }: { children: ReactNode }) {
  const { column, asColumn } = useActivityPlace()
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  // Asked for from elsewhere on the page (the next step's card's "N more"): where it is no column, it opens.
  const asked = useActivityAsked()
  const [seen, setSeen] = useState(asked)
  if (asked !== seen) {
    setSeen(asked)
    if (!asColumn) setOpen(true)
  }
  const label = 'Activity'
  const button = (props: Record<string, unknown>) => (
    <Button variant="ghost" size="icon-bar" className={cn('text-muted-foreground', (asColumn ? column : open) && 'bg-accent text-accent-foreground')} aria-label={label} {...props}>
      <ListIcon className="h-4 w-4" />
    </Button>
  )
  if (asColumn) {
    return (
      <Tooltip>
        <TooltipTrigger render={button({ 'aria-pressed': column, onClick: () => setActivityShown(!column) })} />
        <TooltipContent>{column ? 'Hide activity' : 'Show activity'}</TooltipContent>
      </Tooltip>
    )
  }
  if (isMobile) {
    return (
      <>
        {button({ 'aria-expanded': open, onClick: () => setOpen(true) })}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="right" className="overflow-y-auto px-4 pt-4 pb-6">
            <SheetTitle className="sr-only">Activity</SheetTitle>
            {children}
          </SheetContent>
        </Sheet>
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger render={button({})} />} />
        <TooltipContent>Activity</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-80">
        {children}
      </PopoverContent>
    </Popover>
  )
}

/** The usage limit as it stands, in a line: its window, how much is left, and that it is almost reached or reached. */
function usageLimitWords(usageLimit: { window: string; status: string; percentUsed?: number }): string {
  const window = limitWindowWords(usageLimit.window)
  const left = usageLimit.percentUsed !== undefined ? `${usageLeft(usageLimit.percentUsed)}% left` : undefined
  if (usageLimit.status === 'allowed') return `The ${window} limit: ${left ?? 'not reached'}.`
  const state = usageLimit.status === 'rejected' ? 'reached' : 'almost reached'
  return `The ${window} limit is ${state}${left ? `: ${left}` : ''}.`
}
