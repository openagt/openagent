import { hostname } from 'node:os'
import { resolve } from 'node:path'
import { worksInFolder } from '@openagt/sessions/folder'
import type { ProjectRef } from '@openagt/plugins'
import type { SessionSummary, SessionsWanted, SessionPullRequest } from '@openagt/sessions'

// The sessions the sidebar's Log and the Logs page list, and the search finds: the sessions package's of one project,
// or of every one, each with its pull requests as its git host's module last read them.

/** A session, as a row of a list says it. */
export interface SessionRow {
  id: string
  status: 'running' | Exclude<SessionSummary['status'], 'working'>
  startedAt: string
  /** When its agent was last prompted, whoever or whatever sent it: the order of the lists. */
  promptedAt: string
  /** When it ended, else when it started. */
  updatedAt: string
  endedAt?: string
  title?: string
  /** Its name is being asked for: its row holds the place. */
  naming?: true
  /** What it was asked, cut to its first {@link INTENT_CHARS} characters. */
  intent?: string
  /** Whose it is, by the email its record is kept under. */
  person?: string
  /** The scheduler's command that started it, nobody asking. */
  scheduled?: string
  /** The agent's account that started it, no person asking, by its username: a clock goes on the person's picture. */
  startedBy?: string
  /** With {@link startedBy}: the name of the person whose it is, as the team knows them. */
  personName?: string
  cost?: number
  driver?: string
  model?: string
  effort?: string
  codingAccount?: string
  branch?: string
  /** The branch it was told to start from, when not the project's main one, without `origin/`. */
  base?: string
  /** Working, since when it waits, idle, on commands it runs in the background. */
  backgroundSince?: string
  /** It works in the project's own folder, with no checkout of its own. */
  inFolder?: true
  /** It ended, and its record is still being saved. */
  saving?: true
  /** The other computer it runs or ran on, by its name; none for one of this computer's. */
  elsewhere?: string
  /** Its pull requests, each once: the earlier ones, the one its work is on, then its copies'. */
  prs: SessionPullRequest[]
  /** With no project: the projects it has a copy of, which list it too. */
  under?: { id: string; name: string }[]
}

/** A session in a list, and the project it is in; one with no project is in {@link NO_PROJECT}, with no name. */
export interface ListedSession {
  projectId: string
  projectName: string
  session: SessionRow
}

/** Which sessions a list asks for. */
export interface SessionsAsked {
  /** Every project's and those with no project, not those of the project the call is in. */
  everywhere?: boolean
  /** How many of the ones last prompted; those at work, those waiting on an answer and the `kept` ones come over that. */
  limit: number
  /** The sessions wanted however old, by id. */
  kept?: string[]
}

export interface SessionsRead {
  sessions: ListedSession[]
  /** Every session is among them: none older is left. */
  whole: boolean
}

/** The project the sessions with no project are listed in: ui's `NO_PROJECT`. */
export const NO_PROJECT = 'session'

/** How much of a session's prompt its row is sent: a row shows a line of it. */
export const INTENT_CHARS = 200

export interface SessionsDeps {
  /** The registered projects. */
  projects: () => Promise<ProjectRef[]>
  /** A project's sessions, or with none the ones with no project; throws where they cannot be read. */
  sessions: (project: ProjectRef | undefined, wanted?: SessionsWanted) => Promise<SessionSummary[]>
  /** Their pull requests, by session. */
  requests: (sessions: readonly SessionSummary[]) => Map<string, SessionPullRequest[]>
  /** This computer's name. */
  here?: string
}

/** A session as read: the project it is in (none: no project), its pull requests, and with no project the projects it has a copy of. */
export interface Read {
  project: ProjectRef | undefined
  session: SessionSummary
  prs: SessionPullRequest[]
  under: { id: string; name: string }[]
}

/** The sessions of `one`, or with none those with no project, each with the ones of `projects` it has a copy of. */
async function readIn(one: ProjectRef | undefined, projects: readonly ProjectRef[], deps: SessionsDeps): Promise<Read[]> {
  const sessions = await deps.sessions(one)
  const requests = deps.requests(sessions)
  return sessions.map(session => {
    const copies = one ? [] : (session.options?.['git-branches']?.repos ?? [])
    const under = projects.filter(project => copies.some(copy => resolve(copy.from) === resolve(project.dir))).map(({ id, name }) => ({ id, name }))
    return { project: one, session, prs: requests.get(session.id) ?? [], under }
  })
}

const orNone = (read: Promise<Read[]>): Promise<Read[]> => read.catch(() => [])

const promptedAt = (session: SessionSummary): string => session.promptedAt ?? session.startedAt

/** `read` with the last prompted first. Two checkouts of one repository share their records: the first project to list a session keeps it. */
function newestFirst(read: readonly Read[]): Read[] {
  const seen = new Set<string>()
  return read.filter(({ session }) => !seen.has(session.id) && seen.add(session.id)).sort((a, b) => promptedAt(b.session).localeCompare(promptedAt(a.session)))
}

/**
 * The sessions last prompted, newest first, of `project` (none: of those with no project), or
 * everywhere. A session with no project that has a copy of `project` is listed in it too. A project
 * whose sessions cannot be read has none among every project's; asked for alone, the read fails.
 */
export async function readSessions({ everywhere = false, limit, kept = [] }: SessionsAsked, project: ProjectRef | undefined, deps: SessionsDeps): Promise<SessionsRead> {
  const { here = hostname() } = deps
  const projects = await deps.projects()
  const read = everywhere
    ? (await Promise.all([...projects.map(one => orNone(readIn(one, projects, deps))), orNone(readIn(undefined, projects, deps))])).flat()
    : project
      ? [...(await readIn(project, projects, deps)), ...(await orNone(readIn(undefined, projects, deps))).filter(({ under }) => under.some(({ id }) => id === project.id))]
      : await readIn(undefined, projects, deps)
  const all = newestFirst(read)
  const wanted = new Set(kept)
  const listed = all.filter(({ session }, at) => at < limit || session.status === 'working' || session.status === 'waiting' || wanted.has(session.id))
  return { sessions: listed.map(({ project, ...one }) => ({ projectId: project?.id ?? NO_PROJECT, projectName: project?.name ?? '', session: rowOf(one, here) })), whole: all.length <= limit }
}

/** A session as the search finds it. */
export interface FoundSession {
  id: string
  /** Its project's id, or {@link NO_PROJECT}. */
  projectId: string
  /** With no project: the projects it has a copy of, by id. */
  under?: string[]
  status: SessionRow['status']
  startedAt: string
  title?: string
  /** What it was asked, whole: it is found by any word of it. */
  prompt?: string
  branch?: string
  backgroundSince?: string
  saving?: true
  /** The pull request its work is on. */
  pr?: Pick<SessionPullRequest, 'number' | 'title' | 'state'>
}

/**
 * Every session of the projects `projectIds`, the last prompted first: with {@link NO_PROJECT} among
 * them those with no project too, else of these the ones with a copy of one of the projects. A
 * project whose sessions cannot be read has none.
 */
export async function sessionsOf(projectIds: readonly string[], deps: SessionsDeps): Promise<Read[]> {
  const projects = await deps.projects()
  const asked = new Set(projectIds)
  const read = await Promise.all([
    ...projects.filter(({ id }) => asked.has(id)).map(one => orNone(readIn(one, projects, deps))),
    orNone(readIn(undefined, projects, deps)).then(none => (asked.has(NO_PROJECT) ? none : none.filter(({ under }) => under.some(({ id }) => asked.has(id))))),
  ])
  return newestFirst(read.flat())
}

/** {@link sessionsOf}, as the search finds them. */
export async function findSessions(projectIds: readonly string[], deps: SessionsDeps): Promise<FoundSession[]> {
  return (await sessionsOf(projectIds, deps)).map(({ project, session, prs, under }) => {
    const pr = prs.filter(({ repo }) => repo === undefined).at(-1)
    return {
      id: session.id,
      projectId: project?.id ?? NO_PROJECT,
      ...(under.length > 0 ? { under: under.map(({ id }) => id) } : {}),
      status: statusOf(session),
      startedAt: session.startedAt,
      ...(session.title !== undefined ? { title: session.title } : {}),
      ...(session.prompt ? { prompt: session.prompt } : {}),
      ...(session.branch !== undefined ? { branch: session.branch } : {}),
      ...(session.backgroundSince !== undefined && session.status === 'working' ? { backgroundSince: session.backgroundSince } : {}),
      ...(session.saving ? { saving: true as const } : {}),
      ...(pr ? { pr: { number: pr.number, ...(pr.title !== undefined ? { title: pr.title } : {}), ...(pr.state !== undefined ? { state: pr.state } : {}) } } : {}),
    }
  })
}

/** A session's status as the dashboard's words for it know it. */
const statusOf = ({ status }: SessionSummary): SessionRow['status'] => (status === 'working' ? 'running' : status)

/** A session as a list's row, `here` this computer's name. */
function rowOf({ session, prs, under }: Omit<Read, 'project'>, here: string): SessionRow {
  const { agent, base, computer } = session
  return {
    id: session.id,
    status: statusOf(session),
    startedAt: session.startedAt,
    promptedAt: promptedAt(session),
    updatedAt: session.endedAt ?? session.startedAt,
    ...(session.endedAt !== undefined ? { endedAt: session.endedAt } : {}),
    ...(session.title !== undefined ? { title: session.title } : {}),
    ...(session.naming ? { naming: true as const } : {}),
    ...(session.prompt ? { intent: session.prompt.length > INTENT_CHARS ? `${session.prompt.slice(0, INTENT_CHARS)}…` : session.prompt } : {}),
    ...(session.person !== undefined ? { person: session.person } : {}),
    ...(session.scheduled !== undefined ? { scheduled: session.scheduled } : {}),
    ...(session.startedBy !== undefined ? { startedBy: session.startedBy, ...(session.options?.caller?.name !== undefined ? { personName: session.options.caller.name } : {}) } : {}),
    ...(session.cost !== undefined ? { cost: session.cost } : {}),
    ...(agent !== undefined ? { driver: agent.id } : {}),
    ...(agent?.model !== undefined ? { model: agent.model } : {}),
    ...(agent?.effort !== undefined ? { effort: agent.effort } : {}),
    ...(agent?.account !== undefined ? { codingAccount: agent.account } : {}),
    ...(session.branch !== undefined ? { branch: session.branch } : {}),
    ...(base !== undefined ? { base: base.replace(/^origin\//, '') } : {}),
    ...(session.backgroundSince !== undefined && session.status === 'working' ? { backgroundSince: session.backgroundSince } : {}),
    ...(worksInFolder(session.options) ? { inFolder: true as const } : {}),
    ...(session.saving ? { saving: true as const } : {}),
    ...(computer !== undefined && computer !== here ? { elsewhere: computer } : {}),
    prs,
    ...(under.length > 0 ? { under } : {}),
  }
}
