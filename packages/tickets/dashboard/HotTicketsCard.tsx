import { useState } from 'react'
import { ArrowUp, Bot, CirclePause, Clock, Ticket, type LucideIcon } from 'lucide-react'
import { Button, ButtonLink, Card, Facts, LinkActions, PageLink, Panel, PanelGroup, PanelNote, Skeleton, Slot, cn, inPlace, runSaid, usePolled, useModuleHost, useOpenAgentDown, type UiCardProps, type UiProject, type ReadState } from '@openagt/ui/module'
import { claimState, heldBack, holderAgent, hotLane, ticketLink, withHolder, type ClaimState, type HotLane } from '../src/module.js'
import { holdingRun } from './lib/holding-run.js'
import { listTickets } from './lib/list.js'
import type { WorkspaceTicket } from './lib/types.js'
import { releaseClaim } from './lib/release.js'
import { priorityTone } from './lib/ticket-priority.js'

// The Overview's hot-tickets card: a cross-project glance at what agents hold, what is flagged
// high priority, and what waits on a person, nothing else. Its data is each project's tickets, read
// through the server part as the page reads them (the list an agent reads), with each claim's
// holder matched to the project's runs the dashboard knows. A row opens the ticket's own page; a
// claim opens the run holding it; beside every row sit the actions the installed modules offer on
// a ticket as a link ("Add to queue" where the project has a queue package), so the card names no
// queue and still leads to one.

/** The card's lanes: a claim, told apart by how its run stands ({@link claimState}), and the card's other two. */
type CardLane = ClaimState | Exclude<HotLane, 'claimed'>

/** One ticket on the card, tagged with its project and lane, and the run holding it when one does. */
interface HotTicket {
  project: UiProject
  lane: CardLane
  ticket: WorkspaceTicket
  /** The run holding it, and how it stands. */
  holder?: { id: string; status: string }
}

/** What one read of every project answered: the hot tickets, and the projects whose tickets could not be read. */
interface Read {
  hot: HotTicket[]
  errors: { project: UiProject; error: string }[]
}

const NOTHING_READ: Read = { hot: [], errors: [] }

/** The kinds of row, in the order the list shows them, each with its heading. */
const LANES: { key: CardLane; heading: string }[] = [
  { key: 'stale', heading: 'Claimed, run stopped' },
  { key: 'working', heading: 'Being worked on' },
  { key: 'high-priority', heading: 'High priority' },
  { key: 'waiting', heading: 'Waiting' },
]

/** How a holder's run ended, as a stale claim's row says it. */
const ENDED: Record<string, string> = { stopped: 'Run stopped', failed: 'Run failed', done: 'Run ended' }

export function HotTicketsCard({ projects }: UiCardProps) {
  const host = useModuleHost()
  const key = projects.map(p => p.id).join(',')
  const { value: read, state, reload } = usePolled<Read>(
    async () => {
      const reads = await Promise.all(
        projects.map(async project => {
          const listed = await listTickets(host, project.id)
          if ('error' in listed) return { project, hot: [], error: listed.error }
          // Only the runs holding a claim, the few this card names, and none when nothing is claimed.
          const holders = listed.tickets.flatMap(ticket => (ticket.locked && ticket.lockedBy !== undefined ? [ticket.lockedBy] : []))
          const agents = holders.length > 0 ? await host.agents(project.id, { ids: holders }).catch(() => []) : []
          const hot: HotTicket[] = []
          for (const ticket of listed.tickets) {
            const hotIn = hotLane(ticket)
            if (!hotIn) continue
            const agent = holderAgent(agents, ticket.lockedBy)
            const lane: CardLane = hotIn === 'claimed' ? claimState(agent?.status) : hotIn
            hot.push({
              project,
              lane,
              ticket: withHolder(ticket, holdingRun(agent)),
              ...(agent ? { holder: { id: agent.id, status: agent.status } } : {}),
            })
          }
          return { project, hot }
        }),
      )
      return {
        hot: reads.flatMap(r => r.hot),
        errors: reads.flatMap(r => (r.error !== undefined ? [{ project: r.project, error: r.error }] : [])),
      }
    },
    NOTHING_READ,
    // A local read per project plus its runs: a glance, not a feed.
    30_000,
    [key],
    // Kept for the next visit: the page opens with the last tickets, faded until they are read again.
    { remember: `tickets:hot:${key}`, stored: true },
  )

  return (
    <PanelGroup bare title="Hot tickets" action={<PageLink href={host.pageHref('tickets')} onOpen={() => host.openPage('tickets')}>Tickets</PageLink>}>
      {state !== 'unknown' && read.hot.length === 0 && read.errors.length === 0 ? (
        // Named lanes, not "no tickets": the list is a shortlist, and its empty state must not
        // claim the backlog is empty when merely nothing qualifies.
        <Panel>
          <PanelNote icon={Ticket}>Nothing claimed, high priority or waiting.</PanelNote>
        </Panel>
      ) : (
        <HotList hot={read.hot} errors={read.errors} state={state} showProject={projects.length > 1} reload={reload} />
      )}
    </PanelGroup>
  )
}

/**
 * The list, as an issue list draws one, on one card: a quiet heading per kind, with how many; under it one row
 * per ticket, whose small icon says the same in its tone and whose title takes the row. Ordered by
 * what needs a person most: a claim held for nobody, then work going on, then what is flagged,
 * then what waits on someone else. A kind with nothing in it has no heading.
 */
function HotList({ hot, errors, state, showProject, reload }: { hot: HotTicket[]; errors: Read['errors']; state: ReadState; showProject: boolean; reload: () => Promise<void> }) {
  const groups = LANES.map(lane => ({ lane, tickets: hot.filter(t => t.lane === lane.key) })).filter(group => group.tickets.length > 0)
  return (
    <>
      {/* Under the heading, with the way out: the read again, at once rather than at the next poll. */}
      {errors.map(({ project, error }) => (
        <div key={project.id} className="mb-2 flex flex-wrap items-center gap-x-2">
          <p role="alert" className="min-w-0 text-sm text-danger">
            Could not read the tickets of {project.name}: {error}
          </p>
          <Button variant="ghost" size="sm" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      ))}
      <Slot
        of={{ state, value: hot }}
        // While they are read, the card as one kind of one ticket stands: its kind's line, then the ticket's row, each a
        // bar centred on its line, so the shapes stand 16 in from the card's edges.
        shape={
          <Card className="pt-3">
            <div className="flex h-4 items-center px-4">
              <Skeleton className="h-2 w-24" />
            </div>
            <div className="flex h-11 items-center gap-3 px-4">
              <Skeleton className="size-3 shrink-0 rounded-sm" />
              <Skeleton className="h-2.5 w-2/3" />
            </div>
          </Card>
        }
      >
        {() =>
          groups.length > 0 && (
            // Every ticket, never a "+N more": the list is the shortlist. A kind after the first stands under a hairline, from inset to inset.
            <Card className="overflow-hidden">
              {groups.map(({ lane, tickets }) => (
                <section key={lane.key} aria-label={lane.heading} className="relative pt-3 before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline">
                  <h3 className="flex items-baseline gap-1.5 px-4 text-xs font-medium text-faint-foreground">
                    {lane.heading}
                    <span className="tabular-nums">{tickets.length}</span>
                  </h3>
                  <ul>
                    {tickets.map(t => (
                      <Row key={`${t.project.id}:${t.ticket.file}`} hot={t} showProject={showProject} reload={reload} />
                    ))}
                  </ul>
                </section>
              ))}
            </Card>
          )
        }
      </Slot>
    </>
  )
}

/** A row's mark, in its tone, and what it means, said on its hover. */
function stateOf(hot: HotTicket): { Icon: LucideIcon; says: string; tone: string } {
  const holder = hot.ticket.lockedByAgent?.name ?? hot.ticket.lockedBy
  const by = holder ? `, claimed by ${holder}` : ''
  if (hot.lane === 'working') return { Icon: Bot, says: `Its run ${hot.holder?.status === 'waiting' ? runSaid('waiting') : `is ${runSaid('running')}`}${by}: open the run`, tone: 'text-success' }
  if (hot.lane === 'stale') return { Icon: CirclePause, says: `${hot.holder ? (ENDED[hot.holder.status] ?? 'Run stopped') : 'No run holds it any more'}${by}`, tone: 'text-warning' }
  if (hot.lane === 'high-priority') return { Icon: ArrowUp, says: `Priority ${hot.ticket.priority ?? ''}`.trim(), tone: priorityTone(hot.ticket.priority) }
  return { Icon: Clock, says: `Waiting${hot.ticket.waiting ? ` on ${hot.ticket.waiting}` : ''}`, tone: 'text-muted-foreground' }
}

/**
 * One ticket: its mark, its title, whose link covers the row, so a click anywhere on it opens its page, a short
 * fact at the end (its priority, what it waits on, its project where the card spans several), and, under the pointer, what can be
 * done with it, laid over the title's end beside that fact rather than pushing the row. A ticket held for nobody can be
 * gone on with (its run opens) or let go (the claim is lifted, and it is a ticket like any other
 * again); one held by a run at work, or in review or waiting, has nothing to be done here. A touch
 * screen has no hover: there the actions always show.
 */
function Row({ hot, showProject, reload }: { hot: HotTicket; showProject: boolean; reload: () => Promise<void> }) {
  const host = useModuleHost()
  const { project, ticket, lane, holder } = hot
  const [releasing, setReleasing] = useState(false)
  const down = useOpenAgentDown()
  const [failed, setFailed] = useState<string>()
  const release = async (): Promise<void> => {
    setReleasing(true)
    setFailed(undefined)
    const outcome = await releaseClaim(host, project.id, ticket.file).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    if (!outcome.ok) setFailed(outcome.error)
    await reload().catch(() => {})
    setReleasing(false)
  }
  const actions = lane === 'stale' ? (
    <>
      {holder && (
        <ButtonLink variant="ghost" size="sm" href={host.agentHref(project.id, holder.id)} onGo={() => host.openAgent(project.id, holder.id)} title="Open the run that claimed it, to go on with its work">
          Continue
        </ButtonLink>
      )}
      <Button variant="ghost" size="sm" disabled={releasing || down} onClick={() => void release()} title="Lift the claim: any agent may take the ticket again">
        {releasing ? 'Releasing…' : 'Release'}
      </Button>
    </>
  ) : lane !== 'working' && !heldBack(ticket) ? (
    <LinkActions projects={[project.id]} targets={[{ projectId: project.id, links: [ticketLink(ticket)] }]} resetKey={`${project.id}:${ticket.file}`} size="sm" variant="ghost" />
  ) : null
  const { Icon, says, tone } = stateOf(hot)
  // The short fact at the row's end, in grey.
  const fact = lane === 'waiting' ? ticket.waiting : lane === 'high-priority' && ticket.priority ? `Priority ${ticket.priority}` : undefined
  const mark = <Icon className="h-3.5 w-3.5" aria-hidden />
  return (
    <li className="group/row relative flex items-center gap-3 bg-card px-4 py-3 text-sm transition-colors hover:bg-accent has-[[data-cover]:focus-visible]:ring-2 has-[[data-cover]:focus-visible]:ring-focus has-[[data-cover]:focus-visible]:ring-inset">
      {lane === 'working' && holder ? (
        // Over the title's cover: the mark opens the run, not the ticket.
        <a href={host.agentHref(project.id, holder.id)} onClick={inPlace(() => host.openAgent(project.id, holder.id))} title={says} aria-label={says} className={cn('relative z-10 flex size-4 shrink-0 items-center justify-center', tone)}>
          {mark}
        </a>
      ) : (
        <span title={says} aria-label={says} className={cn('flex size-4 shrink-0 items-center justify-center', tone)}>
          {mark}
        </span>
      )}
      {/* Its ::after covers the row; the presses after it stand over that cover. */}
      <a data-cover href={host.pageHref('tickets', [ticket.file], project.id)} onClick={inPlace(() => host.openPage('tickets', [ticket.file], project.id))} className="min-w-0 flex-1 truncate text-left text-foreground outline-none after:absolute after:inset-0">
        {ticket.title}
      </a>
      {failed && <span className="shrink-0 text-xs text-danger">{failed}</span>}
      {/* Over the title's cover, but for its fact: a click there opens the ticket, as anywhere else on the row. */}
      <span className="pointer-events-none relative flex shrink-0 items-center gap-3 self-stretch md:bg-[inherit]">
        {/* Laid over the title's end, on the row's own colour, so the row never moves under the pointer and its fact stays in view. */}
        {actions && (
          <div className="pointer-events-auto flex items-center gap-0.5 md:absolute md:inset-y-0 md:right-full md:w-max md:bg-[inherit] md:pl-3 transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover/row:opacity-100 pointer-fine:focus-within:opacity-100">
            {actions}
          </div>
        )}
        {(fact || showProject) && (
          <span className="max-w-40 truncate text-xs text-muted-foreground" title={fact}>
            <Facts facts={[fact, showProject && project.name]} />
          </span>
        )}
      </span>
    </li>
  )
}
