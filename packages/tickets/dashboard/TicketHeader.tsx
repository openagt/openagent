import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LockOpen, MoreHorizontal, Pencil } from 'lucide-react'
import { CodeWords,
  Badge,
  InlineMarkdown,
  MiddleCut,
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  PriorityBadge,
  cn,
  inPlace,
  useAction,
  useModuleHost,
  useOpenAgentDown,
  PagePresses,
} from '@openagt/ui/module'
import { claimState, heldBack } from '../src/module.js'
import { TICKETS_DIR } from '../src/names.js'
import type { WorkspaceTicketDetail } from './lib/types.js'
import { releaseClaim } from './lib/release.js'
import { parsePriority } from './lib/ticket-priority.js'
import { closedAge, closedDay, ticketAge, ticketDay } from './lib/ticket-date.js'
import { STAGE_LABEL, claimStanding, ticketStage } from './lib/ticket-stage.js'
import { TicketStartActions } from './TicketStartActions.js'
import { TicketSessions, type TicketSession } from './TicketSessions.js'
import { StageWord } from './TicketMarks.js'

/** The ticket just saved by hand, whose head takes the focus to its title once shown: the form it was saved from is gone. */
let saved: string | null = null

/** The ticket `file` was saved by hand: its head, once shown, puts the focus on its title. */
export function focusTitleOnceShown(file: string): void {
  saved = file
}

/** Which of a ticket's two pages is shown under its head. */
export type TicketTab = 'ticket' | 'plan'

/** A ticket's file as the crumb names it: its name without the date it was written on and `.md`. */
export function ticketSlug(file: string): string {
  return file.replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}_/, '')
}

/** The head both of a ticket's pages share: its title, its presses and its two pages as tabs. */
export function TicketHeader({
  projectId,
  ticket,
  holderStatus,
  tab,
  onEdit,
  onReleased,
}: {
  projectId: string
  ticket: WorkspaceTicketDetail
  /** How the session holding its claim stands, when one of the project's sessions holds it. */
  holderStatus?: string | undefined
  tab: TicketTab
  /** Edit the ticket by hand; none where the page does not edit it. */
  onEdit?: (() => void) | undefined
  /** Its claim was lifted here. */
  onReleased: () => void
}) {
  const host = useModuleHost()
  const { busy, error, run } = useAction()
  const down = useOpenAgentDown()
  const [released, setReleased] = useState(false)
  const claimed = Boolean(ticket.locked)
  const holder = ticket.lockedBySession?.name ?? ticket.lockedBy
  const offered = !heldBack(ticket) && !claimed
  const working = claimState(holderStatus) === 'working'
  const lifted = () => {
    setReleased(true)
    onReleased()
  }
  const release = async () => {
    const outcome = await run(() => releaseClaim(host, projectId, ticket.file), 'Could not release the claim.')
    if (outcome.ok) lifted()
  }
  // A session at work on it keeps working, and the ticket is then free for another agent: the release asks first.
  const [asking, setAsking] = useState(false)
  // Released, its press is gone: the focus goes to the ticket's title, not to the page's body.
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (released) title.current?.focus()
  }, [released])
  useEffect(() => {
    if (saved !== ticket.file) return
    saved = null
    title.current?.focus()
  }, [ticket.file])
  // Which start is in flight, by its prompt: only that one spins.
  const [starting, setStarting] = useState<string | null>(null)
  const start = async (prompt: string, failure: string, title?: string) => {
    setStarting(prompt)
    await run(() => (title !== undefined ? host.startSession(projectId, prompt, { title }) : host.startSession(projectId, prompt)), failure)
    setStarting(null)
  }
  // The other tab is a page of the same ticket: a return from it goes where this one came from.
  const openTab = (path: string[]) => host.openPage('tickets', path, projectId, { beside: true })
  const tabPath = (name: 'ticket' | 'plan') => (name === 'ticket' ? [ticket.file] : [ticket.file, 'plan'])
  const more = onEdit ? [{ label: 'Edit ticket', Icon: Pencil, onSelect: onEdit }] : []
  const priority = parsePriority(ticket.priority)
  const stage = ticketStage(ticket)

  return (
    <div>
      <h1 ref={title} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none max-md:text-xl" title={ticket.file}>
        {ticket.title}
      </h1>
      {/* A closed ticket says so under its title on every screen, with the pull request that closed it. */}
      {ticket.closed ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Closed{ticket.closed.on && <> <span title={closedDay(ticket.closed.on)}>{closedAge(ticket.closed.on)}</span></>}
          {ticket.pr && (
            <>
              {' by '}
              <PrLinkTo pr={ticket.pr} />
            </>
          )}
        </p>
      ) : (
      /* What decides the next step, under the title where the facts are not beside it. */
      <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground lg:hidden">
        {priority !== undefined && (
          <>
            <span className="font-medium tabular-nums">P{priority}</span>
            <span aria-hidden className="text-faint-foreground">·</span>
          </>
        )}
        <span>{STAGE_LABEL[stage]}</span>
      </p>
      )}
      {(offered || claimed || more.length > 0) && (
        <PagePresses className="mt-6 flex flex-wrap items-center gap-2 max-md:mt-4">
          {/* A ticket in review, waiting or claimed is never handed to an agent: a claimed one offers its release. */}
          {offered && (
            <TicketStartActions
              projectId={projectId}
              ticket={ticket}
              busy={busy}
              starting={starting}
              onStart={(prompt, failure, title) => void start(prompt, failure, title)}
              onConfigure={prompt => host.configureSession(projectId, prompt)}
            />
          )}
          {claimed && (
            <Button variant="secondary" disabled={busy || down} onClick={() => (working ? setAsking(true) : void release())}>
              <LockOpen className="size-4" aria-hidden /> Release the claim
            </Button>
          )}
          {more.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" className={cn('text-muted-foreground', !offered && !claimed && '-ml-2')} />}>
                <MoreHorizontal className="size-4" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {more.map(item => (
                  <DropdownMenuItem key={item.label} onClick={item.onSelect} disabled={busy || down}>
                    <item.Icon className="size-4 text-muted-foreground" aria-hidden /> {item.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </PagePresses>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="An agent is working on this ticket. Release it anyway?"
        // A session's name is not a sentence's start: it may begin in lowercase, and with a colon in it.
        body={`${holder ? `Session “${holder}”` : 'The agent'} keeps working, so a second agent may start on the same ticket.`}
        confirmLabel="Release"
        confirmBusyLabel="Releasing…"
        onConfirm={async () => {
          const outcome = await releaseClaim(host, projectId, ticket.file)
          if (!outcome.ok) throw new Error(outcome.error)
        }}
        onSuccess={lifted}
        fallbackError="Could not release the claim."
      />
      {error && <p role="alert" className="mt-2 text-xs text-danger"><CodeWords text={error} /></p>}
      {/* The ticket's two pages, as tabs: what it asks, and how it will be done. */}
      <div role="tablist" className="mt-6 mb-6 flex gap-6 border-b border-hairline text-sm">
        {(['ticket', 'plan'] as const).map(name => (
          <a
            key={name}
            // Each a link to its page: a Ctrl+click opens it in a new tab.
            href={host.pageHref('tickets', tabPath(name), projectId)}
            role="tab"
            aria-selected={tab === name}
            // A plan not written yet is said, not drawn.
            aria-label={name === 'plan' && !ticket.planned ? 'Plan, none yet' : undefined}
            onClick={inPlace(() => tab !== name && openTab(tabPath(name)))}
            className={cn(
              'focus-ring -mb-px flex h-9 items-center rounded-t-sm border-b-2 font-medium transition-colors max-md:h-11',
              tab === name ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground pointer-fine:hover:text-foreground',
            )}
          >
            {name === 'ticket' ? 'Ticket' : 'Plan'}
          </a>
        ))}
      </div>
    </div>
  )
}

/** What is known of a ticket, one fact a line, then the sessions that planned and worked it. */
export function TicketFacts({
  projectId,
  ticket,
  holderStatus,
  sessions,
}: {
  projectId: string
  ticket: WorkspaceTicketDetail
  holderStatus?: string | undefined
  sessions: readonly TicketSession[]
}) {
  const host = useModuleHost()
  const priority = parsePriority(ticket.priority)
  const holder = ticket.lockedBySession?.name ?? ticket.lockedBy
  const withStatus = { ...ticket, ...(holderStatus !== undefined ? { holderStatus } : {}) }
  return (
    <aside aria-label="About this ticket" className="text-sm">
      <dl>
        {/* Priority and stage stand under the title where the facts are under the text. */}
        {priority !== undefined && (
          <Fact name="Priority" wide>
            <PriorityBadge priority={priority} className={cn(priority === 10 && 'text-danger')} />
          </Fact>
        )}
        <Fact name="Stage" wide>
          <StageWord ticket={withStatus} />
        </Fact>
        {ticket.locked && holder && (
          <Fact name="Claimed by">
            {ticket.lockedBySession ? (
              <a
                href={host.sessionHref(projectId, ticket.lockedBySession.id)}
                className="focus-ring min-w-0 truncate rounded-sm text-left pointer-fine:hover:underline"
                onClick={inPlace(() => host.openSession(projectId, ticket.lockedBySession!.id))}
              >
                {holder}
              </a>
            ) : (
              <span className="min-w-0 truncate">{holder}</span>
            )}
            {/* A session at it is said by the stage's pulsing mark; one that ended is said here. */}
            {holderStatus !== undefined && claimState(holderStatus) !== 'working' && <span className="text-faint-foreground">{claimStanding(holderStatus)}</span>}
          </Fact>
        )}
        {ticket.closed?.on && (
          <Fact name="Closed">
            <span title={closedDay(ticket.closed.on)}>{closedAge(ticket.closed.on)}</span>
          </Fact>
        )}
        {ticket.pr && (
          <Fact name={ticket.closed ? 'Pull request' : 'In review'}>
            <PrLinkTo pr={ticket.pr} />
          </Fact>
        )}
        {/* A closed ticket waits on nothing, whatever its `Waiting:` line still says (#2630). */}
        {ticket.waiting && !ticket.closed && (
          <Fact name="Waiting on">
            <InlineMarkdown text={ticket.waiting} />
          </Fact>
        )}
        {ticket.topics && ticket.topics.length > 0 && (
          <Fact name="Topics">
            {ticket.topics.map(topic => (
              <Badge key={topic}>{topic}</Badge>
            ))}
          </Fact>
        )}
        {ticket.issue && (
          <Fact name="Issue">
            <a href={ticket.issue.url} target="_blank" rel="noreferrer" className="focus-ring rounded-sm pointer-fine:hover:underline">
              {ticket.issue.label}
            </a>
          </Fact>
        )}
        {ticket.effort !== undefined && <Fact name="Effort">{ticket.effort}/10</Fact>}
        {ticket.uncertainty !== undefined && <Fact name="Uncertainty">{ticket.uncertainty}/10</Fact>}
        {ticket.outdated && (
          <Fact name="Plan">
            <span className="text-warning">Outdated</span>
          </Fact>
        )}
        <Fact name="Opened">
          <span title={ticketDay(ticket)}>{ticketAge(ticket)}</span>
        </Fact>
        <Fact name="File" under>
          {/* One line under its name, so its date never breaks across two; cut in its middle only where even that is narrow, its ending whole; whole under the pointer. */}
          <span title={`${TICKETS_DIR}/${ticket.file}`} className="flex min-w-0 font-mono text-xs text-muted-foreground">
            <MiddleCut text={`${TICKETS_DIR}/${ticket.file}`} />
          </span>
        </Fact>
      </dl>
      {sessions.length > 0 && (
        <div className="mt-4 border-t border-hairline pt-4">
          <h2 className="mb-2 text-xs font-medium text-faint-foreground">Sessions on this ticket</h2>
          <TicketSessions sessions={sessions} planned={Boolean(ticket.planned)} hrefOf={sessionId => host.sessionHref(projectId, sessionId)} onOpen={sessionId => host.openSession(projectId, sessionId)} />
        </div>
      )}
    </aside>
  )
}

/** A ticket's pull request, opening on the host where its `PR:` line links it; its text alone where the line names it bare. */
function PrLinkTo({ pr }: { pr: NonNullable<WorkspaceTicketDetail['pr']> }) {
  if (!pr.url) return <span>{pr.label}</span>
  return (
    <a href={pr.url} target="_blank" rel="noreferrer" className="focus-ring rounded-sm text-info pointer-fine:hover:underline">
      {pr.label}
    </a>
  )
}

/** One fact of the side list: its name in a column of its own, its value beside it, or `under` it where the value needs the list's width. `wide`: said under the title on a narrow screen instead. */
function Fact({ name, wide = false, under = false, children }: { name: string; wide?: boolean; under?: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex gap-2 py-1.5', under ? 'flex-col gap-1' : 'items-baseline', wide && 'max-lg:hidden')}>
      <dt className="w-20 shrink-0 text-faint-foreground">{name}</dt>
      <dd className="flex min-w-0 flex-wrap items-baseline gap-1">{children}</dd>
    </div>
  )
}
