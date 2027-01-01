import { useState } from 'react'
import { Linked, Button, PageLink, Panel, PanelGroup, PartDescription, Skeleton, Slot, Tooltip, TooltipContent, TooltipTrigger, cn, formatAge, inPlace, formatDateTime, useModuleHost, useOpenAgentDown, usePolled, type UiCardProps, type UiProject } from '@openagt/ui/module'
import { CodeWords } from './CodeWords.js'
import { cannotRun, checkFailed, heldBy, readSchedulers, runScheduler, schedulersKey, rowTitle, schedulerStatus, schedulerStopped, startedNow, startsNext, unlistedWords, type Answered, type AutomationStatus, type SchedulerRow } from './schedulers.js'

// The Overview's Automations card: the agents that start by themselves in every project that has this package,
// read with `scheduler status` every 10 seconds. It is called what its page is called, and
// its title opens that page. Per project: the rows that are switched on, each with when it starts
// next, in the words its Edit panel uses ("Next start in 3h, if there is work"); then one line for
// the rows that are switched off, however many they are. A row whose last look started a session opens
// that agent. A project whose scheduler is not running says, under its status, that nothing starts
// there, and leads to the page, which says how to start it; one that schedules nothing leads there too.
//
// One button, at the end of each row: "Run now", as the page's (`scheduler now`), for a
// row the person wants once, now, without going to the page. A row is switched on its own page;
// the scheduler is started and stopped by OpenAgent as it starts and stops (the module's
// `ui.lifecycle`), and by hand from the page or the command line.

const EMPTY: SchedulerRow[] = []

/** How many rows are switched off, in a line: "5 more are switched off", "All 6 are switched off". */
export function offWords(off: number, on: number): string | undefined {
  if (off === 0) return undefined
  if (on === 0) return off === 1 ? 'Its one automation is switched off' : `All ${off} are switched off`
  return off === 1 ? '1 more is switched off' : `${off} more are switched off`
}

export function SchedulerCard({ projects }: UiCardProps) {
  const host = useModuleHost()
  const key = projects.map(p => p.id).join(',')
  // One read with the Automations page and Settings under the same key, kept for the next visit.
  const { value: rows, state, reload } = usePolled(() => readSchedulers(host, projects), EMPTY, 10_000, [key], { remember: schedulersKey(key), stored: true })
  const open = (): void => host.openPage('automations')
  /** A link to the Automations page, which also opens in a new tab. */
  const toPage = (words: string) => (
    <a
      href={host.pageHref('automations')}
      onClick={inPlace(open)}
      className="focus-ring rounded-sm text-primary underline underline-offset-2"
    >
      {words}
    </a>
  )
  return (
    <PanelGroup bare title="Automations" action={<PageLink href={host.pageHref('automations')} onOpen={open}>Automations</PageLink>}>
      <PartDescription>Agents that start by themselves, on a schedule or when there is work</PartDescription>
      <Slot
        of={{ state, value: rows }}
        // While they are read, a project's row as it stands with nothing switched on: its status over one sentence, each a
        // bar centred on its line, so the shapes stand 16 in from the card's edges.
        shape={
          <Panel>
            {Array.from({ length: projects.length || 1 }, (_, at) => (
              <li key={at} className="relative space-y-1 px-4 py-3 before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline">
                <div className="flex h-4 items-center">
                  <Skeleton className="h-2 w-24" />
                </div>
                <div className="flex h-4 items-center">
                  <Skeleton className="h-2 w-2/3" />
                </div>
              </li>
            ))}
          </Panel>
        }
      >
        {() => (
          // A project to a row of one card, 16 in from its edges, a hairline from inset to inset between them.
          <Panel>
            {rows.map(row => {
              const status = schedulerStatus(row)
              const stopped = schedulerStopped(row)
              const on = row.commands.filter(command => command.on)
              const off = offWords(row.commands.length - on.length, on.length)
              return (
                <li key={row.project.id} aria-label={row.project.name} className="relative px-4 py-3 before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline">
                  <div className="flex items-center gap-2">
                    {projects.length > 1 && <span className="truncate text-sm font-medium">{row.project.name}</span>}
                    <span className={cn('shrink-0 text-xs font-medium', status.tone)}>Scheduler {status.label}</span>
                    {row.keepAlive && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">keep-alive</span>}
                    {row.lastTick && (
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                        last active{' '}
                        <Tooltip>
                          <TooltipTrigger render={<span className="tabular-nums" />}>{formatAge(row.lastTick.at)}</TooltipTrigger>
                          <TooltipContent>The scheduler was last active {formatDateTime(row.lastTick.at)}</TooltipContent>
                        </Tooltip>
                      </span>
                    )}
                  </div>
                  {row.error !== undefined && <p className="mt-1 text-xs text-muted-foreground"><Linked text={row.error} /></p>}
                  {/* Why the last look decided nothing; a scheduler that is stopped says that itself, above. */}
                  {row.lastTick?.note && stopped === undefined && <p className="mt-1 text-xs text-muted-foreground">Last check: <Linked text={row.lastTick.note} /></p>}
                  {stopped !== undefined && row.error === undefined && on.length > 0 && <p className="mt-1 text-xs text-warning">No automation starts. {toPage('How to start the scheduler')}</p>}
                  {row.error === undefined && row.commands.length === 0 && row.unreadable.length === 0 && <p className="mt-1 text-xs text-muted-foreground">No automations yet. {toPage('New automation')}</p>}
                  {on.length > 0 && (
                    <ul className="mt-2">
                      {on.map(command => (
                        <OnRow key={command.command} project={row.project} command={command} stopped={stopped !== undefined} lookedAt={row.lastTick?.at} sessionHref={session => host.agentHref(row.project.id, session)} onOpenSession={session => host.openAgent(row.project.id, session)} reload={reload} />
                      ))}
                    </ul>
                  )}
                  {row.unreadable.map(unreadable => (
                    <p key={unreadable.skill} className="mt-1.5 text-xs text-warning">
                      {unlistedWords(unreadable)}
                    </p>
                  ))}
                  {off !== undefined && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {off}. {on.length === 0 && toPage('Switch one on')}
                    </p>
                  )}
                </li>
              )
            })}
          </Panel>
        )}
      </Slot>
    </PanelGroup>
  )
}

/**
 * One row that is switched on: a dot, its name, and when it starts next; the session its last look
 * started opens from it. At its end, "Run now" starts one at once, and what it answered
 * stays on the row: the session it started, or why none did.
 */
function OnRow({ project, command, stopped, lookedAt, sessionHref, onOpenSession, reload }: { project: UiProject; command: AutomationStatus; stopped: boolean; /** When the scheduler last looked: the start its look made was then. */ lookedAt: string | undefined; sessionHref: (session: string) => string; onOpenSession: (session: string) => void; reload: () => Promise<void> }) {
  const host = useModuleHost()
  const down = useOpenAgentDown()
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<Answered>()
  const started = said?.started || command.decision?.session
  // Switched on, and still not starting: no green dot, and why in the warning colour.
  const held = cannotRun(command) !== undefined || heldBy(command) !== undefined || checkFailed(command)
  const runNow = async (): Promise<void> => {
    setBusy(true)
    setSaid(undefined)
    const answer = await runScheduler(host, project.id, ['now', command.command])
    await reload().catch(() => {})
    setBusy(false)
    setSaid(startedNow(answer))
  }
  return (
    // One line, whatever the card's width: when it starts next is cut short first, then the name (each said
    // whole on hover), so "Run now" stays in the card, never a second line that leaves the rows at uneven gaps.
    <li className="-mx-4 flex items-center gap-3 bg-card px-4 text-sm transition-colors hover:bg-accent md:h-10 max-md:h-11">
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', stopped || held ? 'bg-muted-foreground/50' : 'bg-success')} />
      <span title={rowTitle(command)} className="min-w-0 truncate font-mono text-xs font-medium">{rowTitle(command)}</span>
      {/* While the scheduler is stopped a row has no next start: the line above says why. */}
      {!stopped && (
        <span title={startsNext(command)} className={cn('min-w-0 shrink-[1000] truncate text-xs', held ? 'text-warning' : 'text-muted-foreground')}>
          <CodeWords text={startsNext(command)} />
        </span>
      )}
      {started !== undefined && started !== '' && (
        <a href={sessionHref(started)} onClick={inPlace(() => onOpenSession(started))} className="min-w-0 truncate text-xs text-info hover:underline">
          {said?.started ? 'Started: open it' : `Started an agent${lookedAt !== undefined ? ` ${formatAge(lookedAt)}` : ''}: open it`}
        </a>
      )}
      {said?.note && (
        <span title={said.note} className="min-w-0 truncate text-xs text-muted-foreground">
          <CodeWords text={said.note} />
        </span>
      )}
      {said?.failed && (
        <span title={said.failed} className="min-w-0 truncate text-xs text-danger">
          <CodeWords text={said.failed} />
        </span>
      )}
      {/* Not where it would start nothing: what held every start back at the last look holds this one too. */}
      {cannotRun(command) === undefined && (stopped || heldBy(command) !== 'every start') && (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy || down}
          onClick={() => void runNow()}
          aria-label={`Run ${rowTitle(command)} now`}
          className="ml-auto"
        >
          {busy ? 'Starting…' : 'Run now'}
        </Button>
      )}
    </li>
  )
}
