import { StateCell, cn } from '@openagt/ui/module'
import { SessionMark } from '@openagt/sessions/parts'
import type { WorkspaceTicket } from './lib/types.js'
import { parsePriority } from './lib/ticket-priority.js'
import { STAGE_LABEL, claimStanding, claimWorking, ticketStage, type TicketStageId } from './lib/ticket-stage.js'

// What says how a ticket stands, wherever it is shown: on a list's row, a board's card, its own page.

/** A ticket's priority as a list says it, "P8": stronger from 7, red at 10, the act-now end of the scale. */
export function Priority({ value, className }: { value: string | undefined; className?: string }) {
  const priority = parsePriority(value)
  return (
    <span
      title={priority === undefined ? undefined : `Priority ${priority}`}
      className={cn('w-6 text-right text-xs font-medium tabular-nums', priority === 10 ? 'text-danger' : priority !== undefined && priority >= 7 ? 'text-muted-foreground' : 'text-faint-foreground', className)}
    >
      {priority === undefined ? '' : `P${priority}`}
    </span>
  )
}

/** A press inside a row: above its link, quiet until a fine pointer is on it. */
export const QUIET_PRESS = 'focus-ring relative z-10 rounded-sm pointer-fine:hover:*:text-foreground'

/**
 * Where a ticket stands, in a word of one size, what it waits on in a tooltip. A claim's mark is
 * its session's, and with `standing` (a list's row, where "Claimed" is the group's name or the filter's)
 * its word says how the claim stands too, never by the mark's colour alone ({@link claimSaid}).
 */
export function StageWord({ ticket, standing = false }: { ticket: WorkspaceTicket; standing?: boolean }) {
  const stage: TicketStageId = ticketStage(ticket)
  const holder = ticket.lockedBySession?.name ?? ticket.lockedBy
  const title = stage === 'claimed' ? (holder ? `Claimed by ${holder}` : undefined) : stage === 'waiting' ? `Waiting: ${ticket.waiting}` : stage === 'in-review' && ticket.pr ? `In review: ${ticket.pr.label}` : undefined
  return (
    <span className={cn('flex min-w-0 items-center gap-1', stage === 'claimed' && claimWorking(ticket) && 'text-info')} title={title}>
      {stage === 'claimed' && <ClaimMark ticket={ticket} />}
      {stage === 'waiting' && <StateCell state="waiting" className="size-3" />}
      <span className="min-w-0 truncate">{stage === 'claimed' && standing ? claimSaid(ticket) : STAGE_LABEL[stage]}</span>
    </span>
  )
}

/**
 * How a claim stands, as the ticket's page says it: its session at work or waiting on the person, or
 * the session ended ("Session done"); a claim held by anything but one of the project's sessions, a person or
 * another computer, by its holder's name.
 */
export function claimSaid(ticket: WorkspaceTicket): string {
  const holder = ticket.lockedBySession?.name ?? ticket.lockedBy
  if (!ticket.lockedBySession || ticket.holderStatus === undefined) return holder ?? STAGE_LABEL.claimed
  const said = claimStanding(ticket.holderStatus)
  return said.charAt(0).toUpperCase() + said.slice(1)
}

/**
 * A claim's mark, of the stage marks' one size: the holding session's own while one of the project's
 * sessions holds it (pulsing while it works or waits), a still one for any other holder.
 */
function ClaimMark({ ticket }: { ticket: WorkspaceTicket }) {
  if (!ticket.lockedBySession || ticket.holderStatus === undefined) return <StateCell state="idle" className="size-3" />
  return <SessionMark status={ticket.holderStatus} className="size-3" />
}
