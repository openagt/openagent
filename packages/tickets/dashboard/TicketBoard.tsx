import { useId, useState, type DragEvent, type ReactNode } from 'react'
import { Badge, cn, inPlace, useModuleHost } from '@openagt/ui/module'
import { QueuedMark, TicketStartActions, useQueuedAsk, workStart } from './TicketStartActions.js'
import { Priority, StageWord } from './TicketMarks.js'
import type { ListedTicket, RowsProps } from './TicketsPanel.js'
import { BOARD_ORDER, STAGE_LABEL, ticketStage, type TicketStageId } from './lib/ticket-stage.js'
import { ticketAge, ticketDay } from './lib/ticket-date.js'

/** Each stage's shade, from the theme's status colours: its column's tint and edge, and its name's dot. */
const SHADE: Record<TicketStageId, { column: string; dot: string }> = {
  unplanned: { column: 'border-foreground/10 bg-foreground/[0.025] dark:bg-foreground/[0.04]', dot: 'bg-faint-foreground' },
  planned: { column: 'border-success/20 bg-success/[0.045] dark:border-success/25 dark:bg-success/10', dot: 'bg-success' },
  claimed: { column: 'border-info/20 bg-info/[0.045] dark:border-info/25 dark:bg-info/10', dot: 'bg-info' },
  'in-review': { column: 'border-merged/20 bg-merged/[0.045] dark:border-merged/25 dark:bg-merged/10', dot: 'bg-merged' },
  waiting: { column: 'border-warning/20 bg-warning/[0.045] dark:border-warning/25 dark:bg-warning/10', dot: 'bg-warning' },
}

/**
 * The tickets as a board: a column per stage, the way a ticket goes, and a card per ticket in the
 * page's sort. A planned card starts its work as its row does, by its Start press, or dragged into
 * Claimed; no other move means anything, so no other column takes a card. Where the page is
 * narrower than the columns, they scroll sideways.
 */
export function TicketBoard({ rows, ...props }: RowsProps & { rows: readonly ListedTicket[] }) {
  const [dragged, setDragged] = useState<ListedTicket | null>(null)
  const [aimed, setAimed] = useState(false)
  const endDrag = () => {
    setDragged(null)
    setAimed(false)
  }
  const start = (listed: ListedTicket) => {
    const { prompt, failure } = workStart(listed.ticket.file)
    props.onStart(listed, prompt, failure)
  }
  // Claimed takes a planned card; no other column takes any.
  const dropInto = (stage: TicketStageId) =>
    stage === 'claimed' && dragged !== null
      ? {
          onDragOver: (event: DragEvent) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setAimed(true)
          },
          onDragLeave: (event: DragEvent) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAimed(false)
          },
          onDrop: (event: DragEvent) => {
            event.preventDefault()
            start(dragged)
            endDrag()
          },
        }
      : {}
  return (
    <div className="flex snap-x items-stretch gap-3 overflow-x-auto pb-3">
      {BOARD_ORDER.map(stage => (
        <Column key={stage} stage={stage} rows={rows.filter(row => ticketStage(row.ticket) === stage)} target={stage === 'claimed' && dragged !== null} aimed={aimed} {...dropInto(stage)}>
          {listed => (
            <Card
              key={`${listed.projectId}/${listed.ticket.file}`}
              listed={listed}
              dragged={dragged === listed}
              onDragStart={stage === 'planned' && !props.busy ? () => setDragged(listed) : undefined}
              onDragEnd={endDrag}
              {...props}
            />
          )}
        </Column>
      ))}
    </div>
  )
}

/** A stage's column: its name, its count, its cards; where a planned card can be dropped, ringed while one is dragged. */
function Column({
  stage,
  rows,
  target,
  aimed,
  children,
  ...drop
}: {
  stage: TicketStageId
  rows: readonly ListedTicket[]
  /** A card dragged now can be dropped here. */
  target: boolean
  /** It is over this column. */
  aimed: boolean
  children: (listed: ListedTicket) => ReactNode
  onDragOver?: (event: DragEvent) => void
  onDragLeave?: (event: DragEvent) => void
  onDrop?: (event: DragEvent) => void
}) {
  const heading = useId()
  return (
    <section
      aria-labelledby={heading}
      {...drop}
      className={cn(
        // As wide as the page lets them be, 256 at least; on a phone most of its width, the next one showing at its edge.
        'flex min-h-64 min-w-64 flex-1 snap-start flex-col gap-2 rounded-lg border p-2 transition-[background-color,box-shadow] max-md:min-w-[80cqw]',
        SHADE[stage].column,
        target && 'ring-2 ring-info/30 ring-inset',
        target && aimed && 'bg-info/10 ring-info/60 dark:bg-info/20',
      )}
    >
      <div className="flex h-8 items-center gap-2 px-0.5">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', SHADE[stage].dot)} />
        <h3 id={heading} className="truncate text-sm font-semibold">
          {STAGE_LABEL[stage]}
        </h3>{' '}
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-hairline bg-card px-1 text-xs font-medium tabular-nums text-muted-foreground">{rows.length}</span>
      </div>
      {target && (
        <p className="rounded-md border border-dashed border-info/50 px-3 py-4 text-center text-xs text-info">Drop to start an agent on it</p>
      )}
      {rows.length > 0 ? (
        <ul aria-labelledby={heading} className="flex flex-col gap-2">
          {rows.map(children)}
        </ul>
      ) : (
        !target && <p className="px-1 py-6 text-center text-xs text-faint-foreground">No tickets</p>
      )}
    </section>
  )
}

/** One ticket as a card: its priority and topics, its name (the ticket's page), then how it stands and its age; a planned one's Start. */
function Card({
  listed,
  dragged,
  onDragStart,
  onDragEnd,
  onStart,
  busy,
  starting,
  onOpen,
  onConfigure,
}: RowsProps & {
  listed: ListedTicket
  dragged: boolean
  /** It can be dragged: a planned card, into Claimed. */
  onDragStart: (() => void) | undefined
  onDragEnd: () => void
}) {
  const host = useModuleHost()
  const { projectId, projectName, ticket } = listed
  const stage = ticketStage(ticket)
  const queued = useQueuedAsk(projectId, ticket)
  const topics = ticket.topics ?? []
  const said = stage === 'waiting' ? ticket.waiting : stage === 'in-review' ? ticket.pr?.label : undefined
  return (
    <li
      draggable={onDragStart !== undefined}
      onDragStart={
        onDragStart &&
        (event => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', ticket.title)
          onDragStart()
        })
      }
      onDragEnd={onDragEnd}
      className={cn(
        'group/card relative flex flex-col gap-2 rounded-md border border-hairline bg-card p-3 text-sm shadow-sm transition-[border-color,box-shadow,opacity]',
        'pointer-fine:hover:border-foreground/20 has-[[data-cover]:focus-visible]:ring-2 has-[[data-cover]:focus-visible]:ring-focus',
        onDragStart && 'cursor-grab active:cursor-grabbing',
        dragged && 'opacity-40',
      )}
    >
      {(ticket.priority !== undefined || topics.length > 0 || projectName) && (
        <div className="flex h-5 min-w-0 items-center gap-1.5 text-xs text-faint-foreground">
          <Priority value={ticket.priority} className="w-auto text-left" />
          {topics.length > 0 && (
            <span className="flex min-w-0 gap-1 overflow-hidden">
              {topics.map(topic => (
                <Badge key={topic} className="shrink-0">
                  {topic}
                </Badge>
              ))}
            </span>
          )}
          {projectName && <span className="ml-auto max-w-32 shrink-0 truncate">{projectName}</span>}
        </div>
      )}
      <a
        data-cover
        href={host.pageHref('tickets', [ticket.file], projectId)}
        draggable={false}
        onClick={inPlace(() => onOpen(listed))}
        className="line-clamp-3 font-medium leading-5 outline-none after:absolute after:inset-0 after:rounded-md"
      >
        {ticket.title}
      </a>
      <div className="flex min-h-7 min-w-0 items-center gap-2 text-xs text-faint-foreground">
        {stage === 'claimed' ? (
          <StageWord ticket={ticket} standing />
        ) : (
          said !== undefined && (
            <span className="line-clamp-2 min-w-0" title={said}>
              {said}
            </span>
          )
        )}
        {stage !== 'planned' && queued && <QueuedMark />}
        <span className="ml-auto shrink-0 tabular-nums" title={ticketDay(ticket)}>
          {ticketAge(ticket).replace(/ ago$/, '')}
        </span>
        {stage === 'planned' && (
          // Over the card's link, so a press starts and does not open the ticket.
          <span className="relative z-10 -my-1 -mr-1.5 flex items-center gap-2">
            <TicketStartActions
              compact
              projectId={projectId}
              ticket={ticket}
              busy={busy}
              starting={starting?.projectId === projectId ? starting.prompt : null}
              onStart={(prompt, failure) => onStart(listed, prompt, failure)}
              onConfigure={prompt => onConfigure(listed, prompt)}
            />
          </span>
        )}
      </div>
    </li>
  )
}
