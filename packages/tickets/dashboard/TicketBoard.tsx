import { useId, useState, type DragEvent, type ReactNode } from 'react'
import { Badge, cn, inPlace } from '@openagt/util-ui-elements'
import { useModuleHost } from '@openagt/ui/module'
import { QueuedMark, TicketStartActions, useQueuedAsk, workStart } from './TicketStartActions.js'
import { Priority, StageWord } from './TicketMarks.js'
import type { ListedTicket, RowsProps } from './TicketsPanel.js'
import { BOARD_ORDER, STAGE_LABEL, ticketStage, type TicketStageId } from './lib/ticket-stage.js'
import { ticketAge, ticketDay } from './lib/ticket-date.js'

/** Each stage's colour, from the theme's status colours: the dot before its column's name, and nowhere else. */
const DOT: Record<TicketStageId, string> = {
  unplanned: 'bg-faint-foreground',
  planned: 'bg-success',
  claimed: 'bg-info',
  closed: 'bg-faint-foreground',
  'in-review': 'bg-merged',
  waiting: 'bg-warning',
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
    const { prompt, failure, title } = workStart(listed.ticket)
    props.onStart(listed, prompt, failure, title)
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
    <div className="flex snap-x items-stretch gap-4 overflow-x-auto pb-3">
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

/**
 * A stage's column: no box, only its head (its dot, its name, its count) and its cards under it. Where a
 * planned card can be dropped, the place it lands is drawn while one is dragged; the column's whole height takes it.
 */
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
        'flex min-h-64 snap-start flex-col gap-3',
        // A column with cards is as wide as the page lets it be, 208 at least, so five stand side by side from a 1440 window
        // with the sidebar open; on a phone most of its width, the next one showing at its edge. One with none is only as
        // wide as its head, so the others have its room.
        rows.length > 0 ? 'min-w-52 flex-1 max-md:min-w-[80cqw]' : 'min-w-32 flex-none',
      )}
    >
      <div className="flex h-8 items-center gap-2 px-1">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[stage])} />
        <h3 id={heading} className="truncate text-sm font-semibold">
          {STAGE_LABEL[stage]}
        </h3>{' '}
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-hairline bg-card px-1 text-xs font-medium tabular-nums text-muted-foreground">{rows.length}</span>
      </div>
      {target && (
        <p className={cn('rounded-lg border border-dashed px-4 py-6 text-center text-xs transition-colors', aimed ? 'border-info bg-info/5 text-info' : 'border-hairline-strong text-muted-foreground')}>Drop to start an agent on it</p>
      )}
      {rows.length > 0 ? (
        <ul aria-labelledby={heading} className="flex flex-col gap-3">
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
        // No edge: a surface a step lighter than the page, its corners round, room inside. On light, where the card's
        // white is hardly lighter than the page, the faint lift of what stands on the page; on dark the step is enough.
        'group/card relative flex flex-col gap-3 rounded-lg bg-card p-4 text-sm shadow-sm transition-[background-color,opacity] dark:shadow-none',
        'has-[[data-cover]:focus-visible]:ring-2 has-[[data-cover]:focus-visible]:ring-focus',
        onDragStart && 'cursor-grab active:cursor-grabbing',
        dragged && 'opacity-40',
      )}
    >
      {(ticket.priority !== undefined || topics.length > 0 || projectName) && (
        // The topics wrap onto as many lines as they take, never one cut mid-word; the priority and the project stay on the first.
        <div className="flex min-w-0 items-start gap-1.5 text-xs text-faint-foreground">
          {ticket.priority !== undefined && <Priority value={ticket.priority} className="w-auto shrink-0 text-left leading-5" />}
          {topics.length > 0 && (
            <span className="flex min-w-0 flex-wrap gap-1">
              {topics.map(topic => (
                <Badge key={topic} title={topic} className="max-w-full min-w-0">
                  <span className="truncate">{topic}</span>
                </Badge>
              ))}
            </span>
          )}
          {projectName && <span className="ml-auto max-w-32 shrink-0 truncate leading-5">{projectName}</span>}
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
              onStart={(prompt, failure, title) => onStart(listed, prompt, failure, title)}
              onConfigure={prompt => onConfigure(listed, prompt)}
            />
          </span>
        )}
      </div>
    </li>
  )
}
