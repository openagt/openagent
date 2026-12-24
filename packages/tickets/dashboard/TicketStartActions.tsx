import { useEffect, useState } from 'react'
import { Check, ClipboardPlus, ListPlus, Play } from 'lucide-react'
import { Button, cn, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/util-ui-elements'
import { StartAgentButton, useLinkActions, type StartMenuItem } from '@openagt/ui/module'
import { planLink, planTicketPrompt, ticketLink, ticketRunName, workOnTicketPrompt } from '../src/module.js'

/**
 * A ticket's next step, now or later, wherever the ticket is shown: with no plan yet, its plan is
 * written now or queued; with one, the work is started now or queued. "Now" starts an agent;
 * "later" hands the same ask to the installed modules' link actions — "Add to queue" when the
 * project has a queue package — and offers nothing without one. On the page its press says what it
 * queues after the module's own verb, as the selection's do: "Add to queue: plan", "Add to queue: work". One button, the step now, the rest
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
  ticket: { file: string; title: string; planned?: boolean | undefined; priority?: string | undefined }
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
  const targets = [{ projectId, links: [nextAsk(ticket)] }]
  const { actions, run } = useLinkActions([projectId], targets)
  // What the menu's queue item did, until the ask changes (a plan queued, then written, is a new ask).
  const [queued, setQueued] = useState<'running' | 'done' | { error: string } | null>(null)
  useEffect(() => setQueued(null), [step.prompt])
  const queue = async (key: string) => {
    setQueued('running')
    const result = await run(key, targets)
    setQueued(result.ok ? 'done' : { error: result.error })
  }
  // Queued here, or read as queued already (an entry on the queue for this ask).
  const isQueued = queued === 'done' || actions.some(action => action.done)
  const failed = queued !== null && typeof queued === 'object' ? queued.error : null
  // On a row the queue is in the start's menu; on the page it is a press of its own beside it.
  const moreItems: StartMenuItem[] = compact
    ? actions.map(action => ({
        // The module's own name for the act: the menu it is in says plan or work.
        label: queued === 'done' || action.done ? (action.doneLabel ?? action.label) : action.label,
        description: step.laterSays,
        disabled: queued === 'running' || queued === 'done' || action.done,
        onSelect: () => void queue(action.key),
      }))
    : []
  return (
    <>
      {compact && isQueued && <QueuedMark />}
      {compact && failed !== null && (
        <span role="alert" title={failed} className="text-xs text-danger">
          Not queued
        </span>
      )}
      {/* The page's one primary press; on a list's row, a ghost press among many rows. */}
      <StartAgentButton
        variant={compact ? 'ghost' : 'default'}
        size={compact ? 'sm' : 'default'}
        icon={<step.Icon className="size-4" aria-hidden />}
        label={step.now}
        menuAriaLabel={step.menu}
        tooltip={step.tooltip}
        busy={busy}
        starting={starting === step.prompt}
        prompt={step.prompt}
        configureDescription={step.configure}
        onStart={() => onStart(step.prompt, step.failure, step.title)}
        onConfigure={() => onConfigure(step.prompt)}
        moreItems={moreItems}
      />
      {!compact &&
        actions.map(action => {
          const done = queued === 'done' || action.done
          return (
            <Tooltip key={action.key}>
              <TooltipTrigger
                render={<Button variant="secondary" loading={queued === 'running'} aria-disabled={done || undefined} onClick={() => !done && void queue(action.key)} className={cn(done && 'text-muted-foreground')} />}
              >
                {done ? <Check className="size-4" aria-hidden /> : <ListPlus className="size-4" aria-hidden />}
                {`${done ? (action.doneLabel ?? 'Queued') : action.label}: ${step.queues}`}
              </TooltipTrigger>
              <TooltipContent>{done ? 'It is on the queue.' : step.laterSays}</TooltipContent>
            </Tooltip>
          )
        })}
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
function nextAsk(ticket: { file: string; title: string; planned?: boolean | undefined; priority?: string | undefined }) {
  return ticket.planned ? ticketLink(ticket) : planLink(ticket)
}

/** Whether the module that queues reads a ticket's next step as on the queue already. */
export function useQueuedAsk(projectId: string, ticket: { file: string; title: string; planned?: boolean | undefined; priority?: string | undefined }): boolean {
  return useLinkActions([projectId], [{ projectId, links: [nextAsk(ticket)] }]).actions.some(action => action.done)
}

/** "✓ Queued": a ticket's next step is on the queue. */
export function QueuedMark() {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      <Check className="size-3.5" aria-hidden /> Queued
    </span>
  )
}
