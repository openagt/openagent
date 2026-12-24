import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Pin } from 'lucide-react'
import { ButtonLink, Empty, Facts, FilterChips, MiddleCut, NO_PROJECT, Page, PanelGroup, PanelGroups, PanelRow, PanelShape, PersonMark, RunMark, SchedulerMark, Skeleton, Slot, WordsShape, formatDateTime, formatDay, formatDuration, runName, runLineTone, runPrs, runState, waitingTone, useCodingAgents, useIsMobile, runWord, useModuleHost, usePinnedRuns, useSessions, type AgentMeta, type CodingAgent, type ListedSession } from '@openagt/ui/module'
import { useEndReached } from './log-shown.js'
import { sortRuns } from './recents-sort.js'
import { leftOf, sessionKey, useNeeds, useProjectsOf, useSessionPeople, type SessionPerson } from './sessions.js'

/** How many sessions the page draws at first; as many again as it has each time its end is reached, so a long list, or a rare state's, is there in a few reads. */
const PAGE = 50

/** The states a chip picks, in this order: what waits on the person, what is going, then how runs ended. */
const STATES = ['waiting', 'running', 'background', 'paused', 'done', 'merged', 'stopped', 'failed']

/** A chip's word for a state: what waits on the person is "Waiting"; any other the state's own word. */
function chipWord(state: string): string {
  const word = state === 'waiting' ? 'waiting' : runWord(state)
  return word[0]!.toUpperCase() + word.slice(1)
}

/** How a row stands: by the rule of every list of runs ({@link runState}), given what waits on the person for its run. */
type Standing = ReturnType<typeof runState>

/** The runs in order, cut into the days of their last prompts, each day with what its runs cost together. */
export function byDay<R extends { agent: AgentMeta }>(rows: readonly R[], now: Date = new Date()): { day: string; rows: R[]; cost: number }[] {
  const days: { day: string; rows: R[]; cost: number }[] = []
  for (const row of rows) {
    const day = formatDay(row.agent.promptedAt, now)
    const last = days[days.length - 1]
    if (last?.day === day) last.rows.push(row)
    else days.push({ day, rows: [row], cost: 0 })
    days[days.length - 1]!.cost += row.agent.cost ?? 0
  }
  return days
}

/** The statuses of a run that is over: a waiting run's end is only its last turn's. */
const ENDED = ['done', 'stopped', 'failed']

/** How long a run took, from its start to its end; nothing for one not over, nor for one that waits on the person. */
function took(agent: AgentMeta, { state }: Standing): string | undefined {
  return agent.endedAt && ENDED.includes(state) ? formatDuration(Date.parse(agent.endedAt) - Date.parse(agent.startedAt)) : undefined
}

/** The time of day a run was last prompted, its day being the heading's. */
function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/** Whether the run's question waits on the person. */
const asks = (agent: AgentMeta): boolean => agent.status === 'waiting'

/** A run's press: Answer where its question waits, else Review. */
const pressOf = (agent: AgentMeta): string => (asks(agent) ? 'Answer' : 'Review')

/** How a run stands, as its row's line opens: its state's word, with how long it took once it is over ("Done in 11m"). */
function standingSaid(agent: AgentMeta, standing: Standing): string {
  const said = standing.word[0]!.toUpperCase() + standing.word.slice(1)
  const length = took(agent, standing)
  if (length === undefined) return said
  return standing.state === 'done' ? `${said} in ${length}` : `${said} after ${length}`
}

/** The coding agent that ran it and its model, by the names the agent gives them ("Claude Code · Opus 5.5"). */
function agentSaid(agent: AgentMeta, agents: CodingAgent[]): ReactNode {
  const by = agents.find(option => option.value === agent.driver)
  const model = agent.model && (by?.models.find(option => option.value === agent.model)?.label ?? agent.model)
  return <Facts facts={[by?.label ?? agent.driver, model]} />
}

/** The query's name for the status the list shows. */
const STATUS_PARAM = 'status'

/** What cost a sum of runs: "$1.23", nothing for none. */
function dollars(cost: number): string {
  return `$${cost.toFixed(2)}`
}

/** A run as a row states it: with how it stands, and what waits on the person for it. */
type Row = ListedSession & { standing: Standing; need: ReturnType<ReturnType<typeof useNeeds>['get']> }

/**
 * The Logs page: the sessions of the sidebar's Log, the project picked's or every one's, with more
 * said of each: the last prompted first, in days, each day with what it cost, the ones the person pinned in
 * their place among them. It draws the sessions the shell read (`useSessions`), and asks for older
 * ones as it is scrolled to its end. A chip shows one state, kept in the query
 * (`/logs?status=waiting`). A row opens the run's own page in the dashboard.
 */
export function LogsPage() {
  const host = useModuleHost()
  const { projectId: scope, sessions, state, reach, readTo } = useSessions()
  const needs = useNeeds()
  const rows: Row[] = sortRuns(sessions, 'prompted').map(session => {
    const need = needs.get(sessionKey(session.projectId, session.agent.id))
    return { ...session, need, standing: runState({ ...session.agent, merged: session.agent.prState === 'merged' }, need) }
  })
  const projectsOf = useProjectsOf()
  const personOf = useSessionPeople(sessions, 'logs:people')
  const pins = usePinnedRuns()

  // Which status the list shows: every one, until a chip picks one, kept in the query (`?status=waiting`) as a list's view
  // is, not in the path, which names a page below this one: a reload or Back from a run shows the list the person left.
  // One no run has any more goes back to all, once every run is read.
  const [picked, setPicked] = useState(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(STATUS_PARAM)))
  const pick = (value: string | null) => {
    setPicked(value)
    const query = new URLSearchParams(window.location.search)
    if (value === null) query.delete(STATUS_PARAM)
    else query.set(STATUS_PARAM, value)
    host.adjustPage(undefined, query.toString())
  }
  const whole = reach === Infinity
  const counts = STATES.map(value => ({ value, label: chipWord(value), count: rows.filter(row => row.standing.state === value).length })).filter(c => c.count > 0 || (c.value === picked && !whole))
  const status = counts.some(c => c.value === picked) ? picked : null
  const matching = status === null ? rows : rows.filter(row => row.standing.state === status)

  // The first ones alone are drawn, and older ones read, as the page is scrolled to its end.
  const [shown, setShown] = useState(PAGE)
  const end = useRef<HTMLDivElement>(null)
  // The next ones are being read: the end, still in view, asks for no more until they are in.
  const reading = reach < shown
  const older = matching.length > shown || !whole
  useEndReached(end, shown, older && !(reading && matching.length <= shown), () => setShown(shown * 2))
  // What the shell reads for this page is let go of as the page is left.
  useEffect(() => readTo(shown), [shown, scope]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => readTo(0), []) // eslint-disable-line react-hooks/exhaustive-deps
  const days = byDay(matching.slice(0, shown))

  const many = scope === null
  // Over every run, not the ones the chip shows, so picking a status moves no column.
  const columns = {
    who: new Set(rows.map(row => (row.agent.scheduled !== undefined ? 'the scheduler' : row.agent.person)).filter(Boolean)).size > 1,
    agent: rows.some(row => row.agent.driver !== undefined || row.agent.model !== undefined),
    // As wide as the most pull requests a row names: the rows' numbers line up.
    prs: Math.max(0, ...rows.map(row => runPrs(row.agent).length)),
  }
  const agents = useCodingAgents()
  const phone = useIsMobile()

  return (
    <Page
      title="Logs"
      // While older ones are left to read, what the chips count is said to be of those alone.
      description={whole || state === 'unknown' ? `Every session ${many ? 'on this computer' : 'of this project'}, the last prompted first.` : `The ${rows.length} sessions last prompted ${many ? 'on this computer' : 'in this project'}, and older ones as you scroll.`}
      // While the runs are read, the chips' track holds its place, and the list waits as a day of runs.
      bar={state === 'unknown' ? <Skeleton className="h-8 w-72 rounded-lg max-md:h-11" /> : <FilterChips chips={counts} total={rows.length} picked={status} onPick={pick} />}
    >
      <Slot
        of={{ state, value: days }}
        shape={
          <PanelGroup title={<WordsShape words="Today" />} bare>
            <PanelShape rows={3} />
          </PanelGroup>
        }
        className="space-y-8"
      >
        {days => (
          <>
            {rows.length === 0 && state === 'fresh' && <Empty title="No sessions yet.">A session is listed here from the moment its agent starts.</Empty>}
            {/* A day is a panel of its runs. A row: its mark, its name over how it stands, then on the name's line at
                its right whose it is, the agent that ran it and its pull request, each in a column that stands in one
                place down the page (a column no run has a value for is not drawn), and when it was last prompted. A narrow screen
                leaves the agent out, a phone all but the time. */}
            {days.length > 0 && (
              <PanelGroups className="gap-y-8">
                {days.map(({ day, rows, cost }) => (
                  <PanelGroup key={day} title={day} {...(cost > 0 ? { count: dollars(cost) } : {})}>
                    {rows.map(row => {
                      const { projectId, agent, standing, need } = row
                      // A run waiting on the person is in the colour of what it needs, as the sidebar and the Overview say it.
                      const tone = standing.state === 'waiting' && need !== undefined ? waitingTone(need) : undefined
                      const projects = projectsOf(row).map(project => project.label)
                      const name = runName(agent) ?? agent.id
                      const prs = runPrs(agent)
                      const page = { href: host.agentHref(projectId, agent.id), open: () => host.openAgent(projectId, agent.id) }
                      return (
                        <PanelRow
                          key={sessionKey(projectId, agent.id)}
                          state={<RunMark status={standing.state} className={tone} />}
                          // As every list names a run; a run with none of its names goes by its id. What it was asked under the pointer.
                          title={name}
                          titleHint={agent.intent?.trim() || undefined}
                          href={page.href}
                          onClick={page.open}
                          meta={[
                            <span className={tone ?? runLineTone(standing.state)}>{standingSaid(agent, standing)}</span>,
                            // On a phone the time stands in the line, so the name has the row's width and the row keeps its two lines.
                            phone && <span title={formatDateTime(agent.promptedAt)}>{clock(agent.promptedAt)}</span>,
                            // What its work still needs before it leaves this machine.
                            leftOf(need),
                            // The sidebar lists it under "Pinned"; here it stands in its place.
                            pins.includes(agent.id) && (
                              <span className="inline-flex items-center gap-1">
                                <Pin className="size-3 shrink-0" aria-hidden />
                                Pinned
                              </span>
                            ),
                            // A session with no project names the ones it has copies of.
                            projectId === NO_PROJECT ? ['No project', projects.join(', ')].filter(Boolean).join(' · ') : many && projects[0],
                            agent.cost !== undefined && dollars(agent.cost),
                            // Last, as the part that gives way, and cut in its middle: runs started the same minute differ only at
                            // their branch's end. A phone, where it has no room, leaves it with its dot to a screen reader.
                            agent.branch && {
                              fact: (
                                <span className="flex min-w-0 font-mono" title={agent.branch}>
                                  <MiddleCut text={agent.branch} />
                                </span>
                              ),
                              className: 'max-md:sr-only',
                            },
                          ]}
                          columns={
                            <>
                              {columns.who && <RunPerson agent={agent} person={personOf(row)} />}
                              {columns.agent && <span className="w-36 truncate max-lg:sr-only">{agentSaid(agent, agents)}</span>}
                              {columns.prs > 0 && (
                                <span className="flex shrink-0 justify-end gap-2 whitespace-nowrap max-md:sr-only" style={{ width: `${columns.prs * 3}rem` }}>
                                  {prs.map(pr => (
                                    <a key={pr.url} href={pr.url} target="_blank" rel="noreferrer" title={`Pull request #${pr.number}${pr.repo !== undefined ? ` of ${pr.repo}` : ''}`} className="focus-ring relative rounded-sm text-primary hover:underline">
                                      #{pr.number}
                                    </a>
                                  ))}
                                </span>
                              )}
                            </>
                          }
                          fact={
                            phone ? undefined : (
                              <span className="tabular-nums whitespace-nowrap" title={formatDateTime(agent.promptedAt)}>
                                {clock(agent.promptedAt)}
                              </span>
                            )
                          }
                          // The run's press, after its time: Answer where its question waits, else Review.
                          // It opens the run, as the row does, so a phone, where the row is the press, has none: its time is in its line.
                          {...(phone
                            ? {}
                            : {
                                actions: (
                                  <ButtonLink variant={asks(agent) ? 'default' : 'secondary'} size="sm" className="relative" aria-label={`${pressOf(agent)}: ${name}`} href={page.href} onGo={page.open}>
                                    {pressOf(agent)}
                                  </ButtonLink>
                                ),
                              })}
                        />
                      )
                    })}
                  </PanelGroup>
                ))}
              </PanelGroups>
            )}
            {older && <div ref={end} data-log-end aria-hidden />}
          </>
        )}
      </Slot>
    </Page>
  )
}

/** Whose run it is; the scheduler's clock for one it started on its own. A very old run names nobody: no mark, and the columns after it stay in line with the others. */
function RunPerson({ agent, person }: { agent: AgentMeta; person: SessionPerson | undefined }) {
  if (agent.scheduled !== undefined)
    return (
      <span role="img" aria-label={`Scheduler · /${agent.scheduled}`} title={`Scheduler · /${agent.scheduled}`} className="flex shrink-0">
        <SchedulerMark className="size-5" />
      </span>
    )
  if (!person || !agent.person) return <span aria-hidden className="size-5 shrink-0" />
  return <PersonMark email={agent.person} name={person.name} picture={person.picture} said={person.said} className="size-5" />
}
