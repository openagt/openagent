import type { ProjectRef } from '@openagt/plugins'
import type { LocalSessions } from '../engine/host.js'
import type { PullRequestCheck } from '../pull-request.js'
import type { SessionOptions } from '../session-options.js'
import type { SessionSummary, SessionsWanted } from '../session-summary.js'

/**
 * A session as the dashboard's lists and pages show it, {@link SessionMeta}: made from what this computer's sessions
 * say of it ({@link metaOf}). What a module adds to its row (how its pull request stands) is marked on it
 * beside (`marks.ts`).
 */

/** How a session stands, as the pages say it. */
export type SessionMetaStatus = 'running' | 'done' | 'stopped' | 'failed' | 'waiting' | 'paused'

/** A session, as the dashboard's lists and pages show it. */
export interface SessionMeta {
  status: SessionMetaStatus
  /** Stable, path-safe id for this session (derived from {@link startedAt}). */
  id: string
  /** ISO timestamp the session started. */
  startedAt: string
  /** ISO timestamp its agent was last prompted, whoever or whatever sent it: the order of the lists of sessions. */
  promptedAt: string
  /** ISO timestamp it last changed: its end, else its start. */
  updatedAt: string
  /** ISO timestamp the session ended, absent while it is going. */
  endedAt?: string
  /** What the session cost so far in US dollars; absent until its agent says. */
  cost?: number
  /** The computer it runs or ran on, by its name. */
  host?: string
  /**
   * Whose session it is, by the email its record is kept under: the git user of the computer that
   * ran it. A session of this computer's that has no record yet is its project's git user's.
   */
  person?: string
  /** The scheduler's command that started it on its own, nobody asking: the sidebar marks it with the scheduler's clock, not a person's picture. */
  scheduled?: string
  /** What this session was asked for. */
  intent?: string
  /** The session's short name, as a list shows it: two to five words a small model gave it. */
  title?: string
  /** Set while that name is being asked for: a list holds the session's place for it then. */
  naming?: true
  /** The branch the session was told to start from, by its name: a person's local branch picked in the launcher. Absent on a session that started from origin's default branch. */
  base?: string
  /** How far the session takes its work when its agent finishes: `commit`, `branch`, `pr` or `merge`; absent on a session with none. The session's "Auto" pick shows it. */
  publish?: string
  /** The session's options, one slice per module, as its record keeps them: what its box's controls say. */
  options?: SessionOptions
  /**
   * A session with no project: the projects it is listed under, each one it has a copy of
   * (`projects-under.ts`). Its row opens on its own page, the sessions'.
   */
  under?: { id: string; name: string }[]
  /** The folder the session's agent works or worked in. */
  workspace?: string
  /** The agent provider it is on, by its id (`AgentProvider.id`). */
  driver?: string
  /** The branch the agent's work is on: for a session with a copy, the one it has out now. */
  branch?: string
  /** The pull request this session's work is on. */
  pr?: { number: number; url: string }
  /** The command that picks the session's agent session back up in a terminal, as its agent provider says it. */
  resumeCommand?: string
  /** The session was started by another computer (#1648): its {@link host} is not this one. Marked on the way to the dashboard. */
  otherHost?: boolean
  /** It ended clean and the process that ran it is still saving its record and cleaning up its copy: the window every surface says "saving…" for. */
  saving?: boolean
  /** How the session's pull request stands ({@link pr}), as the git host last said: marked on the way to the dashboard. */
  prState?: 'open' | 'draft' | 'merged' | 'closed'
  /** The title of the session's pull request, as the git host last said: the jump finds the session by it. Marked like {@link prState}. */
  prTitle?: string
  /** The lines the session's pull request adds and removes, as the git host last counted its diff: marked like {@link prState}. */
  prDiff?: { additions: number; deletions: number }
  /** The checks of the session's pull request's last commit, while it is open, as the git host last listed them: marked like {@link prState}. */
  prChecks?: PullRequestCheck[]
  /** The branch the session's pull request goes into, while it conflicts with it, as the git host last said with its checks: marked like {@link prState}. */
  prConflictsWith?: string
  /** The pull requests the session opened before {@link pr}, oldest first, each marked with how it stands like {@link prState}, with its title, its branch, its own lines added and removed, its checks, and the branch it conflicts with. */
  earlierPrs?: { number: number; url: string; state?: 'open' | 'draft' | 'merged' | 'closed'; title?: string; branch?: string; diff?: { additions: number; deletions: number }; checks?: PullRequestCheck[]; conflictsWith?: string }[]
  /** The pull requests of its copies of other repositories, by the copy's name, each marked with how it stands like {@link prState}, its title, its own lines added and removed, its checks, and the branch it conflicts with. */
  copyPrs?: { repo: string; number: number; url: string; branch?: string; state?: 'open' | 'draft' | 'merged' | 'closed'; title?: string; diff?: { additions: number; deletions: number }; checks?: PullRequestCheck[]; conflictsWith?: string }[]
  /** The model the session's agent was started with; absent when it was left on the agent's own default. */
  model?: string
  /** How hard that model was told to think, by the agent provider's own names; absent, it thinks as it does by default. */
  effort?: string
  /** The account its agent provider is on, as the session card last recorded it. */
  codingAccount?: string
  /** How much of the model's context the conversation fills, as of its agent's newest model call, while a turn goes on too; absent when the agent reports no reading. */
  contextTokens?: number
  /** How much the model's context holds, as its agent provider said at the last turn; absent where it said nothing. */
  contextWindow?: number
  /** The most tokens of conversation the session holds before its agent compacts it: the Context card's total where the model holds more. */
  contextCap?: number
  /** Running, since when its agent's turn is over and it waits, idle, on commands it runs in the background: "In background", not working, nor waiting on the person. */
  backgroundSince?: string
}

/** The origin's name a published branch it started from is kept under, which a page names the branch without. */
const ON_ORIGIN = 'origin/'

/** A session as the sessions package says it, in the shape of a row. */
export function metaOf(session: SessionSummary): SessionMeta {
  const base = session.base
  return {
    id: session.id,
    status: session.status === 'working' ? 'running' : session.status,
    startedAt: session.startedAt,
    promptedAt: session.promptedAt ?? session.startedAt,
    updatedAt: session.endedAt ?? session.startedAt,
    ...(session.endedAt !== undefined ? { endedAt: session.endedAt } : {}),
    ...(session.cost !== undefined ? { cost: session.cost } : {}),
    ...(session.computer !== undefined ? { host: session.computer } : {}),
    ...(session.person !== undefined ? { person: session.person } : {}),
    ...(session.scheduled !== undefined ? { scheduled: session.scheduled } : {}),
    ...(session.prompt ? { intent: session.prompt } : {}),
    ...(session.title !== undefined ? { title: session.title } : {}),
    ...(session.naming ? { naming: true as const } : {}),
    ...(base !== undefined ? { base: base.startsWith(ON_ORIGIN) ? base.slice(ON_ORIGIN.length) : base } : {}),
    ...(session.options?.publish !== undefined ? { publish: session.options.publish } : {}),
    ...(session.options !== undefined ? { options: session.options } : {}),
    ...(session.workspace !== undefined ? { workspace: session.workspace } : {}),
    ...(session.agent !== undefined ? { driver: session.agent.id } : {}),
    ...(session.agent?.model !== undefined ? { model: session.agent.model } : {}),
    ...(session.agent?.effort !== undefined ? { effort: session.agent.effort } : {}),
    ...(session.agent?.account !== undefined ? { codingAccount: session.agent.account } : {}),
    ...(session.contextTokens !== undefined ? { contextTokens: session.contextTokens } : {}),
    ...(session.contextWindow !== undefined ? { contextWindow: session.contextWindow } : {}),
    ...(session.contextCap !== undefined ? { contextCap: session.contextCap } : {}),
    ...(session.backgroundSince !== undefined && session.status === 'working' ? { backgroundSince: session.backgroundSince } : {}),
    ...(session.branch !== undefined ? { branch: session.branch } : {}),
    ...(session.pr ? { pr: session.pr } : {}),
    ...(session.earlierPrs ? { earlierPrs: session.earlierPrs } : {}),
    ...(session.copyPrs ? { copyPrs: session.copyPrs } : {}),
    ...(session.agentProviderSession?.resume !== undefined ? { resumeCommand: session.agentProviderSession.resume } : {}),
    ...(session.saving ? { saving: true } : {}),
  }
}

/** A project's sessions, or the sessions with no project, newest first, one row per session; none where they cannot be read. */
export async function readRows(sessions: Pick<LocalSessions, 'list'>, project: ProjectRef | undefined, wanted: SessionsWanted = {}): Promise<SessionMeta[]> {
  return (await sessions.list(project, wanted).catch((): SessionSummary[] => [])).map(metaOf)
}

/** One session; none when it is not there. */
export async function readRow(sessions: Pick<LocalSessions, 'list'>, project: ProjectRef | undefined, id: string): Promise<SessionMeta | undefined> {
  return (await readRows(sessions, project, { ids: [id] }))[0]
}
