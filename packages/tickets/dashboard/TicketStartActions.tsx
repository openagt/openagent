import { useEffect, useState } from 'react'
import { Check, ClipboardPlus, ListPlus, Play } from 'lucide-react'
import { Button, Tooltip, TooltipContent, TooltipTrigger, cn } from '@openagt/ui/module'
import { useAddToQueue } from './queue/AddToQueue.js'
import { StartAgentButton, type StartMenuItem } from './StartAgentButton.js'
import { planLink, planTicketPrompt, ticketLink, ticketRunName, workOnTicketPrompt } from '../src/module.js'

/**
 * A ticket's next step, now or later, wherever the ticket is shown: with no plan yet, its plan is
 * written now or queued; with one, the work is started now or queued. "Now" starts an agent;
 * "later" puts the same ask on the queue. On the page its press says what it queues, as the selection's do: "Add to queue: plan", "Add to queue: work". One button, the step now, the rest
 * in its menu, so a ticket's actions never crowd it; shorter words on the list's dense rows
 * (`compact`). A ticket no agent is handed now (in review, waiting, claimed) is not offered this: its
 * row says what is queued for it with {@link QueuedMark}.
 */
export function TicketStartActions({
  projectId,
  ticket,
  busy,
  starting = null,
  onStart,
  onConfigure,
  compact = false,
}: {
  projectId: string
  ticket: { file: string; title: string; planned?: boolean | undefined }
  /** A start is in flight on this surface. */
  busy: boolean
  /** The prompt whose start is in flight, if any: only that ask's button spins. */
  starting?: string | null | undefined
  /** Start an agent with the ask; `failure` is what to say when it cannot start, `title` the run's name when the ask's own words make a poor one. */
  onStart: (prompt: string, failure: string, title?: string) => void
  /** The launcher, prefilled with the ask. */
  onConfigure: (prompt: string) => void
  /** The list's rows: a smaller button, shorter words. */
  compact?: boolean | undefined
}) {
  const step = ticket.planned
    ? {
        ...workStart(ticket),
        now: compact ? 'Start' : 'Start work',
        Icon: Play,
        tooltip: 'Starts an agent working on this ticket, from its plan',
        laterSays: 'An agent works on it when the queue reaches it.',
        menu: `Other ways to work on ${ticket.title}`,
        queues: 'work',
        configure: "Opens the launcher with this ticket's prompt, so you can set the model and where it runs.",
      }
    : {
        prompt: planTicketPrompt(ticket.file),
        now: compact ? 'Plan' : 'Plan now',
        Icon: ClipboardPlus,
        tooltip: "Starts an agent writing this ticket's plan",
        laterSays: 'An agent writes the plan when the queue reaches it.',
        menu: `Other ways to plan ${ticket.title}`,
        queues: 'plan',
        configure: 'Opens the launcher with the plan prompt, so you can set the model and where it runs.',
        failure: 'The planning agent could not be started.',
        title: undefined,
      }
  const { done: onQueue, add } = useAddToQueue([{ projectId, links: [nextAsk(ticket)] }])
  // What the menu's queue item did, until the ask changes (a plan queued, then written, is a new ask).
  const [queued, setQueued] = useState<'running' | 'done' | { error: string } | null>(null)
  useEffect(() => setQueued(null), [step.prompt])
  const queue = async () => {
    setQueued('running')
    const result = await add()
    setQueued(result.ok ? 'done' : { error: result.error })
  }
  // Queued here, or read as queued already (an entry on the queue for this ask).
  const isQueued = queued === 'done' || onQueue
  const failed = queued !== null && typeof queued === 'object' ? queued.error : null
  // On a row the queue is in the start's menu; on the page it is a press of its own beside it.
  const moreItems: StartMenuItem[] = compact
    ? [
        {
          label: isQueued ? 'Queued' : 'Add to queue',
          description: step.laterSays,
          disabled: queued === 'running' || isQueued,
          onSelect: () => void queue(),
        },
      ]
    : []
  return (
    <>
      {compact && isQueued && <QueuedMark />}
      {compact && failed !== null && (
        <span role="alert" title={failed} className="text-xs text-danger">
          Not queued
        </span>
      )}
      {/* The page's one primary press; on a list's row, one of the many rows' own. */}
      <StartAgentButton
        variant={compact ? 'secondary' : 'default'}
        size={compact ? 'sm' : 'default'}
        icon={<step.Icon className="size-4" aria-hidden />}
        label={step.now}
        menuAriaLabel={step.menu}
        tooltip={step.tooltip}
        busy={busy}
        starting={starting === step.prompt}
        configureDescription={step.configure}
        onStart={() => onStart(step.prompt, step.failure, step.title)}
        onConfigure={() => onConfigure(step.prompt)}
        moreItems={moreItems}
      />
      {!compact && (
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="secondary" loading={queued === 'running'} aria-disabled={isQueued || undefined} onClick={() => !isQueued && void queue()} className={cn(isQueued && 'text-muted-foreground')} />}
          >
            {isQueued ? <Check className="size-4" aria-hidden /> : <ListPlus className="size-4" aria-hidden />}
            {`${isQueued ? 'Queued' : 'Add to queue'}: ${step.queues}`}
          </TooltipTrigger>
          <TooltipContent>{isQueued ? 'It is on the queue.' : step.laterSays}</TooltipContent>
        </Tooltip>
      )}
      {!compact && failed !== null && (
        <span role="alert" className="text-xs text-danger">
          Not queued: {failed}
        </span>
      )}
    </>
  )
}

/**
 * Starting the work on a planned ticket: its ask, what is said when no agent could be started, and
 * the run's name, the ticket's title ({@link ticketRunName}). Its Start press's, and a board's drop into Claimed.
 */
export function workStart(ticket: { file: string; title: string }): { prompt: string; failure: string; title: string } {
  return { prompt: workOnTicketPrompt(ticket.file), failure: 'The work agent could not be started.', title: ticketRunName(ticket.title) }
}

/** A ticket's next step on the queue: its plan's ask with no plan, the ticket itself with one. */
function nextAsk(ticket: { file: string; title: string; planned?: boolean | undefined }) {
  return ticket.planned ? ticketLink(ticket) : planLink(ticket)
}

/** Whether a ticket's next step is on the queue already. */
export function useQueuedAsk(projectId: string, ticket: { file: string; title: string; planned?: boolean | undefined }): boolean {
  return useAddToQueue([{ projectId, links: [nextAsk(ticket)] }]).done
}

/** "✓ Queued": a ticket's next step is on the queue. */
export function QueuedMark() {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      <Check className="size-3.5" aria-hidden /> Queued
    </span>
  )
}
