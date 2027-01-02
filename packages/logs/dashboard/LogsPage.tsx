import { useState, type ReactNode } from 'react'
import { Pin } from 'lucide-react'
import { ButtonLink, ClockedPersonMark, Empty, Facts, FilterChips, MiddleCut, NO_PROJECT, Page, PanelGroup, PanelGroups, PanelRow, PanelShape, PersonMark, SchedulerMark, Skeleton, Slot, WordsShape, formatDateTime, formatDay, formatDuration, useIsMobile, useModuleHost, useSessionsAt } from '@openagt/ui/module'
import { SessionMark, sessionLineTone, sessionState, useAgentProviders, sessionWord, usePinnedSessions, type AgentProvider, sessionName } from '@openagt/sessions/parts'
import { useEndReached } from './log-shown.js'
import { sortSessions } from './recents-sort.js'
import { leftOf, sessionKey, useNeeds, useProjectsOf, useSessionPeople, useSessionList, type ListedSession, type SessionPerson, type SessionRow } from './sessions.js'

/** How many sessions the page draws at first; as many again as it has each time its end is reached, so a long list, or a rare state's, is there in a few reads. */
const PAGE = 50

/** The states a chip picks, in this order: what waits on the person, what is going, then how sessions ended. */
const STATES = ['waiting', 'running', 'background', 'paused', 'done', 'stopped', 'failed']

/** The chip a row is under: work to commit, push or merge waits on the person as a question does, and done is done, merged or not. */
const chipOf = ({ state }: Standing): string => (state === 'unlanded' ? 'waiting' : state === 'landed' ? 'done' : state)

/** A chip's word for a state: what waits on the person is "Waiting"; any other the state's own word. */
function chipWord(state: string): string {
  const word = state === 'waiting' ? 'waiting' : sessionWord(state)
  return word[0]!.toUpperCase() + word.slice(1)
}

/** How a row stands: by the rule of every list of sessions ({@link sessionState}), given what waits on the person for its session. */
type Standing = ReturnType<typeof sessionState>

/** The sessions in order, cut into the days of their last prompts, each day with what its sessions cost together. */
export function byDay<R extends { session: SessionRow }>(rows: readonly R[], now: Date = new Date()): { day: string; rows: R[]; cost: number }[] {
  const days: { day: string; rows: R[]; cost: number }[] = []
  for (const row of rows) {
    const day = formatDay(row.session.promptedAt, now)
    const last = days[days.length - 1]
    if (last?.day === day) last.rows.push(row)
    else days.push({ day, rows: [row], cost: 0 })
    days[days.length - 1]!.cost += row.session.cost ?? 0
  }
  return days
}

/** The statuses of a session that is over: a waiting session's end is only its last turn's. */
const ENDED = ['done', 'stopped', 'failed']

/** How long a session took, from its start to its end; nothing for one not over, nor for one that waits on the person. */
function took(session: SessionRow, standing: Standing): string | undefined {
  return session.endedAt && ENDED.includes(chipOf(standing)) ? formatDuration(Date.parse(session.endedAt) - Date.parse(session.startedAt)) : undefined
}

/** The time of day a session was last prompted, its day being the heading's. */
function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/** Whether the session's question waits on the person. */
const asks = (session: SessionRow): boolean => session.status === 'waiting'

/** A session's press: Answer where its question waits, else Review. */
const pressOf = (session: SessionRow): string => (asks(session) ? 'Answer' : 'Review')

/** How a session stands, as its row's line opens: its state's word, with how long it took once it is over ("Done in 11m"). */
function standingSaid(session: SessionRow, standing: Standing): string {
  const said = standing.word[0]!.toUpperCase() + standing.word.slice(1)
  const length = took(session, standing)
  if (length === undefined) return said
  return chipOf(standing) === 'done' ? `${said} in ${length}` : `${said} after ${length}`
}

/** The agent provider that ran it and its model, by the names the agent gives them ("Claude Code · Opus 5.5"). */
function agentSaid(session: SessionRow, agents: AgentProvider[]): ReactNode {
  const by = agents.find(option => option.value === session.driver)
  const model = session.model && (by?.models.find(option => option.value === session.model)?.label ?? session.model)
  return <Facts facts={[by?.label ?? session.driver, model]} />
}

/** The query's name for the status the list shows. */
const STATUS_PARAM = 'status'

/** What cost a sum of sessions: "$1.23", nothing for none. */
function dollars(cost: number): string {
  return `$${cost.toFixed(2)}`
}

/** A session as a row states it: with how it stands, and what waits on the person for it. */
type Row = ListedSession & { standing: Standing; need: ReturnType<ReturnType<typeof useNeeds>['get']> }

/**
 * The Logs page: the sessions of the sidebar's Log, the project picked's or every one's, with more
 * said of each: the last prompted first, in days, each day with what it cost, the ones the person pinned in
 * their place among them. It reads them itself (`useSessionList`), and older ones as it is scrolled
 * to its end. A chip shows one state, kept in the query
 * (`/logs?status=waiting`). A row opens the session's own page in the dashboard.
 */
export function LogsPage() {
  const host = useModuleHost()
  const { projectId: scope } = useSessionsAt()
  // The first ones alone are drawn, and older ones read, as the page is scrolled to its end.
  const [shown, setShown] = useState(PAGE)
  const { sessions, state, reach } = useSessionList('page', shown)
  const needs = useNeeds()
  const rows: Row[] = sortSessions(sessions, 'prompted').map(listed => {
    const need = needs.get(sessionKey(listed.projectId, listed.session.id))
    return { ...listed, need, standing: sessionState(listed.session, need) }
  })
  const projectsOf = useProjectsOf()
  const personOf = useSessionPeople(sessions, 'logs:people')
  const pins = usePinnedSessions()

  // Which status the list shows: every one, until a chip picks one, kept in the query (`?status=waiting`) as a list's view
  // is, not in the path, which names a page below this one: a reload or Back from a session shows the list the person left.
  // One no session has any more goes back to all, once every session is read.
  const [picked, setPicked] = useState(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(STATUS_PARAM)))
  const pick = (value: string | null) => {
    setPicked(value)
    const query = new URLSearchParams(window.location.search)
    if (value === null) query.delete(STATUS_PARAM)
    else query.set(STATUS_PARAM, value)
    host.adjustPage(undefined, query.toString())
  }
  const whole = reach === Infinity
  const counts = STATES.map(value => ({ value, label: chipWord(value), count: rows.filter(row => chipOf(row.standing) === value).length })).filter(c => c.count > 0 || (c.value === picked && !whole))
  const status = counts.some(c => c.value === picked) ? picked : null
  const matching = status === null ? rows : rows.filter(row => chipOf(row.standing) === status)

  // The next ones are being read: the end, still in view, asks for no more until they are in.
  const reading = reach < shown
  const older = matching.length > shown || !whole
  const end = useEndReached(shown, older && !(reading && matching.length <= shown), () => setShown(shown * 2))
  const days = byDay(matching.slice(0, shown))

  const many = scope === null
  // Over every session, not the ones the chip shows, so picking a status moves no column.
  const columns = {
    who: new Set(rows.map(row => (row.session.scheduled !== undefined ? 'the scheduler' : row.session.person)).filter(Boolean)).size > 1,
    agent: rows.some(row => row.session.driver !== undefined || row.session.model !== undefined),
    // As wide as the most pull requests a row names: the rows' numbers line up.
    prs: Math.max(0, ...rows.map(row => row.session.prs.length)),
  }
  const agents = useAgentProviders()
  const phone = useIsMobile()

  return (
    <Page
      title="Logs"
      // While older ones are left to read, what the chips count is said to be of those alone.
      description={whole || state === 'unknown' ? `All sessions ${many ? 'on this computer' : 'of this project'}, most recently prompted first.` : `The ${rows.length} most recently prompted sessions ${many ? 'on this computer' : 'of this project'}. Scroll for older ones.`}
      // While the sessions are read, the chips' track holds its place, and the list waits as a day of sessions.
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
            {rows.length === 0 && state === 'fresh' && <Empty title="No sessions yet." />}
            {/* A day is a panel of its sessions. A row: its mark, its name over how it stands, then on the name's line at
                its right whose it is, the agent that ran it and its pull request, each in a column that stands in one
                place down the page (a column no session has a value for is not drawn), and when it was last prompted. A narrow screen
                leaves the agent out, a phone all but the time. */}
            {days.length > 0 && (
              <PanelGroups className="gap-y-8">
                {days.map(({ day, rows, cost }) => (
                  <PanelGroup key={day} title={day} {...(cost > 0 ? { count: dollars(cost) } : {})}>
                    {rows.map(row => {
                      const { projectId, session, standing, need } = row
                      const projects = projectsOf(row).map(project => project.label)
                      const name = sessionName(session) ?? session.id
                      const { prs } = session
                      const page = { href: host.sessionHref(projectId, session.id), open: () => host.openSession(projectId, session.id) }
                      return (
                        <PanelRow
                          key={sessionKey(projectId, session.id)}
                          state={<SessionMark status={standing.state} />}
                          // As every list names a session; a session with none of its names goes by its id. What it was asked under the pointer.
                          title={name}
                          titleHint={session.intent?.trim() || undefined}
                          href={page.href}
                          onClick={page.open}
                          meta={[
                            <span className={sessionLineTone(standing.state)}>{standingSaid(session, standing)}</span>,
                            // On a phone the time stands in the line, so the name has the row's width and the row keeps its two lines.
                            phone && <span title={formatDateTime(session.promptedAt)}>{clock(session.promptedAt)}</span>,
                            // What its work still needs before it leaves this computer.
                            leftOf(need),
                            // The sidebar lists it under "Pinned"; here it stands in its place.
                            pins.includes(session.id) && (
                              <span className="inline-flex items-center gap-1">
                                <Pin className="size-3 shrink-0" aria-hidden />
                                Pinned
                              </span>
                            ),
                            // A session with no project names the ones it has copies of.
                            projectId === NO_PROJECT ? ['No project', projects.join(', ')].filter(Boolean).join(' · ') : many && projects[0],
                            session.cost !== undefined && dollars(session.cost),
                            // Last, as the part that gives way, and cut in its middle: sessions started the same minute differ only at
                            // their branch's end. A phone, where it has no room, leaves it with its dot to a screen reader.
                            session.branch && {
                              fact: (
                                <span className="flex min-w-0 font-mono" title={session.branch}>
                                  <MiddleCut text={session.branch} />
                                </span>
                              ),
                              className: 'max-md:sr-only',
                            },
                          ]}
                          columns={
                            <>
                              {columns.who && <SessionWho session={session} person={personOf(row)} />}
                              {columns.agent && <span className="w-36 truncate max-lg:sr-only">{agentSaid(session, agents)}</span>}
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
                              <span className="tabular-nums whitespace-nowrap" title={formatDateTime(session.promptedAt)}>
                                {clock(session.promptedAt)}
                              </span>
                            )
                          }
                          // The session's press, after its time: Answer where its question waits, else Review.
                          // It opens the session, as the row does, so a phone, where the row is the press, has none: its time is in its line.
                          {...(phone
                            ? {}
                            : {
                                actions: (
                                  <ButtonLink variant={asks(session) ? 'default' : 'secondary'} size="sm" className="relative" aria-label={`${pressOf(session)}: ${name}`} href={page.href} onGo={page.open}>
                                    {pressOf(session)}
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

/** Whose session it is, with a small clock where an agent's account started it; the scheduler's clock for one it started on its own. A very old session names nobody: no mark, and the columns after it stay in line with the others. */
function SessionWho({ session, person }: { session: SessionRow; person: SessionPerson | undefined }) {
  if (session.scheduled !== undefined)
    return (
      <span role="img" aria-label={`Scheduler · /${session.scheduled}`} title={`Scheduler · /${session.scheduled}`} className="flex shrink-0">
        <SchedulerMark className="size-5" />
      </span>
    )
  if (!person || !session.person) return <span aria-hidden className="size-5 shrink-0" />
  const Mark = session.startedBy !== undefined ? ClockedPersonMark : PersonMark
  return <Mark email={session.person} name={person.name} picture={person.picture} said={person.said} className="size-5" />
}
