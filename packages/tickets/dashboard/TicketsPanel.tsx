import { useState } from 'react'
import { Plus } from 'lucide-react'
import { CodeWords,
  Badge,
  Button,
  ButtonLink,
  Checkbox,
  Empty,
  Panel,
  PanelGroup,
  PanelRow,
  cn,
  formatDateTime,
  formatRelative,
  inPlace,
  useAction,
  useIsMobile,
  useIsNarrow,
  rpcClient,
  useLoaded,
  useModuleHost,
} from '@openagt/ui/module'
import { NEW_TICKET, UPDATE_TICKETS_PROMPT, heldBack, type TicketsMeta } from '../src/module.js'
import { QueuedMark, TicketStartActions, useQueuedAsk } from './TicketStartActions.js'
import { UpdateTicketsButton } from './UpdateTicketsButton.js'
import type { WorkspaceTicket } from './lib/types.js'
import type { TicketsLayout } from './lib/ticket-filter.js'
import { STAGE_LABEL, STAGE_ORDER, ticketStage, type TicketStageId } from './lib/ticket-stage.js'
import { Priority, QUIET_PRESS, StageWord, claimSaid } from './TicketMarks.js'
import { TicketBoard } from './TicketBoard.js'
import { ticketAge, ticketDay } from './lib/ticket-date.js'

/** The stages whose word carries a mark: inside their own group the row keeps both, the mark never without its word. */
const MARKED: readonly TicketStageId[] = ['claimed', 'waiting']

/** A ticket of a list, with the project it is in: where its next step starts and where it opens. */
export interface ListedTicket {
  projectId: string
  /** Said on its row where the list spans projects. */
  projectName?: string | undefined
  ticket: WorkspaceTicket
}

/** What every row of a list shares: the selection, the start in flight, and where a row goes. */
export interface RowsProps {
  busy: boolean
  /** The start in flight, by its project and prompt: only that row's press spins. */
  starting: { projectId: string; prompt: string } | null
  /** Whether a row is ticked; none where the page has no selection. */
  isSelected?: ((row: ListedTicket) => boolean) | undefined
  onToggleSelect?: ((row: ListedTicket) => void) | undefined
  onOpen: (row: ListedTicket) => void
  onStart: (row: ListedTicket, prompt: string, failure: string, title?: string) => void
  onConfigure: (row: ListedTicket, prompt: string) => void
  /** Adds a row's topic to the filters (#1144). */
  onTopic?: ((topic: string) => void) | undefined
  /** Narrows the list to claimed tickets: a claim by none of the project's sessions (#1144). */
  onClaimed?: (() => void) | undefined
}

/** Tickets as one card, or where they stand in more than one stage, a card per stage in the order agents take them, however few they are. */
export function TicketRows({ rows, ...props }: RowsProps & { rows: readonly ListedTicket[] }) {
  const stages = STAGE_ORDER.map(stage => ({ stage, rows: rows.filter(row => ticketStage(row.ticket) === stage) })).filter(part => part.rows.length > 0)
  const row = (listed: ListedTicket, showStage: boolean) => (
    <TicketRow key={`${listed.projectId}/${listed.ticket.file}`} listed={listed} showStage={showStage} {...props} />
  )
  if (stages.length < 2) return <Panel aria-label="Tickets">{rows.map(listed => row(listed, true))}</Panel>
  return (
    <div className="space-y-8">
      {stages.map(part => (
        <PanelGroup key={part.stage} title={STAGE_LABEL[part.stage]}>
          {part.rows.map(listed => row(listed, MARKED.includes(part.stage)))}
        </PanelGroup>
      ))}
    </div>
  )
}

/** One ticket as a row, its next step after its facts. */
function TicketRow({ listed, showStage, busy, starting, isSelected, onToggleSelect, onOpen, onStart, onConfigure, onTopic, onClaimed }: RowsProps & {
  listed: ListedTicket
  /** Said on the row: not where the row's part is named by its stage, unless its word carries a mark. */
  showStage: boolean
}) {
  const host = useModuleHost()
  const phone = useIsMobile()
  // Its facts go under its title, which keeps the row's width beside its next step.
  const narrow = useIsNarrow()
  const { projectId, projectName, ticket } = listed
  const selected = isSelected?.(listed) ?? false
  // A ticket in review, waiting or claimed is not handed to an agent: its row offers no next step, only what is queued for it.
  const offered = !heldBack(ticket) && !ticket.locked
  const stage = <StageWord ticket={ticket} standing />
  const holder = ticket.lockedBySession?.name ?? ticket.lockedBy
  // Its next step on the queue: said beside a held row's stage, and on a phone, where no row offers its menu, on every row.
  const queued = useQueuedAsk(projectId, ticket)
  const said = claimSaid(ticket)
  // A claim by one of the project's sessions opens that session (#1748), a link to it; any other narrows the list to claimed (#1144).
  const session = ticket.lockedBySession
  const claimLabel = holder ? `Claimed by ${holder}${said !== holder ? `: ${said.toLowerCase()}` : ''}` : 'Claimed'
  const stagePress = ticket.locked && session ? (
    <a
      href={host.sessionHref(projectId, session.id)}
      aria-label={claimLabel}
      title={`Claimed by ${holder}: open the session`}
      onClick={inPlace(() => host.openSession(projectId, session.id))}
      className={cn(QUIET_PRESS, '-mx-1 min-w-0 px-1')}
    >
      {stage}
    </a>
  ) : ticket.locked && onClaimed ? (
    <button type="button" aria-label={claimLabel} title={`Claimed${holder ? ` by ${holder}` : ''}: show the claimed tickets`} onClick={onClaimed} className={cn(QUIET_PRESS, '-mx-1 min-w-0 px-1')}>
      {stage}
    </button>
  ) : (
    stage
  )
  const startProps = {
    projectId,
    ticket,
    busy,
    starting: starting?.projectId === projectId ? starting.prompt : null,
    onStart: (prompt: string, failure: string, title?: string) => onStart(listed, prompt, failure, title),
    onConfigure: (prompt: string) => onConfigure(listed, prompt),
  }
  return (
    <PanelRow
      className={cn(selected && 'bg-foreground/6 before:opacity-0 [&+li]:before:opacity-0')}
      state={
        onToggleSelect && (
          <Checkbox
            checked={selected}
            onCheckedChange={() => onToggleSelect(listed)}
            aria-label={`Select ${ticket.title}`}
            className="z-10"
          />
        )
      }
      // Every row holds the priority's column, one with none too, so the titles are one column in
      // every list, as the rows that wait for the read hold it.
      before={<Priority value={ticket.priority} />}
      title={ticket.title}
      href={host.pageHref('tickets', [ticket.file], projectId)}
      onClick={() => onOpen(listed)}
      meta={narrow ? [projectName, showStage && (phone ? stage : stagePress), queued && (phone || !offered) && <QueuedMark />, !phone && <span title={ticketDay(ticket)}>{ticketAge(ticket)}</span>] : []}
      fact={
        narrow ? undefined : (
          <span className="flex items-center gap-3">
            {projectName && <span title={projectName} className="max-w-32 truncate">{projectName}</span>}
            {ticket.topics && ticket.topics.length > 0 && (
              <span className="flex items-center gap-2">
                {ticket.topics.map(topic =>
                  onTopic ? (
                    <button key={topic} type="button" title={`Filter by ${topic}`} onClick={() => onTopic(topic)} className={cn(QUIET_PRESS, 'rounded-full')}>
                      <Badge className="transition-colors">{topic}</Badge>
                    </button>
                  ) : (
                    <Badge key={topic}>{topic}</Badge>
                  ),
                )}
              </span>
            )}
            {/* A ticket no agent is handed now offers no next step, only what is queued for it. */}
            {!offered && queued && <QueuedMark />}
            {showStage && (
              <span className="flex w-36">
                {stagePress}
              </span>
            )}
            <span className="w-16 text-right tabular-nums" title={ticketDay(ticket)}>
              {ticketAge(ticket).replace(/ ago$/, '')}
            </span>
          </span>
        )
      }
      actions={
        offered && !phone ? (
          <span className="flex items-center gap-2">
            <TicketStartActions compact {...startProps} />
          </span>
        ) : undefined
      }
    />
  )
}

/** One project's tickets, or every project's: as rows or on a board, or why there are none. */
export function TicketsPanel({
  projectId,
  rows,
  layout = 'list',
  error,
  hiddenByFilter = 0,
  onClearFilters,
  ...props
}: RowsProps & {
  projectId: string
  rows: readonly ListedTicket[]
  layout?: TicketsLayout
  /** Why the project's tickets could not be read. */
  error?: string | undefined
  /** How many of the project's tickets the filters hide: none shown then reads as filtered, not as an empty backlog. */
  hiddenByFilter?: number
  onClearFilters?: (() => void) | undefined
}) {
  if (error !== undefined)
    return (
      <p role="alert" className="text-sm text-danger">
        Could not read the tickets: <CodeWords text={error} />
      </p>
    )
  if (rows.length === 0 && hiddenByFilter > 0)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <p className="text-muted-foreground">
          {hiddenByFilter} ticket{hiddenByFilter === 1 ? '' : 's'} hidden by the filters.
        </p>
        {onClearFilters && (
          <Button variant="secondary" onClick={onClearFilters}>
            Clear filters
          </Button>
        )}
      </div>
    )
  if (rows.length === 0)
    return (
      <Empty title="No tickets yet.">Import your open issues with Update tickets, or write one with New ticket.</Empty>
    )
  return layout === 'board' ? <TicketBoard rows={rows} {...props} /> : <TicketRows rows={rows} {...props} />
}

/** When `tickets/` last caught up with the issue tracker, from the server part's `meta`; none until it is read, nor when it cannot be; nothing is read for no project. */
export function useTicketsMeta(projectId: string | null): TicketsMeta | undefined {
  const host = useModuleHost()
  const server = rpcClient<typeof import('../src/server.js')>(host)
  return useLoaded<TicketsMeta | undefined>(projectId ? () => server.meta(projectId, {}) : null, undefined, [projectId])
}

/**
 * A project's presses at a head's right: when its tickets were last updated, then "Update tickets", the one
 * button every surface that offers the update draws, its menu setting the session up before it starts; then a
 * new ticket.
 */
export function ProjectTicketsPresses({ projectId, primary = true }: { projectId: string; /** New ticket is the head's primary. */ primary?: boolean }) {
  const host = useModuleHost()
  const meta = useTicketsMeta(projectId)
  const { busy, error, run } = useAction()
  const [starting, setStarting] = useState(false)
  const update = async () => {
    setStarting(true)
    await run(() => host.startSession(projectId, UPDATE_TICKETS_PROMPT), 'Could not start an agent.')
    setStarting(false)
  }
  return (
    <>
      {error && (
        <span role="alert" className="text-xs text-danger">
          <CodeWords text={error} />
        </span>
      )}
      {/* On a phone the stamp gives way, so the update and New ticket keep one line. */}
      {meta && (
        <span title={meta.lastImportedAt ? `Updated from the issue tracker ${formatDateTime(meta.lastImportedAt)}` : 'Never updated from the issue tracker'} className="text-sm text-faint-foreground max-md:hidden">
          {meta.lastImportedAt ? `Updated ${formatRelative(meta.lastImportedAt)}` : 'Never updated'}
        </span>
      )}
      <UpdateTicketsButton
        variant="secondary"
        busy={busy || starting}
        onStart={() => void update()}
        onConfigure={() => host.configureSession(projectId, UPDATE_TICKETS_PROMPT)}
        lastImportedAt={meta?.lastImportedAt}
      />
      <ButtonLink variant={primary ? 'default' : 'secondary'} href={host.pageHref('tickets', [NEW_TICKET], projectId)} onGo={() => host.openPage('tickets', [NEW_TICKET], projectId)}>
        <Plus className="size-4" aria-hidden /> New ticket
      </ButtonLink>
    </>
  )
}
