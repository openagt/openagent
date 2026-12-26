import { Users } from 'lucide-react'
import { Facts, PageLink, Panel, PanelGroup, PanelNote, PersonMark, PanelShape, RunMark, Slot, Tooltip, TooltipContent, TooltipTrigger, formatAge, formatDateTime, personName, personSaid, rpcClient, runWord, useModuleHost, usePolled, type UiCardProps, type ModuleHostPerson } from '@openagt/ui/module'
import { contributorsOf, peopleWithRuns, type Contributor, type PersonActivity } from '../src/people.js'

// The Overview's Contributors card: who worked in the projects shown in the last 30 days (on the
// Overview of all, every project, whether it has this package or not: a project without it gives
// its runs as the dashboard lists them, and no commits), as the package's server part reads each
// project that has it (what `logs people` prints), the same person counted
// once, across projects and across the emails of one account at the git host: whoever started
// agents or committed to the main branch. Each by the name git knows them by, with their sessions
// and what they cost (as the dashboard lists the runs), their commits, whether a session of theirs
// is going now or waits on an answer, and when they last did either; the person at this computer
// marked. What a person's agent account committed counts as theirs, and says so (#3180): their
// sessions made it. Under its title, the days and the projects it counts; the title's link opens
// the Logs page, where each session is.
// Each with their picture, where the project's git host knows the account behind their email
// (asked of the shell, which keeps the answer a day); else two letters of their name.

/** A contributor, with the git host's account behind their email when it knows one. */
type Shown = Contributor & { account?: ModuleHostPerson }

const NONE: Shown[] = []

/** How many days back the card looks. */
const DAYS = 30

/** A person's commits, with how many of them their agent accounts made: "177 commits", "414 commits, 237 by brillout-agent", "263 commits by suleimansh-agent". */
function commitsSaid({ commits, agents = [] }: Contributor): string {
  const said = commits === 1 ? '1 commit' : `${commits} commits`
  if (agents.length === 1 && agents[0]!.commits === commits) return `${said} by ${agents[0]!.login}`
  return [said, ...agents.map(agent => `${agent.commits} by ${agent.login}`)].join(', ')
}

/** What a person did in those days, as facts of a line: "63 sessions", "$13.70", "416 commits"; none when they did nothing. The commits wrap where the card is narrow, beside their dot, so the agent account they name is never cut. */
function didFacts(contributor: Contributor) {
  return [
    contributor.runs > 0 && (contributor.runs === 1 ? '1 session' : `${contributor.runs} sessions`),
    contributor.runs > 0 && contributor.cost > 0 && `$${contributor.cost.toFixed(2)}`,
    contributor.commits > 0 && { fact: commitsSaid(contributor), className: 'flex whitespace-normal' },
  ].filter(fact => fact !== false)
}

/** How many sessions of a person stand one way now, by their state's mark and word: "working", "needs answer", and counted "2 working", "2 need an answer". */
function Going({ status, count }: { status: 'running' | 'waiting'; count: number }) {
  return (
    <span className="flex items-center gap-1.5">
      <RunMark status={status} className="size-3" />
      {count === 1 ? runWord(status) : status === 'waiting' ? `${count} need an answer` : `${count} ${runWord(status)}`}
    </span>
  )
}

export function ContributorsCard({ projects }: UiCardProps) {
  const host = useModuleHost()
  const key = projects.map(project => project.id).join(',')
  const { value: contributors, state } = usePolled<Shown[]>(
    async () => {
      const server = rpcClient<typeof import('../src/server.js')>(host)
      const reads = await Promise.all(
        projects.map(async project => {
          const since = Date.now() - DAYS * 86_400_000
          // A project whose records cannot be read counts no one, and the others still do. Of the runs
          // the dashboard lists, those of these days only: a project keeps hundreds, and a phone
          // downloads every one asked for.
          const [recorded, runs] = await Promise.all([
            server.people(project.id, { days: DAYS }).catch((): PersonActivity[] => []),
            host.agents(project.id, { since: new Date(since).toISOString() }).catch(() => undefined),
          ])
          // The runs as the dashboard lists them: a record stops at what was written last.
          const people = runs ? peopleWithRuns(recorded, runs, since) : recorded
          // Each project's git host is asked of its own people: another project may be on another host.
          const accounts = people.length ? await host.people(project.id, people.map(person => person.person)).catch(() => []) : []
          return { project: project.name, people, accounts }
        }),
      )
      const accounts = new Map(reads.flatMap(read => read.accounts).map(account => [account.email.toLowerCase(), account] as const))
      return contributorsOf(reads, person => accounts.get(person.toLowerCase())).map(contributor => {
        const account = accounts.get(contributor.person.toLowerCase())
        return account ? { ...contributor, account } : contributor
      })
    },
    NONE,
    // A local read of 30 days of records: a glance, not a feed.
    60_000,
    [key],
    // Kept for the next visit: the page opens with the last contributors, faded until they are read again.
    { remember: `logs:contributors:${key}`, stored: true },
  )
  return (
    <PanelGroup bare title="Contributors" action={<PageLink href={host.pageHref('logs')} onOpen={() => host.openPage('logs')}>Logs</PageLink>}>
      <p className="-mt-2 mb-2 text-xs text-faint-foreground">{projects.length > 1 ? `Last ${DAYS} days, all projects` : `Last ${DAYS} days`}</p>
      <Slot of={{ state, value: contributors }} shape={<PanelShape />}>
        {() => (
          <Panel>
            {contributors.length === 0 && <PanelNote icon={Users}>No one has started an agent here yet.</PanelNote>}
            {contributors.map(contributor => (
              <li key={contributor.person} aria-label={personName(contributor.person, contributor.name)} className="relative flex min-w-0 items-center gap-3 px-4 py-3 before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline">
                <PersonMark email={contributor.person} name={contributor.name} picture={contributor.account?.avatar} you={contributor.you} />
                <div className="min-w-0 flex-1">
                  {/* The name, then how many of their sessions stand one way now at the line's end; where the card is too
                      narrow for both, those go under the name's line, so the name is cut only where it alone is wider. */}
                  <div className="flex flex-wrap items-center gap-x-3">
                    <p className="flex min-w-0 items-center gap-1.5 text-sm">
                      <span className="min-w-0 truncate font-medium" title={personSaid(contributor.person, contributor.account)}>
                        {personName(contributor.person, contributor.name)}
                      </span>
                      {contributor.you && <span className="shrink-0 text-xs text-faint-foreground">you</span>}
                    </p>
                    {(contributor.running > 0 || contributor.waiting > 0) && (
                      <span className="ml-auto flex h-5 shrink-0 items-center gap-3 text-xs text-muted-foreground">
                        {contributor.running > 0 && <Going status="running" count={contributor.running} />}
                        {contributor.waiting > 0 && <Going status="waiting" count={contributor.waiting} />}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xs text-faint-foreground tabular-nums" title={projects.length > 1 ? `In ${contributor.projects.join(', ')}` : undefined}>
                    {didFacts(contributor).length > 0 ? <Facts facts={didFacts(contributor)} /> : `Nothing in the last ${DAYS} days`}
                  </p>
                </div>
                {contributor.running > 0 || contributor.waiting > 0 ? null : (
                  <Tooltip>
                    <TooltipTrigger render={<span className="shrink-0 text-xs text-faint-foreground tabular-nums" />}>{formatAge(contributor.lastAt)}</TooltipTrigger>
                    <TooltipContent>Last active {formatDateTime(contributor.lastAt)}</TooltipContent>
                  </Tooltip>
                )}
              </li>
            ))}
          </Panel>
        )}
      </Slot>
    </PanelGroup>
  )
}
