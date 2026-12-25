import { hostname } from 'node:os'
import { resolve } from 'node:path'
import type { SessionRequest } from '@openagt/github'
import { worksInFolder, type ProjectRef, type RunSummary, type RunsWanted } from '@openagt/hooks'

// The lists of sessions, the sidebar's Log and the Logs page: agent-driver's sessions of one project,
// or of every one, each with its pull requests as github last read them.

/** A session, as a row of a list says it. */
export interface SessionRow {
  id: string
  status: 'running' | Exclude<RunSummary['status'], 'working'>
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
  prs: SessionRequest[]
  /** With no project: the projects it has a copy of, which list it too. */
  under?: { id: string; name: string }[]
}

/** A session in a list, and the project it is in; one with no project is in {@link NO_PROJECT}, with no name. */
export interface ListedSession {
  projectId: string
  projectName: string
  agent: SessionRow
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
  sessions: (project: ProjectRef | undefined, wanted?: RunsWanted) => Promise<RunSummary[]>
  /** Their pull requests, by session. */
  requests: (sessions: readonly RunSummary[]) => Map<string, SessionRequest[]>
  /** This computer's name. */
  here?: string
}

/**
 * The sessions last prompted, newest first, of `project` (none: of those with no project), or
 * everywhere. A session with no project that has a copy of `project` is listed in it too. A project
 * whose sessions cannot be read has none among every project's; asked for alone, the read fails.
 */
export async function readSessions({ everywhere = false, limit, kept = [] }: SessionsAsked, project: ProjectRef | undefined, deps: SessionsDeps): Promise<SessionsRead> {
  const { here = hostname() } = deps
  const projects = await deps.projects()
  const listed = async (one: ProjectRef | undefined): Promise<ListedSession[]> => {
    const sessions = await deps.sessions(one)
    const requests = deps.requests(sessions)
    return sessions.map(session => ({ projectId: one?.id ?? NO_PROJECT, projectName: one?.name ?? '', agent: rowOf(session, requests.get(session.id) ?? [], here, one ? [] : projects) }))
  }
  const orNone = (read: Promise<ListedSession[]>) => read.catch((): ListedSession[] => [])
  const read = everywhere
    ? (await Promise.all([...projects.map(one => orNone(listed(one))), orNone(listed(undefined))])).flat()
    : project
      ? [...(await listed(project)), ...(await orNone(listed(undefined))).filter(({ agent }) => agent.under?.some(({ id }) => id === project.id))]
      : await listed(undefined)
  // Two checkouts of one repository share their records: the first project to list a session keeps it.
  const seen = new Set<string>()
  const all = read.filter(({ agent }) => !seen.has(agent.id) && seen.add(agent.id)).sort((a, b) => b.agent.promptedAt.localeCompare(a.agent.promptedAt))
  const wanted = new Set(kept)
  const sessions = all.filter(({ agent }, at) => at < limit || agent.status === 'running' || agent.status === 'waiting' || wanted.has(agent.id))
  return { sessions, whole: all.length <= limit }
}

/** A session as a list's row, with its pull requests; `projects` are the ones it may have a copy of. */
function rowOf(session: RunSummary, prs: SessionRequest[], here: string, projects: readonly ProjectRef[]): SessionRow {
  const { agent, base, computer } = session
  const copies = session.options?.['git-branches']?.repos ?? []
  const under = projects.filter(project => copies.some(copy => resolve(copy.from) === resolve(project.dir))).map(({ id, name }) => ({ id, name }))
  return {
    id: session.id,
    status: session.status === 'working' ? 'running' : session.status,
    startedAt: session.startedAt,
    promptedAt: session.promptedAt ?? session.startedAt,
    updatedAt: session.endedAt ?? session.startedAt,
    ...(session.endedAt !== undefined ? { endedAt: session.endedAt } : {}),
    ...(session.title !== undefined ? { title: session.title } : {}),
    ...(session.naming ? { naming: true as const } : {}),
    ...(session.prompt ? { intent: session.prompt.length > INTENT_CHARS ? `${session.prompt.slice(0, INTENT_CHARS)}…` : session.prompt } : {}),
    ...(session.person !== undefined ? { person: session.person } : {}),
    ...(session.scheduled !== undefined ? { scheduled: session.scheduled } : {}),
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
